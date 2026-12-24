"""Sending through the API: who may start it, what it is checked against, and what is recorded."""

from __future__ import annotations

import json
import threading
import time

import pytest
from fake_warehouse import FakeWarehouse
from fastapi.testclient import TestClient
from test_api import CSV, wait_idle

from moyung_flow import sending
from moyung_flow.agent import SUBAGENT_TOOLS
from moyung_flow.api import create_app

TOKEN = "dapi-super-secret-123"
AT = {"database": "ws", "schema": "s", "stage": "/Volumes/ws/s/moyung"}
BODY = {"platform": "databricks", "output": "big_out", **AT}
TABLE = "ws.s.BIG"


def spec(mode="replace", **load):
    return {
        "sources": {"sales": {"kind": "csv", "file_role": "sales"}},
        "steps": [
            {"id": "big", "node": "filter", "inputs": ["sales"], "config": {"where": '"Qty" > 1'}}
        ],
        "outputs": {
            "big_out": {"input": "big", "load": {"table": "BIG", "mode": mode, **load}},
            "all_out": {"input": "sales", "load": {"table": "ALL", "mode": "replace"}},
        },
    }


@pytest.fixture
def w(monkeypatch):
    monkeypatch.setenv("DATABRICKS_SERVER_HOSTNAME", "dbc-1.cloud.databricks.com")
    monkeypatch.setenv("DATABRICKS_HTTP_PATH", "/sql/1.0/warehouses/abc")
    monkeypatch.setenv("DATABRICKS_TOKEN", TOKEN)
    return FakeWarehouse()


def ready(tmp_path, w, mode="replace", approve=True, **load):
    c = TestClient(create_app(tmp_path / "home", warehouse_opener=w.connect))
    c.post("/api/jobs", json={"id": "j1"})
    c.post("/api/jobs/j1/files", params={"role": "sales"}, files={"file": ("s.csv", CSV)})
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(spec(mode, **load))})
    for cp in ("after_propose_datasets", "after_spec", *(("before_load",) if approve else ())):
        c.post("/api/jobs/j1/approve", json={"checkpoint": cp})
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    return c


def settle(c):
    for _ in range(400):
        job = c.get("/api/jobs/j1").json()
        if not job["sending"]:
            return job
        time.sleep(0.02)
    raise AssertionError("the send never ended")


def test_a_send_loads_the_output_and_records_it(tmp_path, w):
    c = ready(tmp_path, w)
    r = c.post("/api/jobs/j1/load/send", json=BODY)
    assert (r.status_code, r.json()["started"]) == (202, True)
    job = settle(c)
    rows = job["runs"][-1]["rows"]["big_out"]
    assert len(w.rows(TABLE)) == rows > 0
    (rec,) = job["loads"]
    assert (rec["status"], rec["rows"], rec["table"], rec["ref"]) == ("ok", rows, "BIG", "v1")
    assert rec["platform"] == "databricks"


def test_the_address_from_env_is_used_when_none_is_given(tmp_path, w, monkeypatch):
    monkeypatch.setenv("DATABRICKS_CATALOG", "ws")
    monkeypatch.setenv("DATABRICKS_SCHEMA", "s")
    monkeypatch.setenv("DATABRICKS_VOLUME", "/Volumes/ws/s/moyung")
    c = ready(tmp_path, w)
    r = c.post("/api/jobs/j1/load/send", json={"platform": "databricks", "output": "big_out"})
    assert r.status_code == 202
    assert settle(c)["loads"][-1]["status"] == "ok"
    assert TABLE in w.tables


def test_without_approval_nothing_connects(tmp_path, w):
    c = ready(tmp_path, w, approve=False)
    r = c.post("/api/jobs/j1/load/send", json=BODY)
    assert r.status_code == 422
    assert "before_load" in r.json()["detail"]
    assert w.opened == 0
    assert settle(c)["loads"] == []


def test_a_new_version_needs_its_own_run_and_approval(tmp_path, w):
    c = ready(tmp_path, w)
    changed = {**spec(), "checks": {"isi": {"kind": "row_count", "table": "big", "min": 1}}}
    assert c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(changed)}).status_code == 200
    assert c.post("/api/jobs/j1/load/send", json=BODY).status_code == 422
    assert w.opened == 0


@pytest.mark.parametrize(
    ("over", "says"),
    [
        ({"output": "ghost"}, "ghost"),
        ({"platform": "bigquery"}, "belum didukung"),
        ({"platform": "snowflake"}, "SNOWFLAKE_PASSWORD"),
        ({"stage": ""}, "Volume"),
        ({"stage": "/Volumes/a'; DROP TABLE x"}, "Lokasi file"),
    ],
)
def test_what_cannot_be_sent_says_why(tmp_path, w, over, says):
    c = ready(tmp_path, w)
    r = c.post("/api/jobs/j1/load/send", json={**BODY, **over})
    if r.status_code == 202:
        assert says in settle(c)["loads"][-1]["note"]
    else:
        assert r.status_code == 422
        assert says in r.json()["detail"]
    assert w.tables == {}


def test_a_missing_driver_is_named_with_the_command_that_installs_it(tmp_path, w, monkeypatch):
    c = TestClient(create_app(tmp_path / "home"))
    c.post("/api/jobs", json={"id": "j1"})
    monkeypatch.setattr("moyung_flow.warehouse._has_driver", lambda _: False)
    r = c.post("/api/jobs/j1/load/send", json=BODY)
    assert r.status_code == 422
    assert "uv sync --extra databricks" in r.json()["detail"]


def held_send(c, w):
    """A send that waits right before the copy, until the test lets it go."""
    reached, go = threading.Event(), threading.Event()
    real = w.connect

    def slow(platform, env, folder):
        reached.set()
        assert go.wait(20)
        return real(platform, env, folder)

    c.app.state.sender._opener = slow
    assert c.post("/api/jobs/j1/load/send", json=BODY).status_code == 202
    assert reached.wait(20)
    return go


def test_only_one_send_at_a_time_and_no_run_during_it(tmp_path, w):
    c = ready(tmp_path, w)
    before = c.get("/api/jobs/j1").headers["etag"]
    go = held_send(c, w)
    try:
        now = c.get("/api/jobs/j1")
        assert now.headers["etag"] != before
        assert now.json()["sending"]["output"] == "big_out"
        assert now.json()["sending"]["phase"] == "connect"
        assert c.post("/api/jobs/j1/load/send", json=BODY).status_code == 409
        r = c.post("/api/jobs/j1/runs")
        assert r.status_code == 409
        assert "sedang dikirim" in r.json()["detail"]
    finally:
        go.set()
    job = settle(c)
    assert len(job["loads"]) == 1
    assert len(job["runs"]) == 1
    assert c.post("/api/jobs/j1/runs").status_code == 202
    wait_idle(c)


def test_an_approval_taken_back_meanwhile_stops_the_send(tmp_path, w, monkeypatch):
    c = ready(tmp_path, w)
    go = held_send(c, w)
    monkeypatch.setattr(
        sending.Sender,
        "_plan",
        lambda *a: (_ for _ in ()).throw(sending.Refused("before_load needs a person's approval")),
    )
    monkeypatch.setattr(sending.log, "error", lambda *a, **k: None)
    go.set()
    job = settle(c)
    assert w.tables == {}
    assert "before_load" in job["loads"][-1]["note"]


def test_a_failure_is_recorded_without_the_secret(tmp_path, w, caplog):
    c = ready(tmp_path, w)
    w.fault(r"^COPY INTO", f"server said no to Bearer {TOKEN}", times=9)
    c.post("/api/jobs/j1/load/send", json=BODY)
    job = settle(c)
    (rec,) = job["loads"]
    assert (rec["status"], rec["rows"]) == ("failed", 0)
    assert "server said no" in rec["note"]
    seen = [json.dumps(job), caplog.text, c.get("/api/settings").text, c.get("/api/warehouse").text]
    kept = [
        f.read_text(encoding="utf-8", errors="ignore")
        for f in (tmp_path / "home").rglob("*")
        if f.is_file()
    ]
    assert not any(TOKEN in text for text in [*seen, *kept])


def test_a_retry_after_a_lost_answer_does_not_double_the_rows(tmp_path, w):
    c = ready(tmp_path, w, mode="append")
    w.fault(r"^COPY INTO", "connection reset", dead=True, late=True)
    c.post("/api/jobs/j1/load/send", json=BODY)
    assert settle(c)["loads"][-1]["status"] == "failed"
    once = len(w.rows(TABLE))
    c.post("/api/jobs/j1/load/send", json=BODY)
    rec = settle(c)["loads"][-1]
    assert (rec["status"], rec["rows"]) == ("ok", once)
    assert "sudah pernah masuk" in rec["note"]
    assert len(w.rows(TABLE)) == once


def test_the_result_is_recorded_when_another_output_was_planned_meanwhile(tmp_path, w, monkeypatch):
    c = ready(tmp_path, w)

    real = sending.warehouse.send

    def send(job, recheck, say, **k):
        sent = real(job, recheck, say, **k)
        c.app.state.ws.tools("j1").plan_load("databricks", "all_out", "ws", "s", "/Volumes/ws/s/m")
        return sent

    monkeypatch.setattr(sending.warehouse, "send", send)
    c.post("/api/jobs/j1/load/send", json=BODY)
    job = settle(c)
    assert [(x["output"], x["status"]) for x in job["loads"]] == [("big_out", "ok")]


def test_the_connection_test(tmp_path, w):
    c = TestClient(create_app(tmp_path / "home", warehouse_opener=w.connect))
    r = c.post("/api/warehouse/test", json={"platform": "databricks", **AT})
    assert r.status_code == 200
    assert r.json()["ok"]
    assert c.post("/api/warehouse/test", json={"platform": "snowflake"}).status_code == 422
    by = {p["platform"]: p for p in c.get("/api/warehouse").json()}
    assert by["databricks"]["ready"]
    assert not by["snowflake"]["ready"]


def test_no_model_can_send(tmp_path, w):
    c = ready(tmp_path, w)
    assert "send_load" in c.get("/api/settings").json()["never_for_models"]
    assert not any("send" in t for tools in SUBAGENT_TOOLS.values() for t in tools)
    for name in ("send_load", "load_send", "send"):
        assert c.post(f"/api/jobs/j1/tools/{name}", json=BODY).status_code in (403, 404, 422)
    assert w.opened == 0
