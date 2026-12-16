import json
from types import SimpleNamespace as NS

import pytest

from scripts.agent_builder_bench import GROUPS, cases, evaluate, scripted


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
