import json
import threading

import pytest
from test_api import CSV, SPEC, Script, reply
from test_audit_agent import completed

from moyung_flow import builder
from moyung_flow.agent import Agent
from moyung_flow.workspace import Workspace

ASK = "Tambahkan output top berisi baris sales dengan Qty lebih dari 2"
STEP = {"id": "top_rows", "node": "filter", "inputs": ["sales"], "config": {"where": '"Qty" > 2'}}


def change(*steps, outputs=None, version=1):
    body = {"version": version, "steps": list(steps) or [STEP]}
    body["outputs"] = {"top": {"input": "top_rows"}} if outputs is None else outputs
    if not body["outputs"]:
        del body["outputs"]
    return json.dumps(body)


@pytest.fixture
def project(tmp_path):
    ws = Workspace(tmp_path)
    ws.create("job")
    tools = ws.tools("job")
    tools.add_file(ws.save_upload("job", "sales.csv", CSV), "sales.csv", "sales")
    assert tools.save_spec(json.dumps(SPEC))["version"] == 1
    return ws, tools


def agent(tools, send, **kw):
    return Agent(tools, "m", send, builder_direct=True, plan_first=False, **kw)


def test_one_decision_becomes_pending_proposal(project):
    _, tools = project
    script = Script(completed(change()))
    turn = agent(tools, script).turn([], ASK)
    assert len(script.sent) == 1 and "tools" not in script.sent[0]
    assert turn.decision_accepted and turn.proposal["status"] == "pending"
    after = json.loads(turn.proposal["after"])
    assert after["steps"][-1] == STEP and after["outputs"]["top"]["input"] == "top_rows"
    assert after["checks"] == json.loads(turn.proposal["before"])["checks"]
    assert turn.proposal["validation"]["ok"] and "Terapkan atau Tolak" in turn.reply
    assert tools.get_spec()["version"] == 1 and not turn.run_request
    assert [(t["tool"], t["origin"]) for t in turn.trace] == [
        ("validate_spec", "host"),
        ("node_catalog", "host"),
    ]
    payload = json.loads(script.sent[0]["messages"][1]["content"])
    assert payload["columns"] == {"sales": "Item, Qty", "big": "Item, Qty"}
    assert "top_rows" not in script.sent[0]["messages"][1]["content"]
    assert turn.raw_decision == change() and turn.model_decision["steps"] == [STEP]


def test_clarify_has_no_proposal(project):
    _, tools = project
    turn = agent(tools, Script(completed('{"version":1,"clarify":"column"}'))).turn(
        [], "Tambahkan output dengan filter harga"
    )
    assert turn.decision_accepted and not turn.proposal
    assert turn.reply == builder.QUESTIONS["column"]


@pytest.mark.parametrize(
    "bad,error",
    [
        (change({**STEP, "node": "magic"}), "node"),
        (change({**STEP, "id": "big"}), "ids"),
        (change({**STEP, "id": "Top Rows"}), "ids"),
        (change({**STEP, "inputs": ["nope"]}), "inputs"),
        (change({**STEP, "config": {"where": "1", "extra": 1}}), "parameters"),
        (change({**STEP, "config": {}}), "parameters"),
        (change(outputs={"top": {"input": "nope"}}), "outputs"),
        (change(version=2), "version"),
        ('{"version":1,"steps":[],"outputs":{}}', "contract"),
        ('{"version":1,"clarify":"why"}', "contract"),
        ("not json", "format"),
        (change({**STEP, "config": {"where": '"Nope" > 2'}}), "validation"),
    ],
)
def test_rejected_then_corrected_once(project, bad, error):
    _, tools = project
    script = Script(completed(bad), completed(change()))
    turn = agent(tools, script).turn([], ASK)
    assert turn.decision_errors == [error] and turn.decision_accepted and turn.proposal
    assert len(script.sent) == 2
    feedback = script.sent[1]["messages"][-1]["content"]
    assert f"Rejected ({error})" in feedback
    if error == "validation":
        assert "Nope" in feedback


def test_two_rejections_stop_without_proposal(project):
    _, tools = project
    bad = change({**STEP, "node": "magic"})
    turn = agent(tools, Script(completed(bad), completed(bad))).turn([], ASK)
    assert (
        turn.stopped == "error" and not turn.proposal and turn.decision_errors == ["node", "node"]
    )


@pytest.mark.parametrize("mode", ["length", "tool_calls"])
def test_incomplete_reply_rejected(project, mode):
    _, tools = project
    response = completed(change(), "length" if mode == "length" else "stop")
    if mode == "tool_calls":
        response.choices[0].message.tool_calls = [object()]
    turn = agent(tools, Script(response)).turn([], ASK)
    assert turn.stopped == "error" and not turn.proposal and turn.decision_errors == ["incomplete"]


def test_spec_changed_during_decision(project):
    ws, tools = project

    def send(**kw):
        ws.tools("job").save_spec(json.dumps({**SPEC, "checks": {}}), "changed")
        return completed(change())

    turn = agent(tools, send).turn([], ASK)
    assert turn.stopped == "error" and not turn.proposal and turn.decision_errors == ["stale"]


def test_not_a_change_falls_back_to_loop(project):
    _, tools = project
    script = Script(completed('{"version":1,"route":"other"}'), reply("halo"))
    turn = agent(tools, script).turn([], "Buatkan output ringkasan cerita langkah saya")
    assert len(script.sent) == 2 and script.sent[1]["tools"]
    assert turn.decision_errors == ["route_other"] and turn.reply == "halo"


@pytest.mark.parametrize(
    "prompt,kw",
    [
        ("Tambahkan output top lalu jalankan", {}),
        ("Tambahkan output top dengan cek semua tabel", {}),
        ("Read-only: tambahkan output top", {}),
        ("Apa langkah yang ada?", {}),
        (ASK, {"builder_direct": False}),
    ],
)
def test_other_requests_keep_existing_routing(project, prompt, kw):
    _, tools = project
    script = Script(reply(""))
    Agent(tools, "m", script, plan_first=False, **{"builder_direct": True, **kw}).turn([], prompt)
    assert script.sent[0]["messages"][0]["content"] != builder.PROMPT


def test_cancel_before_and_during(project):
    _, tools = project
    stop = threading.Event()
    stop.set()
    script = Script()
    turn = agent(tools, script, cancel=stop).turn([], ASK)
    assert turn.stopped == "cancelled" and not script.sent

    stop = threading.Event()

    def send(**kw):
        stop.set()
        return completed(change())

    turn = agent(tools, send, cancel=stop).turn([], ASK)
    assert turn.stopped == "cancelled" and not turn.proposal


def test_invalid_saved_spec_stops(project, monkeypatch):
    _, tools = project
    monkeypatch.setattr(tools, "validate_spec", lambda text="": {"ok": False, "text": "bad"})
    script = Script()
    turn = agent(tools, script).turn([], ASK)
    assert turn.stopped == "error" and not script.sent


def test_token_budget_opt_in(project):
    _, tools = project
    script = Script(completed(change()))
    agent(tools, script, builder_tokens=384).turn([], ASK)
    assert script.sent[0]["max_completion_tokens"] == 384


def test_catalog_and_tables_parsing():
    nodes = builder.catalog("filter: Keep rows: `a`. | where*\nsort: x | by*\nml: not a step")
    assert nodes == {"filter": ({"where"}, {"where"}), "sort": ({"by"}, {"by"})}
    assert builder.tables("validate: ok\n  a: X, Y\n  bad line") == {"a": "X, Y"}
