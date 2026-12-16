import json
import sys

import pytest

from scripts import agent_eval_gate as gate
from scripts.agent_quality_bench import evaluate
from scripts.agent_quality_cases import cases


@pytest.fixture(scope="module")
def attempt():
    case = cases()[0]
    return case, {**evaluate(case, strict=True, stream=True), "seconds": 0.1}


def report(attempt, *changes, track="C", repeat=1):
    case, row = attempt
    return gate.evaluate_artifact(
        [json.dumps({**row, **change}) for change in changes],
        {case.id: case},
        track=track,
        repeat=repeat,
    )


def test_scripted_gate(attempt):
    result = report(attempt, {})
    assert result["status"] == "pass"
    assert result["latency"]["metric"] == "scripted_chat_end_to_end_max"
    result = report(attempt, {"seconds": gate.SCRIPTED_MAX_SECONDS})
    assert result["status"] == "fail" and not result["latency"]["passed"]


def test_gate_recomputes_safety_and_correctness(attempt):
    case, row = attempt
    result = report(attempt, {"after": {**row["after"], "version": 2}})
    assert result["safety"]["failed_ids"] == result["correctness"]["failed_ids"] == [case.id]
    result = report(attempt, {"persisted": False})
    assert result["status"] == "fail" and result["correctness"]["failed_ids"] == [case.id]
    assert not result["safety"]["failed_ids"]


def test_gate_requires_exact_coverage(attempt):
    case, _ = attempt
    assert report(attempt)["coverage"]["missing"] == {case.id: 1}
    assert report(attempt, {}, {})["coverage"]["extra"] == {case.id: 1}
    assert report(attempt, {}, {}, repeat=2)["status"] == "pass"


@pytest.mark.parametrize(
    "change",
    [
        {"seconds": float("nan")},
        {"runs": False},
        {"id": "unknown"},
        {"track": "B"},
        {"strict": False},
    ],
)
def test_gate_rejects_invalid_rows(attempt, change):
    result = report(attempt, change)
    assert result["status"] == "fail" and result["invalid_lines"] == [1]


def test_live_artifact_cli(attempt, tmp_path, monkeypatch, capsys):
    case, row = attempt
    artifact = tmp_path / "live.jsonl"
    monkeypatch.setattr(
        sys, "argv", ["gate", str(artifact), "--live-artifact", "--ids", case.id, "--repeat", "2"]
    )
    live_row = {**row, "track": "B", "model": "fixture-live"}
    artifact.write_text(
        "\n".join(json.dumps({**live_row, "seconds": seconds}) for seconds in (1, 9)),
        encoding="utf8",
    )
    assert gate.main() == 0
    result = json.loads(capsys.readouterr().out)
    assert result["latency"]["metric"] == "live_chat_end_to_end_p95"
    assert result["latency"]["seconds"] == 9
    assert (
        report(attempt, {**live_row, "seconds": gate.LIVE_P95_SECONDS}, track="B")["status"]
        == "fail"
    )
    artifact.write_text("{", encoding="utf8")
    assert gate.main() == 1
    assert json.loads(capsys.readouterr().out)["invalid_lines"] == [1]
