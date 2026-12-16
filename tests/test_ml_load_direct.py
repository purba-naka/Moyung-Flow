import json
import threading

import pytest
from test_api import CSV, SPEC, Script, reply
from test_audit_agent import completed

from moyung_flow import loader, mlprep
from moyung_flow.agent import Agent
from moyung_flow.workspace import Workspace

ROWS = "".join(
    f"{i},{20 + i % 30},{'ABC'[i % 3]},x,{1 if i % 4 == 0 else 0}\n" for i in range(1, 41)
)
CUST = ("cust_id,age,city,flag,churn\n" + ROWS).encode()
ML_SPEC = {"sources": {"cust": {"kind": "csv", "file_role": "cust"}}, "steps": [], "outputs": {}}
ASK_ML = "Siapkan data ML untuk memprediksi churn dari cust dengan data uji 25%"
ML = {
    "name": "churn",
    "input": "cust",
    "target": "churn",
    "features": ["age", "city"],
    "ids": ["cust_id"],
    "exclude": ["flag"],
    "split": {"strategy": "stratified", "test_size": 0.25, "seed": 42},
}


@pytest.fixture
def ml_project(tmp_path):
    ws = Workspace(tmp_path)
    ws.create("job")
    tools = ws.tools("job")
    tools.add_file(ws.save_upload("job", "cust.csv", CUST), "cust.csv", "cust")
    assert tools.save_spec(json.dumps(ML_SPEC))["version"] == 1
    return ws, tools


def ml_agent(tools, send, **kw):
    return Agent(tools, "m", send, ml_direct=True, plan_first=False, **kw)


def decision(**ml):
    return json.dumps({"version": 1, "ml": {**ML, **ml}})


def test_ml_one_decision_pending_proposal(ml_project):
    _, tools = ml_project
    script = Script(completed(decision()))
    turn = ml_agent(tools, script).turn([], ASK_ML)
    assert len(script.sent) == 1 and "tools" not in script.sent[0]
    assert turn.decision_accepted and turn.proposal and turn.proposal["validation"]["ok"]
    assert json.loads(turn.proposal["after"])["ml"]["features"] == ["age", "city"]
    assert tools.get_spec()["version"] == 1
    trace = [(t["tool"], t["origin"]) for t in turn.trace]
    assert trace == [("validate_spec", "host"), ("ml_candidates", "host")]
    assert json.loads(turn.trace[1]["args"]) == {"table": "cust.csv", "target": "churn"}
    payload = json.loads(script.sent[0]["messages"][1]["content"])
    assert "constant" in payload["profile"] and payload["tables"]["cust"].startswith("cust_id")


@pytest.mark.parametrize(
    "bad,error",
    [
        (decision(features=["age", "city", "flag"], exclude=[]), "signal"),
        (decision(features=["age"]), "partition"),
        (decision(target="nope"), "target"),
        (decision(input="raw"), "input"),
        (decision(split={"strategy": "magic", "test_size": 0.2, "seed": 1}), "split"),
        (decision(split={"strategy": "random", "test_size": 1.5, "seed": 1}), "split"),
        (decision(name="Bad Name"), "contract"),
        (json.dumps({"version": 2, "ml": ML}), "version"),
        ('{"version":1,"clarify":"why"}', "contract"),
        ("nope", "format"),
        (decision(split={"strategy": "time", "test_size": 0.2, "seed": 1}), "validation"),
    ],
)
def test_ml_rejected_then_corrected(ml_project, bad, error):
    _, tools = ml_project
    script = Script(completed(bad), completed(decision()))
    turn = ml_agent(tools, script).turn([], ASK_ML)
    assert turn.decision_errors == [error] and turn.proposal and len(script.sent) == 2
    assert f"Rejected ({error})" in script.sent[1]["messages"][-1]["content"]


def test_ml_clarify_and_fallbacks(ml_project):
    _, tools = ml_project
    turn = ml_agent(tools, Script(completed('{"version":1,"clarify":"target"}'))).turn(
        [], "Siapkan data ML dari cust"
    )
    assert turn.reply == mlprep.QUESTIONS["target"] and not turn.proposal
    for prompt in [
        "Siapkan data ML lalu jalankan pipeline",
        "Siapkan data ML dan latih model",
        "Read-only: siapkan data ML",
    ]:
        script = Script(reply(""))
        ml_agent(tools, script).turn([], prompt)
        assert script.sent[0]["messages"][0]["content"] != mlprep.PROMPT
    script = Script(reply(""))
    Agent(tools, "m", script, plan_first=False).turn([], ASK_ML)
    assert script.sent[0]["messages"][0]["content"] != mlprep.PROMPT


def test_ml_two_failures_and_stale(ml_project):
    ws, tools = ml_project
    bad = decision(features=["age"])
    turn = ml_agent(tools, Script(completed(bad), completed(bad))).turn([], ASK_ML)
    assert turn.stopped == "error" and not turn.proposal

    def send(**kw):
        ws.tools("job").save_spec(
            json.dumps({**ML_SPEC, "outputs": {"o": {"input": "cust"}}}), "changed"
        )
        return completed(decision())

    turn = ml_agent(tools, send).turn([], ASK_ML)
    assert turn.stopped == "error" and turn.decision_errors == ["stale"] and not turn.proposal


def test_ml_helpers():
    assert mlprep.target_in("prediksi Churn dari data", ["churn", "age"]) == "churn"
    assert mlprep.target_in("siapkan data", ["churn"]) == ""
    assert mlprep.notes("x\ncolumn|type|empty|distinct|notes\na|INT|0|1|constant: x") == {
        "a": "constant: x"
    }


LOAD_SPEC = {
    **SPEC,
    "outputs": {"big_out": {"input": "big", "load": {"table": "sales_big", "mode": "replace"}}},
}
ASK_LOAD = "Rencanakan load big_out ke snowflake database ANALYTICS schema PUBLIC stage @RAW"
PLAN = {
    "platform": "snowflake",
    "output": "big_out",
    "database": "ANALYTICS",
    "schema": "PUBLIC",
    "stage": "@RAW",
}


def load_project(tmp_path, approved=True, run=True):
    ws = Workspace(tmp_path)
    ws.create("job")
    tools = ws.tools("job")
    tools.add_file(ws.save_upload("job", "sales.csv", CSV), "sales.csv", "sales")
    assert tools.save_spec(json.dumps(LOAD_SPEC))["version"] == 1
    for cp in ("after_propose_datasets", "after_spec", *(("before_load",) if approved else ())):
        tools.approve(cp, "tester", "")
    if run:
        assert tools.run_pipeline()["ok"]
    return ws, tools


def load_agent(tools, send, **kw):
    return Agent(tools, "m", send, load_direct=True, plan_first=False, **kw)


def plan(**changes):
    return json.dumps({"version": 1, "load": {**PLAN, **changes}})


def test_load_plan_with_model_arguments(tmp_path):
    _, tools = load_project(tmp_path)
    script = Script(completed(plan()))
    turn = load_agent(tools, script).turn([], ASK_LOAD)
    assert len(script.sent) == 1 and "tools" not in script.sent[0]
    assert (
        turn.decision_accepted
        and turn.grounded
        and '"ANALYTICS"."PUBLIC"."sales_big"' in turn.reply
    )
    assert "belum dijalankan" in turn.reply and not tools.job.reload().loads
    assert turn.trace[-1]["tool"] == "plan_load" and turn.trace[-1]["decided_by"] == "model"
    assert tools.get_spec()["version"] == 1 and not turn.proposal and not turn.run_request


def test_load_without_approval_asks_person(tmp_path):
    _, tools = load_project(tmp_path, approved=False)
    turn = load_agent(tools, Script(completed(plan()))).turn([], ASK_LOAD)
    assert turn.stopped == "ask_human" and "before_load" in turn.reply and not turn.grounded


def test_load_without_run_fails(tmp_path):
    _, tools = load_project(tmp_path, run=False)
    turn = load_agent(tools, Script(completed(plan()))).turn([], ASK_LOAD)
    assert turn.stopped == "error" and not turn.grounded


@pytest.mark.parametrize(
    "bad,error",
    [
        (plan(database="PROD"), "guess"),
        (plan(platform="oracle"), "platform"),
        (plan(output="nope"), "output"),
        (json.dumps({"version": 1, "load": {"platform": "snowflake"}}), "contract"),
    ],
)
def test_load_rejected_then_corrected(tmp_path, bad, error):
    _, tools = load_project(tmp_path)
    script = Script(completed(bad), completed(plan()))
    turn = load_agent(tools, script).turn([], ASK_LOAD)
    assert turn.decision_errors == [error] and turn.grounded


def test_load_clarify_other_and_routing(tmp_path):
    _, tools = load_project(tmp_path)
    turn = load_agent(tools, Script(completed('{"version":1,"clarify":"platform"}'))).turn(
        [], "Rencanakan load big_out"
    )
    assert turn.reply == loader.QUESTIONS["platform"]
    script = Script(completed('{"version":1,"route":"other"}'), reply("ok"))
    turn = load_agent(tools, script).turn([], "Rencanakan load apa saja yang bisa")
    assert turn.decision_errors == ["route_other"] and script.sent[1]["tools"]
    for prompt in ["Rencanakan load lalu jalankan", "Rencanakan load dan verifikasi run"]:
        script = Script(reply(""))
        load_agent(tools, script).turn([], prompt)
        assert script.sent[0]["messages"][0]["content"] != loader.PROMPT


def test_load_cancel(tmp_path):
    _, tools = load_project(tmp_path)
    stop = threading.Event()

    def send(**kw):
        stop.set()
        return completed(plan())

    turn = load_agent(tools, send, cancel=stop).turn([], ASK_LOAD)
    assert turn.stopped == "cancelled" and not turn.grounded
