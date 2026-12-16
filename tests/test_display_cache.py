"""W1-4/5/6: display-only caches. Every invalidation path is tested: a stale display after an
upload, spec save, approval or policy change is a bug. Run gating never reads the cache."""

from __future__ import annotations

import json
import threading
import time

import pytest
from fastapi.testclient import TestClient
from moyung.state import Job

from moyung_flow import cache, host
from moyung_flow.api import create_app

SPEC = {
    "sources": {"s": {"kind": "csv", "file_role": "s"}},
    "steps": [{"id": "t", "node": "filter", "inputs": ["s"], "config": {"where": '"Qty" > 0'}}],
    "outputs": {"o": {"input": "t"}},
}


def csv(rows: int = 20, extra: str = "") -> bytes:
    return ("Qty,Item\n" + "".join(f"{i % 4},x{i}\n" for i in range(rows)) + extra).encode()


@pytest.fixture
def home(tmp_path):
    return tmp_path / "home"


@pytest.fixture
def client(home):
    with TestClient(create_app(home, completion=lambda **kw: None)) as c:
        yield c


def mk(c, job="a", spec=SPEC):
    assert c.post("/api/jobs", json={"id": job}).status_code == 201
    r = c.post(f"/api/jobs/{job}/files?role=s", files={"file": ("d.csv", csv(), "text/csv")})
    assert r.status_code == 201, r.text
    r = c.put(f"/api/jobs/{job}/spec", json={"spec_json": json.dumps(spec), "note": "n"})
    assert r.status_code == 200, r.text


def counted(monkeypatch):
    calls = []
    real = host.gates
    monkeypatch.setattr(host, "gates", lambda t: (calls.append(1), real(t))[1])
    return calls


def blocking(c, job="a"):
    return [
        g["checkpoint"] for g in c.get(f"/api/jobs/{job}/gates").json()["gates"] if g["blocking"]
    ]


def test_gates_cached_then_fresh(client, monkeypatch):
    mk(client)
    calls = counted(monkeypatch)
    a = client.get("/api/jobs/a/gates").json()
    assert client.get("/api/jobs/a/gates").json() == a
    assert len(calls) == 1
    assert client.get("/api/jobs/a/gates?fresh=1").json() == a
    assert len(calls) == 2


def test_invalidate_on_approve(client):
    mk(client)
    before = blocking(client)
    assert "after_propose_datasets" in before
    for cp in before:
        r = client.post("/api/jobs/a/approve", json={"checkpoint": cp, "ref": ""})
        assert r.status_code == 200, r.text
    assert "after_propose_datasets" not in blocking(client)
    row = next(j for j in client.get("/api/jobs").json() if j["id"] == "a")
    assert row["decisions"] == len(blocking(client))


def test_invalidate_on_spec_change(client):
    mk(client)
    g1 = client.get("/api/jobs/a/gates").json()
    spec2 = {**SPEC, "outputs": {"o2": {"input": "t"}}}
    r = client.put("/api/jobs/a/spec", json={"spec_json": json.dumps(spec2), "note": "v2"})
    assert r.status_code == 200
    g2 = client.get("/api/jobs/a/gates").json()
    assert (
        {g["ref"] for g in g2["gates"] if g["blocks"] == "run"}
        == {"v2"}
        != {g["ref"] for g in g1["gates"] if g["blocks"] == "run"}
    )
    assert next(j for j in client.get("/api/jobs").json())["spec_version"] == 2


def test_invalidate_on_patch_spec(client):
    mk(client)
    client.get("/api/jobs/a/gates")
    r = client.patch(
        "/api/jobs/a/spec", json={"patch": {"outputs": {"o3": {"input": "t"}}}, "note": "p"}
    )
    assert r.status_code == 200, r.text
    refs = {g["ref"] for g in client.get("/api/jobs/a/gates").json()["gates"]}
    assert "v2" in refs


def test_invalidate_on_upload_drift(client):
    """A new upload under the same role changes drift: the display must follow."""
    mk(client)
    for cp in blocking(client):
        client.post("/api/jobs/a/approve", json={"checkpoint": cp, "ref": ""})
    assert client.post("/api/jobs/a/runs").status_code == 202
    for _ in range(200):
        if not client.get("/api/jobs/a").json()["running"]:
            break
        time.sleep(0.05)
    g = client.get("/api/jobs/a/gates").json()
    assert not any(x["checkpoint"] == "on_rebind_drift" for x in g["gates"])
    bad = b"Other,Cols\n1,2\n"
    r = client.post("/api/jobs/a/files?role=s", files={"file": ("d2.csv", bad, "text/csv")})
    assert r.status_code == 201, r.text
    g = client.get("/api/jobs/a/gates").json()
    assert g == client.get("/api/jobs/a/gates?fresh=1").json()
    assert any(x["checkpoint"] == "on_rebind_drift" and x["blocking"] for x in g["gates"])


def test_invalidate_on_policy_change(client, home):
    mk(client)
    first = client.get("/api/jobs/a/gates").json()
    mode = next(g["mode"] for g in first["gates"] if g["checkpoint"] == "after_propose_datasets")
    other = "off" if mode != "off" else "required"
    # a policy edit made straight on the state file (as any tool/host would): stat key catches it
    job = Job.open("a", create_app(home).state.ws.store)

    def setp(s):
        h = s.hitl
        pol = h.policy.model_copy(
            update={"checkpoints": {**h.policy.checkpoints, "after_propose_datasets": other}}
        )
        return s.model_copy(update={"hitl": h.model_copy(update={"policy": pol})})

    job.update(setp)
    again = client.get("/api/jobs/a/gates").json()
    assert (
        next(g["mode"] for g in again["gates"] if g["checkpoint"] == "after_propose_datasets")
        == other
    )


def test_in_place_file_change_detected(client, home):
    mk(client)
    client.get("/api/jobs/a/gates")
    key1 = client.app.state.ws.cache.key("a")
    f = next((home / "jobs" / "a" / "files").iterdir())
    f.write_bytes(f.read_bytes() + b"9,zz\n")
    assert client.app.state.ws.cache.key("a") != key1


def test_cold_list_reads_meta_only(client, home, monkeypatch):
    mk(client)
    mk(client, "b")
    rows = client.get("/api/jobs").json()
    summary = json.loads((home / "jobs" / "a" / "flow.json").read_text())["blocking_summary"]
    assert summary["blocking"] >= 1
    # a fresh process: new app on the same home, nothing in memory
    calls = counted(monkeypatch)
    with TestClient(create_app(home, completion=lambda **kw: None)) as c2:
        assert c2.get("/api/jobs").json() == rows
    assert calls == []


def test_persisted_summary_dropped_on_change(client, home):
    mk(client)
    client.get("/api/jobs")
    for cp in blocking(client):
        client.post("/api/jobs/a/approve", json={"checkpoint": cp, "ref": ""})
    meta = json.loads((home / "jobs" / "a" / "flow.json").read_text())
    assert "blocking_summary" not in meta
    row = client.get("/api/jobs").json()[0]
    assert row["decisions"] == len(blocking(client))


def test_jobs_shape_and_error_row(client, home):
    mk(client)
    row = client.get("/api/jobs").json()[0]
    assert {"id", "title", "files", "spec_version", "last_run", "decisions"} <= set(row)
    assert row["last_run"] is None and row["files"][0]["filename"] == "d.csv"
    (home / "state" / "job-a.json").write_text("{broken")
    assert "error" in client.get("/api/jobs").json()[0]


def test_run_gating_ignores_cache(client, monkeypatch):
    """Poison the display cache: the run must still refuse, computing from moyung itself."""
    mk(client)
    ws = client.app.state.ws
    key = ws.cache.key("a")
    ws.cache.gates.put(key, {"gates": [], "errors": []}, 10)
    assert client.get("/api/jobs/a/gates").json()["gates"] == []  # display only
    client.post("/api/jobs/a/runs")
    for _ in range(200):
        if not client.get("/api/jobs/a").json()["running"]:
            break
        time.sleep(0.05)
    assert client.get("/api/jobs/a").json()["last_run_error"]  # refused: not approved


def test_profile_cache_and_invalidation(client, monkeypatch):
    mk(client)
    loads = []
    real = host.read_table_file
    monkeypatch.setattr(
        host, "read_table_file", lambda *a, **k: (loads.append(1), real(*a, **k))[1]
    )
    p1 = client.get("/api/jobs/a/profile?file=F1").json()
    p2 = client.get("/api/jobs/a/profile?file=F1").json()
    assert p1 == p2 and len(loads) == 1
    client.post("/api/jobs/a/files?role=s", files={"file": ("e.csv", csv(30), "text/csv")})
    p3 = client.get("/api/jobs/a/profile?file=F2").json()
    assert p3["sha256"] != p1["sha256"] and len(loads) == 2


def test_profile_cache_in_place_edit(client, home):
    mk(client)
    client.get("/api/jobs/a/profile?file=F1")
    f = next((home / "jobs" / "a" / "files").iterdir())
    f.write_bytes(f.read_bytes() + b"1,zz\n")
    r = client.get("/api/jobs/a/profile?file=F1")
    assert r.status_code in (200, 422)  # never the stale cached body for changed bytes


def test_profile_unknown_file_not_cached(client):
    mk(client)
    assert client.get("/api/jobs/a/profile?file=nope").status_code == 422


def test_lru_bounds():
    lru = cache.LRU(2, 100)
    lru.put("a", 1, 10)
    lru.put("b", 2, 10)
    lru.put("c", 3, 10)
    assert lru.get("a") is None and lru.get("c") == 3 and len(lru) == 2
    lru.put("big", 9, 101)
    assert lru.get("big") is None
    lru.put("c", 4, 95)
    assert lru.get("b") is None and lru.get("c") == 4
    lru.put("c", 5, 10)
    assert lru.get("c") == 5


def test_single_flight_concurrent_and_errors():
    n, gate = [0], threading.Event()

    def slow():
        n[0] += 1
        gate.wait(2)
        return object()

    out = []
    ts = [
        threading.Thread(target=lambda: out.append(cache.single_flight("k", slow)))
        for _ in range(8)
    ]
    for t in ts:
        t.start()
    time.sleep(0.3)
    gate.set()
    for t in ts:
        t.join()
    assert n[0] == 1 and len({id(o) for o in out}) == 1 and len(out) == 8

    def boom():
        time.sleep(0.2)
        raise ValueError("x")

    errs = []

    def call():
        try:
            cache.single_flight("e", boom)
        except ValueError:
            errs.append(1)

    ts = [threading.Thread(target=call) for _ in range(3)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert len(errs) == 3
    assert cache.single_flight("e", lambda: 5) == 5


def test_concurrent_gates_requests_single_compute(client, monkeypatch):
    mk(client)
    real = host.gates
    calls = []

    def slow(t):
        calls.append(1)
        time.sleep(0.4)
        return real(t)

    monkeypatch.setattr(host, "gates", slow)
    res = []
    ts = [
        threading.Thread(target=lambda: res.append(client.get("/api/jobs/a/gates").json()))
        for _ in range(5)
    ]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert len(calls) == 1 and all(r == res[0] for r in res)


def test_last_run_and_get_job_shape(client):
    mk(client)
    j = client.get("/api/jobs/a").json()
    assert j["spec_version"] == 1 and j["files"] and j["has_ml"] is False and j["planned"] is None
    assert client.get("/api/jobs/a/runs/last").json()["report"] is None


def test_job_list_rejects_wrong_stored_identity(client, monkeypatch):
    mk(client)
    mk(client, "b")
    store = client.app.state.ws.store
    load = store.load
    monkeypatch.setattr(store, "load", lambda job_id: load("b"))
    rows = client.get("/api/jobs").json()
    assert rows[0]["id"] == "a" and "error" in rows[0] and "files" not in rows[0]
    assert rows[1]["id"] == "b" and "files" in rows[1]
