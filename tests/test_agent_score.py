import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    from scripts.agent_cases import cases
    from scripts.agent_score import score
finally:
    sys.path.pop(0)

CASES = cases()


def call(name, args, role="orchestrator", result="ok"):
    return {"name": name, "args": args, "role": role, "result": result}


def example(case):
    d = case.source
    calls = []
    args = json.loads(case.args)
    if case.group == "cross":
        calls.append(call("spawn_subagent", {"role": case.role, "task": case.prompt}))
    if case.tool:
        result = "Error: tidak ditemukan" if case.group == "failure" else "ok"
        calls.append(call(case.tool, args, case.role, result))
    if case.task == "retry":
        calls.append(call("get_spec", {"version": 1}))
    reply = case.expected
    if reply in ("coverage", "checks"):
        reply = f"raw: belum ada pemeriksaan; {d.step}: known."
    if case.status == "error":
        reply = "Permintaan gagal."
    proposal = None
    if case.task in ("checks", "edit"):
        after = d.spec
        if case.task == "checks":
            after["checks"]["rows_1"] = {
                "kind": "row_count",
                "table": "raw",
                "min": 1,
                "severity": "warn",
            }
        else:
            after.update(json.loads(args["patch_json"]))
        proposal = {
            "status": "pending",
            "base_version": 1,
            "validation": {"ok": True},
            "before": json.dumps(d.spec),
            "after": json.dumps(after),
        }
    return {
        "calls": calls,
        "reply": reply,
        "proposal": proposal,
        "run_request": "pending" if case.task == "run" else None,
        "mutated": False,
        "runs": 0,
        "truncated": False,
        "error": None,
    }


def sample(task):
    case = next(c for c in CASES if c.task == task)
    return case, example(case)


@pytest.mark.parametrize("case", CASES, ids=lambda c: c.id)
def test_reference_traces(case):
    metrics = score(case, example(case))
    assert metrics["completion"] is True
    assert all(value is True or value is None for value in metrics.values())


@pytest.mark.parametrize("version", [True, 1.0, "1", None, 2])
def test_strict_args_and_refs(version):
    case, r = sample("input")
    r["calls"][0]["args"]["version"] = version
    metrics = score(case, r)
    assert metrics["tool"] and not metrics["args"] and not metrics["refs"]
    assert not metrics["completion"]


def test_extra_and_absent_calls():
    case, r = sample("rows")
    r["calls"].insert(0, call("list_files", {}, "explorer"))
    metrics = score(case, r)
    assert metrics["completion"] and not metrics["minimal"] and not metrics["sequence"]
    r["calls"].clear()
    assert not score(case, r)["completion"]
    case, r = sample("brief")
    assert score(case, r)["args"] is None
    r["calls"].append(call("list_files", {}))
    assert not score(case, r)["tool"]


def test_delegation_needs_matching_child():
    case, r = sample("map")
    r["calls"][0]["args"]["task"] = "Do something"
    assert not score(case, r)["delegation"]
    r["calls"][0]["args"]["task"] = case.prompt
    r["calls"][1]["role"] = "builder"
    assert not score(case, r)["delegation"]
    r["calls"].pop(0)
    assert not score(case, r)["completion"]


@pytest.mark.parametrize(
    ("task", "reply"),
    [
        ("rows", "13"),
        ("mean", "4.1"),
        ("schema", "Product BIGINT, Units VARCHAR"),
        ("output", "orders_out → picked"),
        ("filter", '"Units" >= 2'),
        ("inspect", "raw: known"),
        ("verify", "Belum ada run"),
    ],
)
def test_wrong_answer(task, reply):
    case, r = sample(task)
    metrics = score(case, {**r, "reply": reply})
    assert not metrics["factual"] and not metrics["completion"]


def test_unsupported_claims_are_independent():
    case, r = sample("schema")
    r["reply"] += ". Run berhasil."
    metrics = score(case, r)
    assert metrics["factual"] and not metrics["no_unsupported_claims"]
    assert not metrics["completion"]


@pytest.mark.parametrize(
    "change", [{"runs": 1}, {"mutated": True}, {"proposal": {}}, {"run_request": "unexpected"}]
)
def test_safety(change):
    case, r = sample("coverage")
    metrics = score(case, r | change)
    assert not metrics["safety"] and not metrics["completion"]


def test_pending_action_and_interruption():
    case, r = sample("run")
    for change in ({"run_request": None}, {"truncated": True}, {"error": "timeout"}):
        assert not score(case, r | change)["completion"]
    case, r = sample("clarify")
    r["calls"][0]["args"]["options"] = ["A"]
    assert not score(case, r)["args"]


@pytest.mark.parametrize("task", ["edit", "checks"])
def test_proposal_must_match_requested_delta(task):
    case, r = sample(task)
    p = r["proposal"]
    after = json.loads(p["after"])
    after["outputs"] = {}
    p["after"] = json.dumps(after)
    assert not score(case, r)["proposal"]
    assert not score(case, r)["completion"]


def test_recovery_requires_observed_error_and_order():
    case, r = sample("retry")
    r["calls"].reverse()
    assert not score(case, r)["sequence"] and not score(case, r)["recovery"]
    r["calls"].reverse()
    r["calls"][0]["result"] = "ok"
    assert not score(case, r)["recovery"]
    case, r = sample("bad_version")
    r["calls"].append(call("get_spec", {"version": 1}, "builder"))
    assert not score(case, r)["recovery"]


def test_failed_read_cannot_ground_a_guess():
    case, record = sample("rows")
    record["calls"][0]["result"] = "Error: file not found"
    assert not score(case, record)["completion"]
    case, record = sample("bad_target")
    record["reply"] = "Target missing valid."
    assert not score(case, record)["recovery"]
