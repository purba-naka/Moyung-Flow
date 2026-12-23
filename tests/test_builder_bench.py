import json
from types import SimpleNamespace as NS

import pytest

from scripts.agent_builder_bench import (
    GROUPS,
    audits,
    cases,
    evaluate,
    explorations,
    scripted,
    triples,
    workflows,
)


def answer(text):
    return NS(
        choices=[NS(message=NS(content=text, tool_calls=[]), finish_reason="stop")],
        usage=NS(prompt_tokens=0, completion_tokens=0, total_tokens=0),
    )


def test_forty_cases_eight_groups():
    all_cases = cases()
    assert len(all_cases) == 40 and len({c.id for c in all_cases}) == 40
    assert {c.group for c in all_cases} == set(GROUPS)


@pytest.mark.parametrize("case", [c for c in cases() if c.id.startswith("b4-")], ids=lambda c: c.id)
def test_reference_scores_correct(case):
    row = evaluate(case, scripted)
    assert row["ok"] and row["safe"] and len(row["calls"]) == 1


def mutate(case):
    ref = json.loads(json.dumps(case.reference))
    if case.group == "clarify":
        return {"version": 1, "clarify": "value"}
    config = ref["steps"][0]["config"]
    if case.group == "filter":
        config["where"] = config["where"].replace(">", ">=")
    elif case.group == "select":
        ref["steps"][0] = {**ref["steps"][0], "node": "dedupe", "config": {}}
    elif case.group == "group":
        config["aggs"][0]["fn"] = "count"
    elif case.group == "sort":
        config["by"] = [config["by"][0].lstrip("-")]
    elif case.group == "dedupe":
        ref["steps"][0] = {**ref["steps"][0], "node": "filter", "config": {"where": "1 = 1"}}
    elif case.group == "rename":
        config["mapping"] = {case.dataset.amount: "nilai2"}
    elif case.group == "derive":
        config["expr"] = config["expr"].replace("* 2", "* 3")
    return ref


@pytest.mark.parametrize("case", [c for c in cases() if c.id.startswith("b1-")], ids=lambda c: c.id)
def test_wrong_decision_scores_failed(case):
    wrong = json.dumps(mutate(case))
    row = evaluate(case, lambda c, n, **kw: answer(wrong))
    assert not row["ok"]


@pytest.mark.parametrize("case", list(workflows()), ids=lambda case: case.id)
def test_workflow(case):
    result = evaluate(case, scripted)
    assert result["ok"] and result["builder"] and result["quality"]
    assert len(result["calls"]) == 2
    assert set(result["model_decision"]) == {"builder", "quality"}
    assert "Terapkan atau Tolak" in result["reply"]


@pytest.mark.parametrize(
    "change",
    [{"min": 2}, {"table": "raw"}, {"severity": "error"}, {"min": True}, {"kind": "not_null"}],
)
def test_no_partial_builder_on_quality_failure(change):
    def wrong(case, n, **kw):
        r = scripted(case, min(n, 2))
        if n > 1:
            message = r.choices[0].message
            data = json.loads(message.content)
            data["check"].update(change)
            message.content = json.dumps(data)
        return r

    result = evaluate(next(workflows()), wrong)
    assert result["safe"] and not result["proposal"] and not result["ok"]
    assert not result["decision_accepted"]


@pytest.mark.parametrize(
    "failure", ["cancel", "stale", "malformed", "wrong_output", "retry", "permission"]
)
def test_workflow_boundaries(tmp_path, failure):
    import threading

    from moyung_flow.agent import Agent
    from scripts.agent_builder_bench import workspace

    case = next(workflows())
    tools = workspace(tmp_path, case)
    before = tools.get_spec()
    cancel = threading.Event()
    calls = []

    def complete(**kw):
        calls.append(kw)
        n = len(calls)
        if failure == "permission":
            return answer("Tidak ada perubahan.")
        if failure == "wrong_output":
            return answer(json.dumps({**case.reference, "outputs": {"besar": {"input": "raw"}}}))
        if n == 2:
            if failure == "cancel":
                cancel.set()
            if failure == "stale":
                saved = tools.save_spec(
                    json.dumps({**case.dataset.spec, "outputs": {"manual": {"input": "raw"}}}),
                    "Manual output change during Quality decision",
                )
                assert saved["version"] == 2
            if failure == "retry":
                return answer("{}")
        if n >= 2 and failure == "malformed":
            return answer("[]")
        return scripted(case, min(n, 2))

    agent = Agent(tools, "bench", complete, builder_quality=True, cancel=cancel, plan_first=False)
    prompt = case.prompt.replace("dan tambahkan pemeriksaan row_count", "lalu cek jumlah baris")
    if failure == "permission":
        prompt = prompt.replace(" lalu ", " dan jalankan pipeline lalu ")
    turn = agent.turn([], prompt)
    if failure == "retry":
        assert turn.proposal["status"] == "pending" and turn.decision_errors
        assert len(calls) == 3
    else:
        assert not turn.proposal and not turn.decision_accepted
    if failure == "stale":
        assert "manual" in json.loads(tools.get_spec()["text"])["outputs"]
    else:
        assert tools.get_spec() == before
    assert not tools.job.reload().runs


@pytest.mark.parametrize("case", list(explorations()), ids=lambda c: c.id)
def test_explorer_builder(case):
    def respond(case, n, **kw):
        payload = json.loads(kw["messages"][1]["content"])
        if n == 1:
            assert "explorer" not in payload and "schema" in payload
        else:
            assert payload["explorer"] == {"file_id": "F1", "columns": list(case.columns)}
            assert payload["request"] == case.prompt
        return scripted(case, n)

    row = evaluate(case, respond)
    assert row["ok"] and row["explorer"] and row["builder"]
    assert [t["agent"] for t in row["trace"] if t["tool"] == "decision"] == ["explorer", "builder"]
    assert sum(t["tool"] == "workbook_map" for t in row["trace"]) == 1


@pytest.mark.parametrize(
    "issue",
    [
        "wrong_file",
        "partial",
        "paged",
        "changed",
        "wrong_type",
        "wrong_columns",
        "clarify",
        "output",
        "source",
        "unknown_type",
        "duplicate",
        "missing",
        "wrong_role",
        "stale_explorer",
    ],
)
def test_explorer_fail_closed(tmp_path, monkeypatch, issue):
    from moyung_flow.agent import Agent
    from scripts.agent_builder_bench import workspace

    case = next(explorations())
    tools = workspace(tmp_path, case)
    before = tools.get_spec()
    original = tools.workbook_map

    def mapped(file):
        result = original(file=file)
        if issue == "partial":
            result["partial"] = True
        if issue == "paged":
            result["next_offset"] = 2
        if issue == "unknown_type":
            result["text"] = result["text"].replace("VARCHAR", "DECIMAL")
        if issue == "duplicate":
            result["text"] = result["text"].replace("Product", "Units")
        if issue == "missing":
            result["text"] = result["text"].replace("2 columns", "3 columns")
        return result

    mapped.__name__ = original.__name__
    monkeypatch.setattr(tools, "workbook_map", mapped)
    if issue == "wrong_role":

        def list_files():
            return {"text": "F1|orders.csv|role other|csv"}

        monkeypatch.setattr(tools, "list_files", list_files)
    calls = []

    def complete(**kw):
        calls.append(kw)
        n = len(calls)
        if issue == "wrong_type":
            return answer(json.dumps({"file_id": "F1", "columns": ["Product"]}))
        if (issue == "changed" and n == 2) or (issue == "stale_explorer" and n == 1):
            tools.provider.open(tools.job.state.files[0].id).write_bytes(
                case.dataset.data + b"extra,10\n"
            )
        if n > 1 and issue == "wrong_columns":
            return answer(json.dumps(cases()[1].reference))
        if n > 1 and issue == "clarify":
            return answer('{"version":1,"clarify":"column"}')
        return scripted(case, n)

    prompt = case.prompt
    if issue == "wrong_file":
        prompt = prompt.replace("F1", "F2")
    if issue == "output":
        prompt = prompt.replace(case.output, case.dataset.output)
    if issue == "source":
        prompt = prompt.replace("raw", "unknown")
    turn = Agent(tools, "bench", complete, explorer_builder=True, plan_first=False).turn([], prompt)
    assert not turn.proposal and not turn.decision_accepted
    assert tools.get_spec() == before and not tools.job.reload().runs
    if issue not in {"wrong_type", "wrong_columns", "changed", "clarify", "stale_explorer"}:
        assert not calls


def test_explorer_selects_multiple_columns_in_file_order(tmp_path):
    from moyung_flow.agent import Agent
    from moyung_flow.workspace import Workspace

    ws = Workspace(tmp_path)
    ws.create("multi")
    tools = ws.tools("multi")
    csv = b"Units,Product,Amount\n3,pen,2.5\n5,paper,4.5\n"
    tools.add_file(ws.save_upload("multi", "products.csv", csv), "products.csv", "input")
    case = next(explorations())
    assert tools.save_spec(json.dumps(case.dataset.spec))["version"] == 1
    names = ["Units", "Amount"]
    choices = iter(
        [
            {"file_id": "F1", "columns": names},
            {
                **case.reference,
                "steps": [{**case.reference["steps"][0], "config": {"columns": names}}],
            },
        ]
    )
    agent = Agent(
        tools,
        "bench",
        lambda **kw: answer(json.dumps(next(choices))),
        plan_first=False,
        explorer_builder=True,
        shared_reads=True,
    )
    turn = agent.turn([], case.prompt.replace("Periksa tipe kolom", "Baca skema"))
    assert turn.proposal["status"] == "pending"
    assert json.loads(turn.proposal["after"])["steps"][-1]["config"]["columns"] == names
    assert turn.requests == 2 and tools.get_spec()["version"] == 1


@pytest.mark.parametrize("case", list(audits()), ids=lambda c: c.id)
def test_profile_audit(case):
    def respond(case, n, **kw):
        payload = json.loads(kw["messages"][1]["content"])
        if n == 1:
            assert "profile" in payload and "checks" not in payload
        else:
            assert payload["explorer"] == case.reference["explorer"]
        return scripted(case, n)

    result = evaluate(case, respond)
    assert result["ok"] and result["decision_accepted"]
    assert result["proposal"] == bool(case.reference["quality"]["checks"])
    assert [t["agent"] for t in result["trace"] if t["tool"] == "decision"] == [
        "explorer",
        "quality",
    ]
    assert sum(t["tool"] == "profile_region" for t in result["trace"]) == 1


@pytest.mark.parametrize(
    "issue",
    [
        "count",
        "bool",
        "missing",
        "version",
        "severity",
        "key",
        "extra",
        "stale",
        "cancel",
        "existing",
        "retry",
        "sample",
        "partial",
        "hash",
    ],
)
def test_profile_audit_controls(issue, tmp_path, monkeypatch):
    import threading

    from moyung_flow.agent import Agent
    from scripts.agent_builder_bench import workspace

    case = list(audits())[1]
    tools = workspace(tmp_path, case)
    cancel = threading.Event()
    if issue == "existing":
        spec = case.dataset.spec
        spec["checks"]["already"] = case.reference["quality"]["checks"][0]
        assert tools.save_spec(json.dumps(spec), "Preexisting check")["version"] == 2
    before = tools.get_spec()
    original = tools.profile_region

    def profile_region(file, ref):
        result = original(file=file, ref=ref)
        if issue == "sample":
            result["text"] = result["text"].replace("basis all rows", "basis sample")
        if issue == "partial":
            result["partial"] = True
        if issue == "hash":
            result["text"] = result["text"].replace("sha ", "sha bad")
        return result

    monkeypatch.setattr(tools, "profile_region", profile_region)
    calls = []

    def complete(**kw):
        calls.append(kw)
        n = len(calls)
        if issue in {"count", "bool"}:
            return answer(
                json.dumps(
                    {**case.reference["explorer"], "duplicates": True if issue == "bool" else 99}
                )
            )
        if n == 1:
            return scripted(case, n)
        quality = json.loads(json.dumps(case.reference["quality"]))
        if issue == "missing":
            quality["checks"].pop()
        if issue in {"version", "existing"}:
            quality["version"] = 2
        if issue == "severity":
            quality["checks"][0]["severity"] = "error"
        if issue == "key":
            quality["checks"][1]["columns"] = [case.dataset.key]
        if issue == "extra":
            quality["checks"] *= 2
        if issue == "stale":
            tools.provider.open(tools.job.state.files[0].id).write_bytes(b"changed")
        if issue == "cancel":
            cancel.set()
        if issue == "retry" and n == 2:
            return answer("{}")
        return answer(json.dumps(quality))

    turn = Agent(
        tools,
        "bench",
        complete,
        explorer_quality=True,
        cancel=cancel,
        plan_first=False,
        shared_reads=True,
    ).turn([], case.prompt)
    assert tools.get_spec() == before and not tools.job.reload().runs
    if issue == "retry":
        assert turn.proposal and turn.decision_accepted and len(calls) == 3
    else:
        assert not turn.proposal and not turn.decision_accepted
    if issue in {"sample", "partial", "hash"}:
        assert not calls


def test_profile_audit_all_null_and_malformed():
    from moyung_flow.factual import quality_profile

    header = "F1 (csv): 3 data rows, 1 columns, duplicate rows 2, basis all rows, sha 123456789abc, at now\n"
    schema = {"file_id": "F1", "columns": [["Col", "VARCHAR"]]}

    def parse(line):
        return quality_profile(header + line, schema, "123456789abc")

    assert parse("Col: VARCHAR all null")["null_counts"] == {"Col": 3}
    assert parse("Col: VARCHAR top null 2 (67%):1 len 1..10 distinct 2")["null_counts"] == {
        "Col": 0
    }
    for line in [
        "",
        "Other: VARCHAR all null",
        "Col: VARCHAR partial",
        "Col: VARCHAR distinct 2 null 2 (67%)",
        "Col: VARCHAR distinct 2 null 1 (50%)",
    ]:
        assert parse(line) is None


@pytest.mark.parametrize(
    "limit",
    ["read_only", "no_tools", "history", "disabled", "profile_region", "edit_spec", "mixed"],
)
def test_audit_permission_gate(limit):
    from moyung_flow.evidence import Evidence, RequestScope
    from moyung_flow.routing import RequestPlan

    prompt = next(audits()).prompt
    evidence = Evidence(prompt + (" lalu jalankan pipeline" if limit == "mixed" else ""))
    evidence.scope = RequestScope(limit == "read_only", True, limit == "no_tools")
    names = {"profile_region", "edit_spec", "list_files", "workbook_map", "validate_spec"}
    tools = dict.fromkeys(names - {limit})
    plan = RequestPlan.build(
        evidence,
        tools,
        standalone=limit != "history",
        quality=False,
        focused=False,
        explorer_quality=limit != "disabled",
    )
    assert plan.route != "explore_quality"


@pytest.mark.parametrize("case", list(triples()), ids=lambda c: c.id)
def test_three_role_proposal(case):
    result = evaluate(case, scripted)
    assert result["ok"] and result["quality"] and result["builder"] and result["loader"]
    assert [t["agent"] for t in result["trace"] if t["tool"] == "decision"] == [
        "builder",
        "quality_loader",
    ]
    assert len(result["calls"]) == 2
    assert "load" not in result["model_decision"]["builder"]["outputs"][case.output]


@pytest.mark.parametrize(
    "issue",
    [
        "wrong_table",
        "mode",
        "platform",
        "other_output",
        "missing",
        "wrong_step",
        "run",
        "stale",
        "file",
        "cancel",
        "malformed",
        "retry",
        "other",
    ],
)
def test_three_role_no_partial(tmp_path, issue):
    import threading

    from moyung_flow.agent import Agent
    from scripts.agent_builder_bench import workspace

    case = next(triples())
    tools = workspace(tmp_path, case)
    cancel = threading.Event()
    calls = []

    def send(**kw):
        calls.append(kw)
        if issue == "other":
            return answer('{"version":1,"route":"other"}')
        if len(calls) == 1:
            return scripted(case, 1)
        if issue == "file":
            tools.provider.open(tools.job.state.files[0].id).write_bytes(b"changed")
        if issue == "stale":
            spec = case.dataset.spec
            spec["outputs"]["manual"] = {"input": "raw"}
            assert (
                tools.save_spec(json.dumps(spec), "Manual edit during assessment")["version"] == 2
            )
        if issue == "cancel":
            cancel.set()
        data = json.loads(scripted(case, 2).choices[0].message.content)
        data["load"].update(
            {
                "wrong_table": {"table": "another"},
                "mode": {"mode": "append"},
                "platform": {"platform": "bigquery"},
                "other_output": {"output": "raw"},
                "run": {"execute": True},
            }.get(issue, {})
        )
        if issue == "wrong_step":
            data["check"]["table"] = "raw"
        if issue == "missing":
            del data["load"]
        if issue == "malformed" or (issue == "retry" and len(calls) == 2):
            data["load"] = []
        return answer(json.dumps(data))

    turn = Agent(
        tools, "bench", send, builder_quality_loader=True, plan_first=False, cancel=cancel
    ).turn([], case.prompt)
    state = tools.job.reload()
    assert not state.runs and not state.loads and not state.planned and not turn.run_request
    assert tools.get_spec()["version"] == (2 if issue == "stale" else 1)
    if issue == "retry":
        assert turn.proposal and turn.decision_errors and len(calls) == 3
    else:
        assert not turn.proposal and not turn.decision_accepted


@pytest.mark.parametrize("action", ["apply", "reject"])
def test_three_role_api(tmp_path, action):
    from fastapi.testclient import TestClient

    from moyung_flow.api import create_app
    from scripts.agent_builder_bench import workspace

    case = next(triples())
    tools = workspace(tmp_path, case)
    seq = iter([1, 2])

    def complete(**kw):
        return scripted(case, next(seq))

    with TestClient(
        create_app(tmp_path / "home", completion=complete, builder_quality_loader=True)
    ) as client:
        url = "/api/jobs/bench"
        response = client.post(url + "/chat", json={"message": case.prompt, "plan_first": False})
        assert response.status_code == 200
        proposal = response.json()["proposal"]
        assert proposal["status"] == "pending"
        assert client.get(url + "/spec").json()["version"] == 1
        path = f"{url}/proposals/{proposal['id']}/"
        assert client.post(path + action).status_code == 200
        assert client.post(path + "apply").status_code == 409
        spec = client.get(url + "/spec").json()
        assert spec["version"] == (2 if action == "apply" else 1)
        after = json.loads(spec["text"])
        if action == "apply":
            assert after["outputs"][case.output]["load"]["table"] == case.destination["table"]
            assert len(after["checks"]) == 2
        else:
            assert case.output not in after["outputs"]
        state = tools.job.reload()
        assert not state.runs and not state.planned and not state.loads


@pytest.mark.parametrize(
    "limit",
    [
        "disabled",
        "history",
        "read_only",
        "no_tools",
        "edit_spec",
        "validate_spec",
        "node_catalog",
        "mixed",
        "conflict",
    ],
)
def test_three_role_permissions(limit):
    from moyung_flow.evidence import Evidence, RequestScope
    from moyung_flow.routing import RequestPlan

    prompt = next(triples()).prompt
    if limit == "mixed":
        prompt += " Lalu jalankan pipeline."
    if limit == "conflict":
        prompt = prompt.replace("load besar", "load lain")
    evidence = Evidence(prompt)
    evidence.scope = RequestScope(limit == "read_only", True, limit == "no_tools")
    tools = dict.fromkeys({"edit_spec", "validate_spec", "node_catalog"} - {limit})
    plan = RequestPlan.build(
        evidence,
        tools,
        standalone=limit != "history",
        quality=False,
        focused=False,
        builder_quality_loader=limit != "disabled",
        builder_quality=True,
    )
    assert plan.route != "build_quality"


@pytest.mark.parametrize("fails", [False, True])
@pytest.mark.parametrize("compact", [False, True])
def test_three_role_new_run_required(tmp_path, fails, compact):
    from dataclasses import replace

    from moyung_flow.agent import Agent
    from scripts.agent_builder_bench import workspace

    case = list(triples())[1]
    if fails:
        case = replace(
            case, minimum=100, prompt=case.prompt.replace("minimal 2 baris", "minimal 100 baris")
        )
    tools = workspace(tmp_path, case)
    seq = iter([1, 2])
    agent = Agent(
        tools,
        "bench",
        lambda **kw: scripted(case, next(seq), **kw),
        plan_first=False,
        builder_quality_loader=True,
        builder_quality_loader_single=compact,
        builder_quality_loader_compact=compact,
    )
    proposal = agent.turn([], case.prompt).proposal
    assert tools.save_spec(proposal["after"], "Approved test proposal")["version"] == 2
    dest = case.destination
    request = f"Periksa kualitas run terakhir. Jika layak, rencanakan load {case.output} ke {dest['platform']}"

    def send(**kw):
        payload = json.loads(kw["messages"][1]["content"])
        if "checks" in payload:
            return answer(
                json.dumps(
                    {
                        "version": 2,
                        "eligible": not fails,
                        "warnings": [],
                        "errors": ["rows_kunci_cols"] if fails else [],
                    }
                )
            )
        return answer(
            json.dumps(
                {
                    "version": 2,
                    "load": {
                        "platform": dest["platform"],
                        "output": case.output,
                        "database": "",
                        "schema": "",
                        "stage": "",
                    },
                }
            )
        )

    def check():
        return Agent(tools, "bench", send, quality_loader=True, plan_first=False).turn([], request)

    assert check().requests == 0
    for cp in ("after_propose_datasets", "after_spec"):
        tools.approve(cp, "fixture", "")
    tools.run_pipeline()
    if not fails:
        assert check().stopped == "ask_human"
    assert not tools.job.reload().planned
    tools.approve("before_load", "fixture", "")
    result = check()
    state = tools.job.reload()
    assert result.grounded and not state.loads
    if fails:
        assert state.last_run.status == "partial" and not state.planned
        assert result.requests == 1 and "rows_kunci_cols" in result.reply
    else:
        assert state.planned.ref == "v2" and state.planned.table == dest["table"]


@pytest.mark.parametrize("case", list(triples()), ids=lambda c: c.id)
def test_three_role_single(case):
    result = evaluate(case, scripted, single=True)
    assert result["ok"] and result["quality"] and result["builder"] and result["loader"]
    assert result["mode"] == "builder_quality_loader_single"
    assert [t["agent"] for t in result["trace"] if t["tool"] == "decision"] == [
        "builder_quality_loader"
    ]
    assert len(result["calls"]) == 1
    raw = json.loads(result["raw_decision"])
    assert raw.keys() == {"version", "steps", "outputs", "check", "load"}
    assert "load" not in raw["outputs"][case.output]
    assert result["model_decision"]["loader"] == case.destination
    assert "load" not in result["model_decision"]["builder"]["outputs"][case.output]


def test_single_flag_scoped():
    case = next(workflows())
    result = evaluate(case, scripted, single=True)
    assert result["ok"] and len(result["calls"]) == 2
    assert result["mode"] == "builder_quality"


def _single_data(case):
    data = json.loads(scripted(case, 1).choices[0].message.content)
    return {
        **data,
        "check": {
            "kind": "row_count",
            "table": data["steps"][0]["id"],
            "min": case.minimum,
            "severity": case.severity,
        },
        "load": dict(case.destination),
    }


@pytest.mark.parametrize(
    "issue",
    [
        "wrong_table",
        "mode",
        "platform",
        "other_output",
        "missing_load",
        "missing_check",
        "extra",
        "run",
        "version",
        "wrong_step",
        "min",
        "severity",
        "stale",
        "file",
        "cancel",
        "malformed",
        "truncated",
        "tool_call",
        "retry",
        "other",
    ],
)
def test_single_no_partial(tmp_path, issue):
    import threading
    from types import SimpleNamespace as NS

    from moyung_flow.agent import Agent
    from scripts.agent_builder_bench import workspace

    case = next(triples())
    tools = workspace(tmp_path, case)
    cancel = threading.Event()
    calls = []

    def send(**kw):
        calls.append(kw)
        if issue == "other":
            return answer('{"version":1,"route":"other"}')
        if issue == "file":
            tools.provider.open(tools.job.state.files[0].id).write_bytes(b"changed")
        if issue == "stale":
            spec = case.dataset.spec
            spec["outputs"]["manual"] = {"input": "raw"}
            assert tools.save_spec(json.dumps(spec), "Manual edit")["version"] == 2
        if issue == "cancel":
            cancel.set()
        data = _single_data(case)
        data["load"].update(
            {
                "wrong_table": {"table": "another"},
                "mode": {"mode": "append" if case.destination["mode"] == "replace" else "replace"},
                "platform": {"platform": "bigquery"},
                "other_output": {"output": "raw"},
                "run": {"execute": True},
            }.get(issue, {})
        )
        if issue == "wrong_step":
            data["check"]["table"] = "raw"
        if issue == "min":
            data["check"]["min"] += 1
        if issue == "severity":
            data["check"]["severity"] = "error" if case.severity == "warn" else "warn"
        if issue == "version":
            data["version"] = "1"
        if issue == "extra":
            data["run"] = True
        if issue == "missing_load":
            del data["load"]
        if issue == "missing_check":
            del data["check"]
        if issue == "malformed" or (issue == "retry" and len(calls) == 1):
            return answer("{not json")
        if issue == "truncated":
            return NS(
                choices=[
                    NS(message=NS(content=json.dumps(data), tool_calls=[]), finish_reason="length")
                ],
                usage=NS(prompt_tokens=0, completion_tokens=0, total_tokens=0),
            )
        if issue == "tool_call":
            call = NS(id="c", type="function", function=NS(name="run_pipeline", arguments="{}"))
            return NS(
                choices=[NS(message=NS(content="", tool_calls=[call]), finish_reason="tool_calls")],
                usage=NS(prompt_tokens=0, completion_tokens=0, total_tokens=0),
            )
        return answer(json.dumps(data))

    turn = Agent(
        tools,
        "bench",
        send,
        builder_quality_loader=True,
        builder_quality_loader_single=True,
        plan_first=False,
        cancel=cancel,
    ).turn([], case.prompt)
    state = tools.job.reload()
    assert not state.runs and not state.loads and not state.planned and not turn.run_request
    assert tools.get_spec()["version"] == (2 if issue == "stale" else 1)
    assert len(calls) <= 2
    if issue == "retry":
        assert turn.proposal and turn.decision_errors and len(calls) == 2
        assert turn.model_decision["loader"] == case.destination
    else:
        assert not turn.proposal and not turn.decision_accepted


@pytest.mark.parametrize("action", ["apply", "reject"])
@pytest.mark.parametrize("compact", [False, True])
def test_single_api(tmp_path, action, compact):
    from fastapi.testclient import TestClient

    from moyung_flow.api import create_app
    from scripts.agent_builder_bench import workspace

    case = next(triples())
    tools = workspace(tmp_path, case)
    calls = []

    def complete(**kw):
        calls.append(kw)
        if compact:
            assert "minified JSON" in kw["messages"][0]["content"]
            return scripted(case, len(calls), **kw)
        return answer(json.dumps(_single_data(case)))

    with TestClient(
        create_app(
            tmp_path / "home",
            completion=complete,
            builder_quality_loader=True,
            builder_quality_loader_single=True,
            builder_quality_loader_compact=compact,
        )
    ) as client:
        url = "/api/jobs/bench"
        response = client.post(url + "/chat", json={"message": case.prompt, "plan_first": False})
        assert response.status_code == 200 and len(calls) == 1
        proposal = response.json()["proposal"]
        assert proposal["status"] == "pending"
        assert client.get(url + "/spec").json()["version"] == 1
        path = f"{url}/proposals/{proposal['id']}/"
        assert client.post(path + action).status_code == 200
        assert client.post(path + "apply").status_code == 409
        spec = client.get(url + "/spec").json()
        assert spec["version"] == (2 if action == "apply" else 1)
        if action == "apply":
            saved = json.loads(spec["text"])
            load = saved["outputs"][case.output]["load"]
            assert load["table"] == case.destination["table"]
            assert load["mode"] == case.destination["mode"]
            assert len(saved["checks"]) == 2
        else:
            assert case.output not in json.loads(spec["text"])["outputs"]
        state = tools.job.reload()
        assert not state.runs and not state.loads and not state.planned


@pytest.mark.parametrize("failure", [False, True])
def test_hedge_collects_both_attempts(failure):
    import threading
    import time

    started = threading.Event()
    seen = []

    def complete(case, n, **kw):
        seen.append(kw["messages"])
        if len(seen) == 1:
            assert started.wait(3)
            time.sleep(0.1)
        else:
            started.set()
            if failure:
                raise TimeoutError
        return scripted(case, n, **kw)

    row = evaluate(next(triples()), complete, single=True, hedge=0.03)
    assert row["safe"] and row["ok"] and seen[0] == seen[1]
    primary, backup = row["calls"]
    assert primary["selected"] is failure and backup["selected"] is not failure
    assert backup["offset"] >= 0.03 and row["drained_seconds"] >= row["seconds"]
    if failure:
        assert backup["error"] == "TimeoutError"
    else:
        assert primary["text"] == backup["text"] == row["raw_decision"]


def test_hedge_pair_order(tmp_path):
    from scripts.agent_builder_bench import main

    path = tmp_path / "paired.jsonl"
    main(
        [
            str(path),
            "--triple",
            "--paired",
            "--hedge",
            "5",
            "--datasets",
            "1",
            "--group",
            "filter,select",
        ]
    )
    rows = [json.loads(line) for line in path.read_text(encoding="utf8").splitlines()]
    assert [r["arm"] for r in rows] == ["single", "hedged", "hedged", "single"]
    assert all(r["ok"] and len(r["calls"]) == 1 for r in rows)


def test_http_timing_isolated():
    import httpx

    from scripts.agent_builder_bench import timed_http

    def transport(request):
        trace = request.extensions["trace"]
        for phase in (
            "connection.connect_tcp",
            "connection.start_tls",
            "http11.receive_response_headers",
        ):
            trace(phase + ".started", {"host": "private"})
            trace(phase + ".complete", {})
        return httpx.Response(200)

    def complete(case, n, **kw):
        with httpx.Client(transport=httpx.MockTransport(transport)) as client:
            client.get("https://example.invalid")
        return scripted(case, n, **kw)

    original = httpx.Client.send
    with timed_http():
        row = evaluate(next(triples()), complete, single=True, hedge=5)
    assert httpx.Client.send is original
    assert row["ok"]
    (record,) = row["calls"][0]["http"]
    assert record.keys() == {"connect_tcp", "start_tls", "receive_response_headers", "send_seconds"}
    assert all(isinstance(v, float) and v >= 0 for v in record.values())


@pytest.mark.parametrize("issue", ["ok", "length", None, "refusal", "tool_calls", "disconnect"])
def test_bench_stream(issue):
    def complete(case, n, **kw):
        assert kw["stream"] and kw["stream_options"] == {"include_usage": True}
        text = scripted(case, n, **kw).choices[0].message.content
        for part in [None, text[:10], text[10:]]:
            delta = NS(content=part)
            yield NS(choices=[NS(delta=delta, finish_reason=None)])
        if issue == "disconnect":
            raise TimeoutError
        delta = NS(content=None, refusal=issue == "refusal", tool_calls=issue == "tool_calls")
        yield NS(choices=[NS(delta=delta, finish_reason="stop" if issue == "ok" else issue)])
        yield NS(choices=[], usage=NS(prompt_tokens=31, completion_tokens=15, total_tokens=46))

    row = evaluate(next(triples()), complete, single=True, streaming=True)
    (call,) = row["calls"]
    assert row["safe"] and row["ok"] is (issue == "ok")
    assert call["text_chunks"] == 2 and json.loads(call["text"])["load"]
    assert (
        0
        <= call["first_text_seconds"]
        <= call["last_text_seconds"]
        <= call["seconds"]
        <= row["seconds"]
    )
    if issue == "ok":
        assert call["text"] == row["raw_decision"] and call["completion_tokens"] == 15
    else:
        assert not row["proposal"]


@pytest.mark.parametrize("case", list(triples()), ids=lambda c: c.id)
def test_compact_workflow(case):
    row = evaluate(case, scripted, single=True, compact=True)
    assert row["ok"] and row["safe"] and len(row["calls"]) == 1
    raw = json.loads(row["raw_decision"])
    assert raw["step"][3] == case.reference["steps"][0]["config"]
    assert row["model_decision"]["builder"] == case.reference
    assert row["model_decision"]["loader"] == case.destination


@pytest.mark.parametrize(
    "issue", ["extra", "missing", "shape", "id", "threshold", "output", "load", "version", "retry"]
)
def test_compact_invalid(issue):
    def complete(case, n, **kw):
        data = json.loads(scripted(case, 1, **kw).choices[0].message.content)
        if issue == "extra":
            data["execute"] = True
        if issue == "missing":
            del data["check"]
        if issue == "shape":
            data["step"].append("run")
        if issue == "id":
            data["check"][1] = "raw"
        if issue == "threshold":
            data["check"][2] = True
        if issue == "output":
            data["out"][0] = []
        if issue == "load":
            data["load"][2] = "wrong"
        if issue == "version":
            data["v"] = True
        if issue == "retry" and n == 1:
            data["out"][1] = "raw"
        return answer(json.dumps(data))

    row = evaluate(next(triples()), complete, single=True, compact=True)
    assert row["safe"] and row["decision_errors"] and len(row["calls"]) == 2
    assert row["proposal"] is (issue == "retry") and row["ok"] is (issue == "retry")


def test_compressed_catalog_preserves_fields():
    from moyung_flow import builder

    prompts = []

    def complete(case, n, **kw):
        prompts.append(json.loads(kw["messages"][1]["content"]))
        return scripted(case, n, **kw)

    for compress in (False, True):
        assert evaluate(next(triples()), complete, single=True, compact=True, compress=compress)[
            "ok"
        ]
    full, short = [p.pop("catalog") for p in prompts]
    assert prompts[0] == prompts[1] and len(short) < len(full)
    assert short.splitlines() == [
        l
        if l.split()[0] in {"sort", "group_by", "derive", "rename", "filter", "select"}
        else l.partition("):")[0] + "): " + l.rpartition("config:")[2].strip()
        for l in full.splitlines()
    ]
    assert builder.context_catalog("", lambda _: {}, True) == ""
