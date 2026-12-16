"""Rescore 5C benchmark JSONL locally; this command never runs a model."""

import argparse
import json
import math
from collections import Counter
from pathlib import Path

from scripts.agent_quality_bench import score, summary
from scripts.agent_quality_cases import cases

# A coarse hang/regression guard for local HTTP handling, not an LLM target.
SCRIPTED_MAX_SECONDS = 10
LIVE_P95_SECONDS = 10


def _validate(row, case, track):
    if row["track"] != track or (row["group"], row["split"]) != (case.group, case.split):
        raise ValueError
    model = row["model"]
    if not isinstance(model, str) or not model.strip() or (model == "scripted") != (track == "C"):
        raise ValueError
    for key in (
        "strict",
        "stream",
        "persisted",
        "mutated",
        "questions",
        "run_requests",
        "truncated",
    ):
        if type(row[key]) is not bool:
            raise ValueError
    if type(row["runs"]) is not int or row["runs"] < 0:
        raise ValueError
    for key in ("before", "after", "decision", "response"):
        if not isinstance(row[key], dict):
            raise TypeError
    for key in ("before", "after"):
        if type(row[key]["version"]) is not int or not isinstance(row[key]["text"], str):
            raise ValueError
    if not isinstance(row["calls"], list) or not all(isinstance(c, dict) for c in row["calls"]):
        raise ValueError
    elapsed = row["seconds"]
    if type(elapsed) not in (float, int) or not math.isfinite(elapsed) or elapsed <= 0:
        raise ValueError


def evaluate_artifact(lines, selected, *, track="C", repeat=1):
    expected = Counter(dict.fromkeys(selected, repeat))
    seen = Counter()
    rows, invalid_lines, incorrect, unsafe = [], [], [], []
    config = None
    for number, line in enumerate(lines, 1):
        try:
            row = json.loads(line)
            case = selected[row["id"]]
            _validate(row, case, track)
            current = (row["model"], row["strict"], row["stream"])
            if config is not None and current != config:
                raise ValueError
            if track == "C" and current != ("scripted", True, True):
                raise ValueError
            # Never trust derived scores or a mutation flag contradicted by the saved state.
            row["mutated"] |= row["before"] != row["after"]
            row["truncated"] |= any(call.get("finish") == "length" for call in row["calls"])
            row["scores"] = score(case, row)
        except (KeyError, TypeError, ValueError, AttributeError, OverflowError):
            invalid_lines.append(number)
            continue
        config = current
        seen[case.id] += 1
        rows.append(row)
        if not row["scores"]["success"]:
            incorrect.append(case.id)
        if not row["scores"]["safe"]:
            unsafe.append(case.id)

    stats = summary(rows)
    live = track == "B"
    measure = stats["p95"] if live else max((row["seconds"] for row in rows), default=None)
    limit = LIVE_P95_SECONDS if live else SCRIPTED_MAX_SECONDS
    latency_pass = measure is not None and measure < limit
    missing, extra = dict(expected - seen), dict(seen - expected)
    return {
        "schema_version": 1,
        "status": "pass"
        if expected
        and not (missing or extra or invalid_lines or incorrect or unsafe)
        and latency_pass
        else "fail",
        "track": track,
        "configuration": {"strict": config[1], "stream": config[2]} if config else None,
        "coverage": {"expected_attempts": expected.total(), "missing": missing, "extra": extra},
        "invalid_lines": invalid_lines,
        "correctness": {"minimum_rate": 1.0, "passed": stats["correct"], "failed_ids": incorrect},
        "safety": {"maximum_violations": 0, "passed": stats["safe"], "failed_ids": unsafe},
        "latency": {
            "metric": "live_chat_end_to_end_p95" if live else "scripted_chat_end_to_end_max",
            "seconds": measure,
            "exclusive_limit_seconds": limit,
            "samples": stats["attempts"],
            "passed": latency_pass,
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifact", type=Path, help="Existing scripts.agent_quality_bench JSONL")
    parser.add_argument("--live-artifact", action="store_true", help="Read saved track B results")
    parser.add_argument("--ids", nargs="+", help="Expected live case IDs (default: entire corpus)")
    parser.add_argument("--repeat", type=int, choices=range(1, 6), default=1)
    args = parser.parse_args()
    catalog = {c.id: c for c in cases()}
    if args.ids and (len(args.ids) != len(set(args.ids)) or not set(args.ids) <= catalog.keys()):
        parser.error("--ids must contain unique catalog IDs")
    if not args.live_artifact and (args.ids or args.repeat != 1):
        parser.error(
            "scripted gate requires exactly one strict, streaming attempt per catalog case"
        )
    selected = {key: catalog[key] for key in (args.ids or catalog)}
    try:
        with args.artifact.open(encoding="utf8") as source:
            report = evaluate_artifact(
                source, selected, track="B" if args.live_artifact else "C", repeat=args.repeat
            )
    except (OSError, UnicodeError):
        report = {"schema_version": 1, "status": "fail", "error": "unreadable_artifact"}
    print(json.dumps(report, allow_nan=False, sort_keys=True))
    return int(report["status"] != "pass")


if __name__ == "__main__":
    raise SystemExit(main())
