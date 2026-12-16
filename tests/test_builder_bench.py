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
    assert "Apply" in result["reply"]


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
