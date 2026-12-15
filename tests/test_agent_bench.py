from collections import Counter
from pathlib import Path

import pytest

with pytest.MonkeyPatch.context() as patch:
    patch.syspath_prepend(str(Path(__file__).resolve().parents[1]))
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
