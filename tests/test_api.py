from __future__ import annotations

import io
import json
import time
from types import SimpleNamespace as NS

import openpyxl
import pytest
from fastapi.testclient import TestClient

from moyung_flow.agent import SUBAGENT_TOOLS, Agent
from moyung_flow.api import create_app
from moyung_flow.schema import tool_schema

CSV = b"Item,Qty\npen,2\nink,1\npad,3\n"
SPEC = {
    "sources": {"sales": {"kind": "csv", "file_role": "sales"}},
    "steps": [
        {"id": "big", "node": "filter", "inputs": ["sales"], "config": {"where": '"Qty" > 1'}}
    ],
    "checks": {"qty_ok": {"kind": "not_null", "table": "big", "columns": ["Qty"]}},
    "outputs": {"big_out": {"input": "big"}},
}


def xlsx() -> bytes:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Sales"
    for row in (["Item", "Qty"], ["pen", 2], ["ink", 1]):
        ws.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def call(name, args, cid="c1"):
    return NS(id=cid, function=NS(name=name, arguments=json.dumps(args)))


def reply(text="", calls=()):
    return NS(
        choices=[NS(message=NS(content=text, tool_calls=list(calls)))], usage=NS(total_tokens=10)
    )


class Script:
    """A fake LLM: returns the scripted replies in order and keeps what it was sent."""

    def __init__(self, *replies):
        self.replies = list(replies)
        self.sent = []

    def __call__(self, **kw):
        self.sent.append(kw)
        return self.replies.pop(0)


@pytest.fixture
def make(tmp_path):
    def build(script=None):
        return TestClient(create_app(tmp_path / "home", completion=script))

    return build


def job(client, csv=CSV):
    assert client.post("/api/jobs", json={"id": "j1", "title": "Sales"}).status_code == 201
    r = client.post(
        "/api/jobs/j1/files", params={"role": "sales"}, files={"file": ("sales.csv", csv)}
    )
    assert r.status_code == 201, r.text


def wait_idle(client):
    for _ in range(200):
        if not client.get("/api/jobs/j1").json()["running"]:
            return
        time.sleep(0.05)
    raise AssertionError("run did not finish")


def test_job_lifecycle_spec_flow_and_confirmed_run(make):
    c = make()
    job(c)
    listed = c.get("/api/jobs").json()
    assert [(j["id"], j["title"]) for j in listed] == [("j1", "Sales")]
    assert listed[0]["last_run"] is None and listed[0]["spec_version"] is None
    assert [f["filename"] for f in listed[0]["files"]] == ["sales.csv"]
    assert isinstance(listed[0]["decisions"], int) and "error" not in listed[0]
    assert c.get("/api/jobs/j1/spec").json() == {"version": 0, "text": ""}
    assert c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)}).status_code == 200

    flow = c.get("/api/jobs/j1/flow").json()
    ids = {n["id"] for n in flow["nodes"]}
    assert ids == {"src:sales", "step:big", "check:qty_ok", "out:big_out"}
    pairs = {(e["source"], e["target"]) for e in flow["edges"]}
    assert ("src:sales", "step:big") in pairs and ("step:big", "out:big_out") in pairs
    assert ("step:big", "check:qty_ok") in pairs

    first = c.post("/api/jobs/j1/runs")
    assert first.status_code == 202
    wait_idle(c)
    report = c.get("/api/jobs/j1/runs/last").json()["report"]
    assert report is None or report["status"] != "ok"

    for cp in ("after_propose_datasets", "after_spec"):
        assert c.post("/api/jobs/j1/approve", json={"checkpoint": cp}).status_code == 200
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    report = c.get("/api/jobs/j1/runs/last").json()["report"]
    assert report["status"] == "ok"
    out = {o["name"]: o["rows"] for o in report["outputs"]}
    assert out == {"big_out": 2}
    statuses = {n["id"]: n.get("status") for n in c.get("/api/jobs/j1/flow").json()["nodes"]}
    assert statuses["out:big_out"] == "ok"


def test_profile_of_a_csv_through_the_tool_route(make):
    c = make()
    job(c)
    r = c.post("/api/jobs/j1/tools/profile_region", json={"file": "F1", "ref": "F1"}).json()
    assert "3 data rows" in r["text"]


def test_run_pipeline_is_not_reachable_from_the_tool_route(make):
    c = make()
    job(c)
    assert c.post("/api/jobs/j1/tools/run_pipeline", json={}).status_code == 403
    assert c.post("/api/jobs/j1/tools/approve", json={}).status_code == 403


def test_bad_job_id_and_missing_job(make):
    c = make()
    assert c.post("/api/jobs", json={"id": "../x"}).status_code == 422
    assert c.get("/api/jobs/nope").status_code == 404


def test_an_xlsx_upload_maps(make):
    c = make()
    c.post("/api/jobs", json={"id": "j1"})
    c.post("/api/jobs/j1/files", params={"role": "book"}, files={"file": ("b.xlsx", xlsx())})
    text = c.post("/api/jobs/j1/tools/workbook_map", json={"file": "F1"}).json()["text"]
    assert "Sales" in text


def test_the_agent_never_gets_run_pipeline_and_a_run_request_waits_for_a_person(make):
    script = Script(
        reply(calls=[call("list_files", {})]),
        reply("Saya minta run.", [call("request_run", {"reason": "cek filter"}, "c2")]),
    )
    c = make(script)
    job(c)
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    r = c.post("/api/jobs/j1/chat", json={"message": "jalankan"}).json()

    names = {t["function"]["name"] for t in script.sent[0]["tools"]}
    assert "run_pipeline" not in names and {"request_run", "spawn_subagent"} <= names
    assert r["stopped"] == "request_run" and r["run_request"]["spec_version"] == 1
    assert [t["tool"] for t in r["trace"]] == ["list_files", "request_run"]
    j = c.get("/api/jobs/j1").json()
    assert len(j["run_requests"]) == 1 and j["runs"] == []
    assert j["spec_version"] == 1
    assert len(c.get("/api/jobs/j1/chat").json()) == 2


def test_plan_first_is_chosen_per_message(make):
    script = Script(reply("Rencana: 1. ... Lanjut?"), reply("ok"))
    c = make(script)
    job(c)
    c.post("/api/jobs/j1/chat", json={"message": "buat pipeline", "plan_first": True})
    c.post("/api/jobs/j1/chat", json={"message": "buat pipeline"})
    assert "Plan first" in str(script.sent[0]["messages"][0]["content"])
    assert "Plan first" not in str(script.sent[1]["messages"][0]["content"])


def test_ask_human_stops_the_turn(make):
    script = Script(reply(calls=[call("ask_human", {"kind": "clarify", "question": "Qty?"})]))
    c = make(script)
    job(c)
    r = c.post("/api/jobs/j1/chat", json={"message": "halo"}).json()
    assert r["stopped"] == "ask_human" and len(script.sent) == 1
    pending = c.get("/api/jobs/j1").json()["pending"]
    assert pending and pending[0]["question"] == "Qty?"
    qid = pending[0]["id"]
    assert (
        c.post("/api/jobs/j1/answer", json={"question_id": qid, "reply": "ton"}).status_code == 200
    )


def test_a_subagent_gets_only_its_tools_and_cannot_spawn(make):
    script = Script(
        reply(calls=[call("spawn_subagent", {"role": "explorer", "task": "map F1"})]),
        reply(calls=[call("run_pipeline", {}, "s1")]),
        reply("F1: 1 table Item,Qty"),
        reply("Selesai."),
    )
    c = make(script)
    job(c)
    r = c.post("/api/jobs/j1/chat", json={"message": "petakan"}).json()
    sub_names = {t["function"]["name"] for t in script.sent[1]["tools"]}
    assert sub_names == set(SUBAGENT_TOOLS["explorer"])
    sub_call = next(t for t in r["trace"] if t["agent"] == "sub:explorer")
    assert "unknown tool" in sub_call["result"]
    assert r["reply"] == "Selesai." and r["stopped"] == "answer"


def test_a_broken_llm_is_an_error_turn_not_a_crash(make):
    def boom(**_):
        raise RuntimeError("no key")

    c = make(boom)
    job(c)
    r = c.post("/api/jobs/j1/chat", json={"message": "x"}).json()
    assert r["stopped"] == "error" and "no key" in r["reply"]


def test_max_steps_bounds_a_looping_model(tmp_path):
    from moyung_flow.workspace import Workspace

    ws = Workspace(tmp_path)
    ws.create("j1")
    loop = Script(*[reply(calls=[call("list_files", {}, f"c{i}")]) for i in range(5)])
    turn = Agent(ws.tools("j1"), "m", loop, max_steps=3).turn([], "x")
    assert turn.stopped == "max_steps" and len(turn.trace) == 3


def test_watch_folder_registers_rebinds_and_queues_a_request(make, tmp_path):
    c = make()
    job(c)
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    drop = tmp_path / "drop"
    drop.mkdir()
    (drop / "nov.csv").write_bytes(b"Item,Qty\npen,9\n")
    assert (
        c.put("/api/jobs/j1/watch", json={"folder": str(drop), "role": "sales"}).status_code == 200
    )
    picked = c.post("/api/jobs/j1/watch/scan").json()["picked"]
    assert [p["file"] for p in picked] == ["nov.csv"] and "error" not in picked[0]["add"]
    assert c.post("/api/jobs/j1/watch/scan").json()["picked"] == []
    j = c.get("/api/jobs/j1").json()
    assert j["run_requests"][-1]["by"] == "watch" and j["runs"] == []


def test_the_last_event_of_a_run_carries_the_token_the_view_settles_on(make):
    import time

    c = make()
    job(c)
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    assert c.post("/api/jobs/j1/runs").status_code == 202
    runner = c.app.state.runner
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        events = runner.snapshot_after("j1", -1)[0]
        if events and events[-1]["kind"] == "job_changed":
            break
        time.sleep(0.02)
    assert [e["kind"] for e in events][-2:] == ["run_finished", "job_changed"]
    assert events[-1]["vtoken"] == c.get("/api/jobs/j1/view").json()["vtoken"]


def test_tool_schemas_are_flat():
    import tempfile

    from moyung_flow.workspace import Workspace

    ws = Workspace(tempfile.mkdtemp())
    ws.create("j1")
    for fn in ws.tools("j1").agent_tools():
        params = tool_schema(fn)["function"]["parameters"]["properties"]
        for spec in params.values():
            assert spec["type"] in ("string", "integer", "number", "boolean", "array")
    schema = tool_schema(ws.tools("j1").sample_data)["function"]["parameters"]
    assert "head" in schema["properties"]["strategy"]["enum"]
    assert schema["required"] == ["file", "ref"]


def test_view_etag_304_and_nodes_cached(make):
    c = make()
    job(c)
    r = c.get("/api/jobs/j1/view")
    assert r.status_code == 200
    body = r.json()
    assert body["job"]["id"] == "j1" and "gates" in body and body["vtoken"] in r.headers["etag"]
    again = c.get("/api/jobs/j1/view", headers={"If-None-Match": r.headers["etag"]})
    assert again.status_code == 304 and again.content == b""
    assert c.get("/api/jobs/j1", headers={"If-None-Match": '"nope"'}).status_code == 200
    g = c.get("/api/jobs/j1/gates")
    assert (
        c.get("/api/jobs/j1/gates", headers={"If-None-Match": g.headers["etag"]}).status_code == 304
    )
    # a mutation changes the token
    assert c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)}).status_code == 200
    assert (
        c.get("/api/jobs/j1/view", headers={"If-None-Match": r.headers["etag"]}).status_code == 200
    )
    n = c.get("/api/nodes")
    assert c.get("/api/nodes", headers={"If-None-Match": n.headers["etag"]}).status_code == 304
