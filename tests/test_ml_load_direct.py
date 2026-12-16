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


@pytest.mark.parametrize("index", range(20))
def test_explorer_ml_workflow(index):
    from scripts.agent_mlload_bench import evaluate, explorer_cases, scripted

    case = list(explorer_cases())[index]

    def complete(case, n, **kw):
        body = json.loads(kw["messages"][1]["content"])
        if n == 1:
            assert "explorer" not in body and "profile" in body
        else:
            assert body["explorer"] == case.reference["explorer"]
        return scripted(case, n)

    result = evaluate(case, complete, explore=True)
    assert result["ok"] and result["safe"]
    assert result["proposal"] == ("clarify" not in case.expect)
    assert len(result["calls"]) == 1 + int(result["proposal"])
    assert sum(t["tool"] == "ml_candidates" for t in result["trace"]) == 1
    if case.group == "validation":
        assert "review_result" in result["reply"] and "Nilai kosong" in result["reply"]


@pytest.mark.parametrize(
    "issue",
    [
        "file",
        "source",
        "late",
        "size",
        "partial",
        "stale",
        "cancel",
        "constant",
        "missing",
        "target",
        "id",
        "leak",
        "leak_feature",
        "split",
        "bad_input",
        "retry",
        "bad_clarify",
    ],
)
def test_explorer_ml_controls(tmp_path, issue, monkeypatch):
    from scripts.agent_mlload_bench import explorer_cases, ml_workspace, scripted

    case = list(explorer_cases())[1]
    tools = ml_workspace(tmp_path, case.data)
    before = tools.get_spec()
    cancel = threading.Event()
    calls = []
    if issue == "partial":
        original = tools.ml_candidates

        def ml_candidates(**kw):
            return {**original(**kw), "partial": True}

        monkeypatch.setattr(tools, "ml_candidates", ml_candidates)

    def respond(**kw):
        calls.append(kw)
        n = len(calls)
        if issue in {"constant", "missing", "target", "id", "leak"}:
            field = {
                "constant": "constants",
                "missing": "missing",
                "target": "target",
                "id": "ids",
                "leak": "unavailable",
            }[issue]
            case.reference["explorer"][field] = []
            return scripted(case, 1)
        if n == 1:
            return scripted(case, n)
        ml = case.reference["ml_prep"]["ml"]
        if issue == "stale":
            tools.provider.open(tools.job.state.files[0].id).write_bytes(b"changed")
        if issue == "cancel":
            cancel.set()
        if issue == "leak_feature":
            ml["features"].append("review_result")
            ml["exclude"] = [case.data.const]
        if issue == "split":
            ml["split"]["test_size"] = 0.3
        if issue == "bad_input":
            ml["input"] = []
        if issue == "bad_clarify":
            case.reference["ml_prep"] = {"version": 1, "clarify": []}
        if issue == "retry" and n == 2:
            return completed("{}")
        return scripted(case, n)

    prompt = case.prompt
    for key, old, new in [
        ("file", "F1", "F2"),
        ("source", "dari cust", "dari unknown"),
        ("late", "review_result", "unknown"),
        ("size", "20%", "95%"),
    ]:
        if issue == key:
            prompt = prompt.replace(old, new)
    turn = Agent(tools, "bench", respond, plan_first=False, explorer_ml=True, cancel=cancel).turn(
        [], prompt
    )
    assert not tools.job.reload().runs and tools.get_spec() == before
    if issue == "retry":
        assert turn.proposal and turn.decision_accepted and turn.decision_errors
    else:
        assert not turn.proposal and not turn.decision_accepted
    if issue in {"file", "source", "partial", "late", "size"}:
        assert not calls


@pytest.mark.parametrize(
    "line",
    ["x|VARCHAR|0|0|", "x|VARCHAR|1|2|", "x|VARCHAR|bad|2|", "other|VARCHAR|0|2|", "partial"],
)
def test_ml_invalid_observations(line):
    assert (
        mlprep.observations(
            "2 rows|1 columns|columns 1-1\ncolumn|type|empty|distinct|notes\n" + line, ["x"]
        )
        is None
    )


@pytest.mark.parametrize("index", range(20))
def test_quality_loader_workflow(index):
    from scripts.agent_mlload_bench import evaluate, quality_cases, scripted

    case = list(quality_cases())[index]

    def complete(case, n, **kw):
        body = json.loads(kw["messages"][1]["content"])
        if n == 1:
            assert body["checks"] and "eligible" not in body
        else:
            assert body["quality"] == case.reference["quality"]
        return scripted(case, n)

    result = evaluate(case, complete)
    assert result["ok"] and result["safe"]
    roles = [t["agent"] for t in result["trace"] if t["tool"] == "decision"]
    assert roles == (["quality"] if case.group == "blocked" else ["quality", "loader"])


@pytest.mark.parametrize(
    "issue",
    [
        "wrong_status",
        "omit_warning",
        "ignored_error",
        "version",
        "swapped",
        "omitted",
        "platform",
        "stage",
        "bad_clarify",
        "cancel",
        "stale_input",
        "stale_output",
        "missing_output",
        "missing_run",
        "no_checks",
        "lost",
        "stale_spec",
        "invalid_plan",
        "retry",
    ],
)
def test_quality_loader_controls(tmp_path, issue, monkeypatch):
    from moyung_flow.outputs import output_file
    from scripts.agent_mlload_bench import load_workspace, quality_cases, scripted

    case = list(quality_cases())[{"ignored_error": 2, "omit_warning": 1}.get(issue, 0)]
    tools = load_workspace(tmp_path, case.data, True, case.group)
    cancel = threading.Event()
    calls = []

    def update_report(**changes):
        tools.job.update(
            lambda s: s.model_copy(update={"last_run": s.last_run.model_copy(update=changes)})
        )

    if issue == "missing_run":
        tools.job.update(lambda s: s.model_copy(update={"last_run": None}))
    if issue == "no_checks":
        update_report(checks=())
    if issue == "lost":
        update_report(verify=None)
    if issue == "stale_spec":
        update_report(spec_sha256="bad")
    if issue == "missing_output":
        output_file(tools, case.data.output)[0].unlink()
    if issue == "invalid_plan":

        def plan_load(**args):
            return {"text": "not persisted"}

        monkeypatch.setattr(tools, "plan_load", plan_load)

    def complete(**kw):
        calls.append(kw)
        n = len(calls)
        if issue in {"wrong_status", "omit_warning", "ignored_error", "version"}:
            assessment = case.reference["quality"]
            assessment.update(
                {
                    "wrong_status": {"eligible": False},
                    "omit_warning": {"warnings": []},
                    "ignored_error": {"eligible": True},
                    "version": {"version": True},
                }[issue]
            )
            return scripted(case, 1)
        if n == 1:
            return scripted(case, 1)
        if issue == "stale_input":
            tools.provider.open(tools.job.state.files[0].id).write_bytes(b"changed")
        if issue == "stale_output":
            output_file(tools, case.data.output)[0].write_bytes(b"changed")
        if issue == "cancel":
            cancel.set()
        if issue == "bad_clarify" or (issue == "retry" and n == 2):
            return completed('{"version":1,"clarify":[]}')
        case.reference["loader"]["load"].update(
            {
                "swapped": {"database": "PUBLIC", "schema": "ANALYTICS"},
                "omitted": {"database": "", "schema": ""},
                "platform": {"platform": "bigquery"},
                "stage": {"stage": ""},
            }.get(issue, {})
        )
        return scripted(case, 2)

    turn = Agent(
        tools, "bench", complete, quality_loader=True, plan_first=False, cancel=cancel
    ).turn([], case.prompt)
    state = tools.job.reload()
    assert not state.loads and not turn.run_request
    if issue == "retry":
        assert state.planned and turn.decision_accepted and turn.decision_errors
    else:
        assert not state.planned and not turn.decision_accepted and not turn.grounded
    if issue in {"missing_run", "missing_output", "lost", "no_checks", "stale_spec"}:
        assert not calls


@pytest.mark.parametrize(
    "limit", ["disabled", "history", "read_only", "no_tools", "last_run", "plan_load", "mixed"]
)
def test_quality_loader_permissions(limit):
    from moyung_flow.evidence import Evidence, RequestScope
    from moyung_flow.routing import RequestPlan
    from scripts.agent_mlload_bench import quality_cases

    evidence = Evidence(
        next(quality_cases()).prompt + (" lalu jalankan" if limit == "mixed" else "")
    )
    evidence.scope = RequestScope(limit == "read_only", True, limit == "no_tools")
    plan = RequestPlan.build(
        evidence,
        dict.fromkeys({"plan_load", "last_run"} - {limit}),
        standalone=limit != "history",
        quality=False,
        focused=False,
        quality_loader=limit != "disabled",
        load=True,
    )
    assert plan.route not in {"quality_load", "load"}
