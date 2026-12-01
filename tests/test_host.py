from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from test_api import CSV, wait_idle

from moyung_flow.api import EDITOR_NOTE, create_app

SPEC = {
    "sources": {"sales": {"kind": "csv", "file_role": "sales"}},
    "steps": [
        {"id": "big", "node": "filter", "inputs": ["sales"], "config": {"where": '"Qty" > 1'}}
    ],
    "outputs": {"big_out": {"input": "big", "load": {"table": "BIG", "mode": "replace"}}},
}


@pytest.fixture
def c(tmp_path):
    client = TestClient(create_app(tmp_path / "home"))
    client.post("/api/jobs", json={"id": "j1"})
    client.post("/api/jobs/j1/files", params={"role": "sales"}, files={"file": ("s.csv", CSV)})
    return client


def gate_map(c):
    return {g["checkpoint"]: g for g in c.get("/api/jobs/j1/gates").json()["gates"]}


def run_ok(c):
    for cp in ("after_propose_datasets", "after_spec"):
        c.post("/api/jobs/j1/approve", json={"checkpoint": cp})
    c.post("/api/jobs/j1/runs")
    wait_idle(c)


def test_gates_follow_moyung(c):
    assert c.get("/api/jobs/j1/gates").json() == {"gates": [], "errors": []}
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    g = gate_map(c)
    assert (
        g["after_propose_datasets"]["blocking"] and g["after_propose_datasets"]["blocks"] == "run"
    )
    assert g["before_load"]["blocking"] and g["before_load"]["outputs"] == ["big_out"]
    assert g["after_spec"]["mode"] == "optional" and not g["after_spec"]["blocking"]
    c.post("/api/jobs/j1/approve", json={"checkpoint": "after_propose_datasets"})
    assert not gate_map(c)["after_propose_datasets"]["blocking"]


def test_drift_gate_carries_moyungs_ref_and_approving_it_lets_the_run_through(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    run_ok(c)
    c.post(
        "/api/jobs/j1/files",
        params={"role": "sales"},
        files={"file": ("s2.csv", b"Item,Amount\npen,2\n")},
    )
    d = gate_map(c)["on_rebind_drift"]
    assert d["blocking"] and d["ref"].startswith("drift:") and "sales" in d["drift"]
    runs_before = len(c.get("/api/jobs/j1").json()["runs"])
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    assert len(c.get("/api/jobs/j1").json()["runs"]) == runs_before
    c.post("/api/jobs/j1/approve", json={"checkpoint": "on_rebind_drift", "ref": d["ref"]})
    assert not gate_map(c)["on_rebind_drift"]["blocking"]


def test_profile_returns_numbers_not_text(c):
    p = c.get("/api/jobs/j1/profile", params={"file": "F1"}).json()
    assert p["rows"] == 3 and p["label"] == "F1 (csv)"
    qty = next(col for col in p["columns"] if col["name"] == "Qty")
    assert qty["min"] == 1 and qty["max"] == 3 and "q25" in qty
    assert (
        c.get("/api/jobs/j1/profile", params={"file": "F1", "ref": "F1.S1.R1"}).status_code == 422
    )


def test_knowledge_edits_only_the_human_parts(c):
    r = c.patch("/api/jobs/j1/knowledge", json={"glossary": {"Qty": "ton"}, "rules": ["x"]})
    assert r.status_code == 200 and r.json()["glossary"] == {"Qty": "ton"}
    assert c.get("/api/jobs/j1/knowledge").json()["rules"] == ["x"]
    assert c.patch("/api/jobs/j1/knowledge", json={"qa_log": []}).status_code == 422
    found = c.post("/api/jobs/j1/tools/lookup_knowledge", json={"query": "qty"}).json()["text"]
    assert "ton" in found


def test_patch_spec_saves_a_new_version_or_refuses(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    step = {"id": "big", "node": "filter", "inputs": ["sales"], "config": {"where": '"Qty" > 2'}}
    no_note = c.patch("/api/jobs/j1/spec", json={"patch": {"steps": [step]}})
    assert no_note.status_code == 422 and "note" in no_note.json()["detail"]
    note = "Qty > 2 dari inspector"
    r = c.patch("/api/jobs/j1/spec", json={"patch": {"steps": [step]}, "note": note})
    assert r.status_code == 200
    assert c.get("/api/jobs/j1").json()["spec_version"] == 2
    bad = {"id": "big", "node": "fill_down", "inputs": ["sales"], "config": {"colum": ["Qty"]}}
    r = c.patch("/api/jobs/j1/spec", json={"patch": {"steps": [bad]}, "note": note})
    assert r.status_code == 422 and "colum" in r.json()["detail"]
    assert c.get("/api/jobs/j1").json()["spec_version"] == 2


def test_editor_usage_counts_only_json_editor_saves(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    changed = {**SPEC, "outputs": {"big_out": {"input": "big", "format": "csv"}}}
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(changed), "note": EDITOR_NOTE})
    use = c.get("/api/jobs/j1").json()["editor_usage"]
    assert use["saves"] == 1 and use["sections"] == {"outputs": 1}


def test_load_plan_waits_for_before_load_then_records(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    run_ok(c)
    body = {
        "platform": "snowflake",
        "output": "big_out",
        "database": "DB",
        "schema": "S",
        "stage": "ST",
    }
    r = c.post("/api/jobs/j1/load/plan", json=body)
    assert r.status_code == 422 and "before_load" in r.json()["detail"]
    c.post("/api/jobs/j1/approve", json={"checkpoint": "before_load"})
    plan = c.post("/api/jobs/j1/load/plan", json=body).json()
    assert "COPY INTO" in plan["text"] or "PUT" in plan["text"]
    rec = c.post(
        "/api/jobs/j1/load/record",
        json={"output": "big_out", "status": "ok", "rows": 2, "note": "manual"},
    )
    assert rec.status_code == 200
    assert c.get("/api/jobs/j1").json()["loads"][-1]["rows"] == 2


def test_watch_filters_extensions_logs_every_file_and_holds_drift(c, tmp_path):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    run_ok(c)
    drop = tmp_path / "drop"
    drop.mkdir()
    (drop / "note.txt").write_text("x")
    (drop / "nov.csv").write_bytes(b"Item,Qty\npen,9\n")
    (drop / "odd.csv").write_bytes(b"Item,Amount\npen,9\n")
    assert (
        c.put(
            "/api/jobs/j1/watch",
            json={"folder": str(drop), "role": "sales", "extensions": [".exe"]},
        ).status_code
        == 422
    )
    c.put("/api/jobs/j1/watch", json={"folder": str(drop), "role": "sales"})
    c.post("/api/jobs/j1/watch/scan")
    log = {e["file"]: e for e in c.get("/api/jobs/j1/scan-log").json()}
    assert log["note.txt"]["result"] == "refused"
    assert log["nov.csv"]["result"] == "ok" and not log["nov.csv"]["run_requested"]
    assert "replaced" in log["nov.csv"]["detail"]
    assert log["odd.csv"]["result"] == "drift" and not log["odd.csv"]["run_requested"]
    assert c.get("/api/jobs/j1").json()["run_requests"] == []
    assert gate_map(c)["on_rebind_drift"]["blocking"]
    assert c.delete("/api/jobs/j1/watch").json() == {"watching": None}


def test_settings_never_show_the_key_and_nodes_list_the_registry(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_MODEL", "openai/some-model")
    monkeypatch.setenv("OPENAI_API_KEY", "sk-secret-value")
    c = TestClient(create_app(tmp_path / "home"))
    s = c.get("/api/settings").json()
    assert s["model"]["api_key_set"] is True and "sk-secret" not in json.dumps(s)
    assert s["agent"] == {"max_steps": 24, "max_parallel": 4, "token_budget": 400000}
    assert "run_pipeline" in s["never_for_models"]
    nodes = {n["name"]: n for n in c.get("/api/nodes").json()}
    assert len(nodes) == 19 and "columns" in nodes["fill_down"]["schema"]["properties"]


def test_a_refused_run_keeps_the_request_and_says_why(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    j = c.get("/api/jobs/j1").json()
    assert j["runs"] == [] and "after_propose_datasets" in j["last_run_error"]["text"]
    run_ok(c)
    assert c.get("/api/jobs/j1").json()["last_run_error"] is None


def test_after_propose_datasets_is_per_spec_version_like_moyung(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    run_ok(c)
    changed = {**SPEC, "outputs": {"big_out": {"input": "big", "format": "csv"}}}
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(changed)})
    g = gate_map(c)["after_propose_datasets"]
    assert g["blocking"] and g["ref"] == "v2" and g["approval"]["ref"] == "v1"


def test_a_later_file_in_one_scan_drops_the_earlier_run_request(c, tmp_path):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    run_ok(c)
    drop = tmp_path / "drop2"
    drop.mkdir()
    (drop / "a.csv").write_bytes(b"Item,Qty\npen,9\n")
    (drop / "b.csv").write_bytes(b"Item,Qty\nink,4\n")
    c.put("/api/jobs/j1/watch", json={"folder": str(drop), "role": "sales"})
    c.post("/api/jobs/j1/watch/scan")
    log = {e["file"]: e for e in c.get("/api/jobs/j1/scan-log").json()}
    assert not log["a.csv"]["run_requested"] and "replaced" in log["a.csv"]["detail"]
    assert log["b.csv"]["run_requested"]
    reasons = [r["reason"] for r in c.get("/api/jobs/j1").json()["run_requests"]]
    assert reasons == ["new file b.csv in the watch folder"]


def test_profile_of_a_non_utf8_csv_is_a_clean_422_not_a_500(c):
    c.post(
        "/api/jobs/j1/files",
        params={"role": "latin"},
        files={"file": ("latin.csv", b"a,b\n1,caf\xe9\n")},
    )
    r = c.get("/api/jobs/j1/profile", params={"file": "F2"})
    assert r.status_code == 422
    assert "UTF-8" in r.json()["detail"]
