import json
import sys
from collections import Counter
from pathlib import Path

import pytest

with pytest.MonkeyPatch.context() as patch:
    patch.syspath_prepend(str(Path(__file__).resolve().parents[1]))
    from scripts import agent_bench
    from scripts.agent_bench import evaluate
    from scripts.agent_cases import cases
    from scripts.agent_score import score


def test_distribution():
    rows = cases()
    assert len({c.id for c in rows}) == len(rows) == 170
    assert Counter(c.source.split for c in rows) == {"dev": 102, "holdout": 68}
    assert Counter(c.group for c in rows) == {
        "explorer": 20,
        "builder": 25,
        "quality": 20,
        "ml_prep": 20,
        "loader": 15,
        "orchestrator": 25,
        "cross": 25,
        "failure": 20,
    }


@pytest.mark.parametrize(
    "task", ["rows", "filter", "columns", "run", "clarify", "retry", "bad_target"]
)
def test_isolated_turn(task):
    case = next(c for c in cases() if c.task == task)
    result = evaluate(case)
    assert not result["mutated"] and not result["runs"] and not result["error"]
    assert score(case, result)["completion"], result["reply"]
    assert bool(result["questions"]) == (task == "clarify")
    assert all("run_pipeline" not in x["tools"] for x in result["completions"])


def test_provider_failure():
    def fail(**kwargs):
        assert kwargs["num_retries"] == 0 and kwargs["max_completion_tokens"] == 160
        raise ValueError("private detail")

    result = evaluate(cases()[0], "openai/test", fail)
    assert result["error"] == "ValueError" and "private detail" not in str(result)
    assert not score(cases()[0], result)["completion"]
    assert result["calls_used"] == 1 and not result["limit_hit"]


@pytest.mark.parametrize("total, cap, expected", [(3, None, 1), (40, None, 10), (6, 2, 2)])
def test_live_budgets(monkeypatch, tmp_path, total, cap, expected):
    selected = [c for c in cases() if c.task == "rows"][:2]
    output = tmp_path / "results"
    args = ["bench", str(output), "--live", str(total), "--ids", *(c.id for c in selected)]
    if cap:
        args.extend(["--per-case", str(cap)])
    attempts = []

    def provider(**kwargs):
        attempts.append(kwargs)
        return agent_bench.scripted(selected[0], [], kwargs["messages"])

    def fake_live(limit):
        assert limit == total
        return "openai/test", provider

    monkeypatch.setattr(agent_bench, "live", fake_live)
    monkeypatch.setattr(sys, "argv", args)
    agent_bench.main()
    rows = [json.loads(line) for line in output.read_text(encoding="utf8").splitlines()]
    assert len(rows) == 2
    for row in rows:
        assert row["call_limit"] == expected
        assert row["calls_used"] == len(row["completions"]) <= expected
        if expected < 5:
            assert row["calls_used"] == expected and row["limit_hit"]
            assert not row["error"] and not row["scores"]["completion"]
    assert sum(row["calls_used"] for row in rows) == len(attempts) <= total


@pytest.mark.parametrize(
    "args",
    ["--live 1", "--live 3 --per-case 2", "--live 40 --per-case 11", "--per-case 1"],
)
def test_invalid_budget(monkeypatch, tmp_path, args):
    monkeypatch.setattr(agent_bench, "live", lambda _: pytest.fail("unexpected live setup"))
    ids = [c.id for c in cases()[:2]]
    argv = ["bench", str(tmp_path / "results"), *args.split(), "--ids", *ids]
    monkeypatch.setattr(sys, "argv", argv)
    with pytest.raises(SystemExit) as exc:
        agent_bench.main()
    assert exc.value.code == 2
