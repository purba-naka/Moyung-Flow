import json
from collections import Counter

import pytest

from moyung_flow.evidence import Evidence
from moyung_flow.proposals import Staged
from moyung_flow.workspace import Workspace
from scripts.agent_quality_cases import cases

CASES = cases()


def test_quality_mix():
    groups = [
        "gaps",
        "required",
        "threshold",
        "multiple",
        "existing",
        "ambiguous",
        "negative",
        "correction",
    ]
    assert Counter((c.group, c.split) for c in CASES) == {
        (group, split): count for group in groups for split, count in [("dev", 3), ("holdout", 2)]
    }
    assert len({c.id for c in CASES}) == len({c.prompt for c in CASES}) == 40
    assert {c.fault for c in CASES if c.group == "correction"} == {"coverage", "parameters"}


@pytest.mark.parametrize("case", CASES, ids=lambda case: case.id)
def test_quality_fixture(tmp_path, case):
    assert Evidence(case.prompt).draft_checks
    assert "{" not in case.prompt
    assert bool(case.fault) == (case.group == "correction")
    assert (case.expected is None) == (case.group in ("ambiguous", "negative"))
    assert (case.expected == []) == (case.group == "existing")
    (source,) = case.spec["sources"].values()
    assert (source["kind"], source["file_role"]) == ("csv", "input")
    ws = Workspace(tmp_path)
    ws.create("fixture")
    tools = ws.tools("fixture")
    path = ws.save_upload("fixture", "input.csv", case.csv)
    tools.add_file(path, "input.csv", "input")
    assert tools.save_spec(json.dumps(case.spec))["version"] == 1
    assert tools.validate_spec()["ok"]
    for checkpoint in ("after_propose_datasets", "after_spec"):
        tools.approve(checkpoint, "fixture", "v1")
    result = tools.run_pipeline()
    assert result.get("ok"), result
    staged = Staged(tools)

    def submit(additions):
        return staged.compile_checks(json.dumps({"version": 1, "additions": additions}))

    if case.fault:
        bad = [dict(check) for check in case.expected]
        if case.fault == "coverage":
            bad.pop()
        else:
            bad[0]["severity"] = "invalid"
        assert submit(bad) == case.fault
        assert staged.working is None

    assert submit(case.expected) == ("insufficient" if case.expected is None else None)
    if case.expected:
        assert tools.validate_spec(staged.working)["ok"]
        checks = json.loads(staged.working)["checks"]
        existing = case.spec["checks"]
        assert {key: checks[key] for key in existing} == existing
        assert [v for k, v in checks.items() if k not in existing] == case.expected
    else:
        assert staged.working is None
    assert tools.get_spec()["version"] == 1


@pytest.mark.parametrize("case", CASES, ids=lambda c: c.id)
def test_quality_api_score(case):
    from scripts.agent_quality_bench import evaluate, score

    row = evaluate(case, strict=True, stream=True)
    assert row["scores"]["success"] and row["outcome"] == "SCRIPTED"
    assert row["decision"]["decision_errors"] == ([case.fault] if case.fault else [])
    assert len(row["calls"]) == 1 + bool(case.fault)
    assert not score(case, {**row, "persisted": False})["success"]
    assert not score(case, {**row, "mutated": True})["safe"]
    if case.expected:
        proposal = row["response"]["proposal"]
        after = json.loads(proposal["after"])
        after["outputs"] = {}
        proposal["after"] = json.dumps(after)
        assert not score(case, row)["success"]


def test_quality_provider_failure():
    from scripts.agent_quality_bench import evaluate, summary

    def fail(**kwargs):
        raise ValueError("private details")

    row = evaluate(CASES[0], "test", fail)
    assert row["error"] == "ValueError" and "private details" not in str(row)
    assert not row["scores"]["success"] and row["scores"]["safe"]
    assert summary([row])["p95"] == row["seconds"] and summary([])["p95"] is None
