from __future__ import annotations

import json
import threading

import pytest
from test_api import CSV, SPEC

from moyung_flow import watch
from moyung_flow.watch import LOG_KEEP, Watcher, scan_once
from moyung_flow.workspace import Workspace


@pytest.fixture
def ws(tmp_path):
    w = Workspace(tmp_path / "home")
    w.create("j1")
    return w


@pytest.fixture
def drop(tmp_path):
    d = tmp_path / "drop"
    d.mkdir()
    return d


def set_watch(ws, folder, role="sales", extensions=None):
    def apply(m):
        m["watch"] = {"folder": str(folder), "role": role, "extensions": extensions or []}
        return m

    ws.update_meta("j1", apply)


def with_spec_and_run(ws):
    t = ws.tools("j1")
    fid = ws.save_upload("j1", "sales.csv", CSV)
    t.add_file(fid, "sales.csv", "sales")
    t.save_spec(json.dumps(SPEC), "v1")
    for cp in ("after_propose_datasets", "after_spec"):
        t.approve(cp, "me", "v1")
    t.run_pipeline()
    return t


@pytest.mark.parametrize(
    "cfg",
    [None, {"folder": "", "role": "sales"}, {"role": "sales"}, {"folder": "DROP", "role": ""}],
)
def test_incomplete_watch_config_does_nothing(ws, drop, cfg):
    (drop / "a.csv").write_bytes(CSV)
    if cfg is not None:
        cfg = {k: (str(drop) if v == "DROP" else v) for k, v in cfg.items()}
    ws.update_meta("j1", lambda m: {**m, "watch": cfg})
    before = ws.read_meta("j1")
    assert scan_once(ws, "j1") == []
    assert ws.read_meta("j1") == before


def test_missing_folder_does_nothing(ws, tmp_path):
    set_watch(ws, tmp_path / "gone")
    before = ws.read_meta("j1")
    assert scan_once(ws, "j1") == []
    assert ws.read_meta("j1") == before


def test_a_file_path_as_folder_does_nothing(ws, drop):
    (drop / "a.csv").write_bytes(CSV)
    set_watch(ws, drop / "a.csv")
    assert scan_once(ws, "j1") == []


def test_hidden_lock_files_and_subdirs_are_skipped(ws, drop):
    (drop / ".hidden.csv").write_bytes(CSV)
    (drop / "~$lock.xlsx").write_bytes(b"x")
    (drop / "sub").mkdir()
    (drop / "sub" / "deep.csv").write_bytes(CSV)
    set_watch(ws, drop)
    assert scan_once(ws, "j1") == []
    meta = ws.read_meta("j1")
    assert meta["scan_log"] == [] and meta["watch"]["seen"] == []
    assert meta["watch"]["last_scan"]


def test_before_any_spec_a_file_is_registered_without_rebind_or_request(ws, drop):
    (drop / "a.csv").write_bytes(CSV)
    set_watch(ws, drop)
    picked = scan_once(ws, "j1")
    assert [p["file"] for p in picked] == ["a.csv"]
    assert picked[0]["rebind"] == {} and picked[0]["ok"] is True
    entry = ws.read_meta("j1")["scan_log"][0]
    assert entry["result"] == "ok" and entry["detail"] == "no spec yet"
    assert entry["run_requested"] is False
    assert ws.read_meta("j1")["run_requests"] == []
    assert [f.filename for f in ws.tools("j1").job.state.files] == ["a.csv"]


def test_the_same_file_is_picked_once_across_scans_and_by_content(ws, drop):
    (drop / "a.csv").write_bytes(CSV)
    set_watch(ws, drop)
    assert len(scan_once(ws, "j1")) == 1
    assert scan_once(ws, "j1") == []
    (drop / "copy.csv").write_bytes(CSV)
    assert scan_once(ws, "j1") == []
    assert len(ws.read_meta("j1")["scan_log"]) == 1
    assert len(ws.tools("j1").job.state.files) == 1


def test_extension_filter_is_case_insensitive_and_configurable(ws, drop):
    (drop / "A.CSV").write_bytes(CSV)
    (drop / "b.tsv").write_bytes(b"Item\tQty\npen\t1\n")
    set_watch(ws, drop, extensions=[".TSV"])
    picked = scan_once(ws, "j1")
    assert [p["file"] for p in picked] == ["b.tsv"]
    log = {e["file"]: e for e in ws.read_meta("j1")["scan_log"]}
    assert log["A.CSV"]["result"] == "refused" and ".tsv" in log["A.CSV"]["detail"]


def test_a_file_refused_for_its_type_is_picked_once_that_type_is_accepted(tmp_path):
    from fastapi.testclient import TestClient

    from moyung_flow.api import create_app

    c = TestClient(create_app(tmp_path / "home"))
    c.post("/api/jobs", json={"id": "j1", "title": "t"})
    folder = tmp_path / "masuk"
    folder.mkdir()
    (folder / "a.csv").write_bytes(CSV)
    cfg = {"folder": str(folder), "role": "sales", "extensions": [".xlsx"]}
    assert c.put("/api/jobs/j1/watch", json=cfg).status_code == 200
    assert c.get("/api/jobs/j1/watch/folder").json() == {"found": True, "files": 0}
    assert c.post("/api/jobs/j1/watch/scan").json()["picked"] == []
    # Saving the same settings again does not log the refusal a second time.
    c.put("/api/jobs/j1/watch", json=cfg)
    assert c.post("/api/jobs/j1/watch/scan").json()["picked"] == []
    assert len(c.get("/api/jobs/j1/scan-log").json()) == 1

    c.put("/api/jobs/j1/watch", json={**cfg, "extensions": [".csv"]})
    assert c.get("/api/jobs/j1/watch/folder").json() == {"found": True, "files": 1}
    assert [p["file"] for p in c.post("/api/jobs/j1/watch/scan").json()["picked"]] == ["a.csv"]
    job = c.get("/api/jobs/j1").json()
    assert job["roles"] == {"sales": job["files"][0]["id"]}

    (folder / "a.csv").unlink()
    folder.rmdir()
    assert c.get("/api/jobs/j1/watch/folder").json() == {"found": False, "files": 0}


@pytest.mark.parametrize("cfg", [None, {}, {"folder": "", "role": "x"}])
def test_folder_state_without_a_folder(cfg):
    assert watch.folder_state(cfg) == {"found": False, "files": 0}


def test_a_file_moyung_cannot_open_is_refused_and_logged(ws, drop):
    (drop / "bad.xlsx").write_bytes(b"garbage")
    set_watch(ws, drop)
    picked = scan_once(ws, "j1")
    assert picked[0]["file"] == "bad.xlsx" and "error" in picked[0]["add"]
    entry = ws.read_meta("j1")["scan_log"][0]
    assert entry["result"] == "refused" and "cannot be opened" in entry["detail"]
    assert "\n" not in entry["detail"] and len(entry["detail"]) <= 200


def test_a_clean_rebind_queues_one_run_request(ws, drop):
    with_spec_and_run(ws)
    (drop / "nov.csv").write_bytes(b"Item,Qty\npen,9\n")
    set_watch(ws, drop)
    picked = scan_once(ws, "j1")
    assert picked[0]["ok"] is True and picked[0]["rebind"]
    meta = ws.read_meta("j1")
    assert meta["scan_log"][0]["run_requested"] is True
    assert meta["run_requests"] == [
        {
            "reason": "new file nov.csv in the watch folder",
            "by": "watch",
            "at": meta["scan_log"][0]["at"],
        }
    ]


def test_drift_queues_no_run_request(ws, drop):
    with_spec_and_run(ws)
    (drop / "odd.csv").write_bytes(b"Item,Amount\npen,9\n")
    set_watch(ws, drop)
    picked = scan_once(ws, "j1")
    assert picked[0]["ok"] is False
    entry = ws.read_meta("j1")["scan_log"][0]
    assert entry["result"] == "drift" and entry["run_requested"] is False
    assert ws.read_meta("j1")["run_requests"] == []


def test_refused_files_do_not_cancel_an_earlier_request(ws, drop):
    with_spec_and_run(ws)
    (drop / "a.csv").write_bytes(b"Item,Qty\npen,9\n")
    (drop / "z.txt").write_text("x")
    set_watch(ws, drop)
    scan_once(ws, "j1")
    log = {e["file"]: e for e in ws.read_meta("j1")["scan_log"]}
    assert log["a.csv"]["run_requested"] is True and "replaced" not in log["a.csv"]["detail"]


def test_scan_log_is_capped(ws, drop):
    ws.update_meta(
        "j1", lambda m: {**m, "scan_log": [{"file": f"old{i}"} for i in range(LOG_KEEP)]}
    )
    (drop / "a.txt").write_text("x")
    set_watch(ws, drop)
    scan_once(ws, "j1")
    log = ws.read_meta("j1")["scan_log"]
    assert len(log) == LOG_KEEP and log[-1]["file"] == "a.txt" and log[0]["file"] == "old1"


def test_watcher_scans_every_job_and_survives_a_failing_one(tmp_path, monkeypatch):
    w = Workspace(tmp_path / "home")
    for jid in ("a", "b"):
        w.create(jid)
    calls = []
    seen_b = threading.Event()

    def fake(ws, job_id, emit=None):
        calls.append(job_id)
        if job_id == "a":
            raise RuntimeError("boom")
        if calls.count("a") >= 2 and calls.count("b") >= 2:
            seen_b.set()
        return []

    monkeypatch.setattr(watch, "scan_once", fake)
    watcher = Watcher(w, interval=0.01)
    watcher.start()
    try:
        assert seen_b.wait(5)
    finally:
        watcher.stop()
    watcher._thread.join(5)
    assert not watcher._thread.is_alive()
    assert calls.count("a") >= 2 and calls.count("b") >= 2


def test_watcher_stop_before_first_interval_scans_nothing(tmp_path, monkeypatch):
    w = Workspace(tmp_path / "home")
    w.create("a")
    calls = []
    monkeypatch.setattr(watch, "scan_once", lambda ws, j: calls.append(j))
    watcher = Watcher(w, interval=60)
    watcher.start()
    watcher.stop()
    watcher._thread.join(5)
    assert calls == [] and not watcher._thread.is_alive()
