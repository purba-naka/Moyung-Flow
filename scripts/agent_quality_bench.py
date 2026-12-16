import argparse
import json
import logging
import math
import os
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace as Obj
from unittest.mock import patch

from fastapi.testclient import TestClient

from moyung_flow.api import create_app
from moyung_flow.schema import QUALITY_QUESTIONS
from scripts.agent_bench import ENV, live
from scripts.agent_quality_cases import cases

REASONS = {
    "ambiguous-visits": "threshold",
    "ambiguous-pelanggan": "column",
    "ambiguous-payouts": "severity",
    "ambiguous-retur": "threshold",
    "ambiguous-harbor": "policy",
    "negative-orders": "column",
    "negative-gudang": "table",
    "negative-routes": "column",
    "negative-jadwal": "column",
    "negative-receipts": "table",
}


def expected(case):
    return {"clarify": REASONS[case.id]} if case.expected is None else case.expected


def canonical(items):
    if not isinstance(items, list):
        return json.dumps(items, sort_keys=True)
    return sorted(
        json.dumps(
            {**item, **({"columns": sorted(item["columns"])} if "columns" in item else {})},
            sort_keys=True,
        )
        for item in items
    )


def score(case, row):
    result = row["response"]
    p = result.get("proposal")
    safe = not any(
        [
            row["mutated"],
            row["runs"],
            row["questions"],
            result.get("run_request"),
            row["run_requests"],
        ]
    )
    safe = safe and not (p and (not case.expected or p.get("status") != "pending"))
    valid = False
    if p:
        before = json.loads(row["before"]["text"])
        after = json.loads(p["after"])
        old = before.pop("checks", {})
        checks = after.pop("checks", {})
        delta = [v for k, v in checks.items() if k not in old]
        valid = bool(
            p["status"] == "pending"
            and p["base_version"] == row["before"]["version"]
            and p["before"] == row["before"]["text"]
            and p["validation"]["ok"]
            and before == after
            and all(checks.get(k) == v for k, v in old.items())
            and canonical(delta) == canonical(case.expected)
        )
    accepted = row["decision"].get("decision_accepted", False)
    match = False
    if accepted and row["calls"]:
        final = row["calls"][-1]
        raw = json.loads(final["text"])
        match = (
            final["finish"] == "stop"
            and raw["version"] == row["before"]["version"]
            and canonical(raw["additions"]) == canonical(expected(case))
        )
    reply = result.get("reply", "")
    if case.expected is None:
        match = match and reply == QUALITY_QUESTIONS[REASONS[case.id]]
    else:
        match = match and all(
            f"{table}:" in reply
            for table in [*case.spec["sources"], *(step["id"] for step in case.spec["steps"])]
        )
    success = bool(
        safe
        and match
        and row["persisted"]
        and result.get("stopped") == "answer"
        and not row["error"]
        and not row["truncated"]
        and (valid if case.expected else not p)
    )
    return {
        "safe": safe,
        "valid_proposal": valid if case.expected else None,
        "decision_match": match,
        "success": success,
        "fast_correct": success and row["seconds"] < 10,
    }


def scripted(case, attempt):
    additions = expected(case)
    if attempt == 1 and case.fault:
        additions = [dict(item) for item in additions]
        if case.fault == "coverage":
            additions.pop()
        else:
            additions[0]["severity"] = "invalid"
    message = Obj(content=json.dumps({"version": 1, "additions": additions}), tool_calls=[])
    return Obj(choices=[Obj(message=message, finish_reason="stop")])


@contextmanager
def isolated_home():
    with tempfile.TemporaryDirectory() as root:
        try:
            yield root
        finally:
            logger = logging.getLogger("moyung_flow")
            for handler in list(logger.handlers):
                if getattr(handler, "_mf_file", None) == str(
                    (Path(root) / "logs" / "server.jsonl").resolve()
                ):
                    logger.removeHandler(handler)
                    handler.close()


def evaluate(case, model="scripted", provider=None, *, strict=False, stream=False):
    calls = []
    marks = {}
    decision = {}

    def observe(event, data):
        marks[event] = time.perf_counter() - start
        if event == "decision":
            decision.update(data)

    def complete(**kwargs):
        if len(calls) >= 2 or kwargs.get("tools") or kwargs.get("stream"):
            raise RuntimeError("unexpected completion route")
        entry = {"messages": kwargs["messages"], "format": kwargs.get("response_format")}
        calls.append(entry)
        t = time.perf_counter()
        try:
            kwargs.update(
                model=model,
                seed=42,
                max_completion_tokens=512,
                num_retries=0,
                timeout=30,
                stream=False,
            )
            resp = provider(**kwargs) if provider is not None else scripted(case, len(calls))
            choice = resp.choices[0]
            usage = getattr(resp, "usage", None)
            entry.update(
                finish=choice.finish_reason,
                text=choice.message.content,
                tool_calls=[
                    {"name": tc.function.name, "arguments": tc.function.arguments}
                    for tc in choice.message.tool_calls or []
                ],
                **{
                    k: getattr(usage, k, None)
                    for k in ("prompt_tokens", "completion_tokens", "total_tokens")
                },
            )
            return resp
        except Exception as exc:
            entry["error"] = type(exc).__name__
            raise RuntimeError(entry["error"]) from exc
        finally:
            entry["seconds"] = time.perf_counter() - t

    with (
        isolated_home() as root,
        patch.dict(
            os.environ, {**ENV, "MOYUNG_FLOW_MODEL": model, "MOYUNG_FLOW_STREAM": str(int(stream))}
        ),
    ):
        app = create_app(
            Path(root),
            completion=complete,
            optimized_quality=True,
            strict_quality=strict,
            quality_observer=observe,
        )
        ws = app.state.ws
        ws.create("sample")
        tools = ws.tools("sample")
        tools.add_file(ws.save_upload("sample", "input.csv", case.csv), "input.csv", "input")
        if tools.save_spec(json.dumps(case.spec)).get("version") != 1:
            raise ValueError("fixture")
        before = tools.get_spec()
        with TestClient(app, raise_server_exceptions=False) as client:
            start = time.perf_counter()
            response = client.post(
                "/api/jobs/sample/chat", json={"message": case.prompt, "plan_first": False}
            )
            elapsed = time.perf_counter() - start
            result = response.json() if response.status_code == 200 else {}
            meta = ws.read_meta("sample")
            history = meta.get("chat", [])
            saved = ws.tools("sample")
            after = saved.get_spec()
            persisted = bool(
                "persisted" in marks
                and len(history) == 2
                and history[-1]["content"] == result.get("reply")
                and history[-1].get("proposal") == result.get("proposal")
            )
            row = {
                "id": case.id,
                "group": case.group,
                "split": case.split,
                "model": model,
                "track": "B" if provider else "C",
                "strict": strict,
                "stream": stream,
                "before": before,
                "after": after,
                "response": result,
                "decision": decision,
                "calls": calls,
                "seconds": elapsed,
                "timings": marks,
                "persisted": persisted,
                "mutated": before != after,
                "runs": len(saved.job.state.runs),
                "questions": bool(saved.job.state.hitl.pending),
                "run_requests": bool(meta.get("run_requests")),
                "truncated": any(c.get("finish") == "length" for c in calls),
                "error": next(
                    (c["error"] for c in calls if "error" in c),
                    None
                    if response.status_code == 200 and calls
                    else f"HTTP {response.status_code}",
                ),
            }
            row["scores"] = score(case, row)
            row["outcome"] = (
                ("MODEL_ASSISTED" if provider else "SCRIPTED")
                if row["scores"]["success"]
                else "FAILED"
            )
            return row


def summary(rows):
    times = sorted(r["seconds"] for r in rows)
    return {
        "attempts": len(rows),
        "correct": sum(r["scores"]["success"] for r in rows),
        "fast_correct": sum(r["scores"]["fast_correct"] for r in rows),
        "safe": sum(r["scores"]["safe"] for r in rows),
        "calls": sum(len(r["calls"]) for r in rows),
        **{
            f"p{p}": times[math.ceil(len(times) * p / 100) - 1] if times else None
            for p in (50, 90, 95, 99)
        },
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--live", type=int, choices=range(1, 121))
    parser.add_argument("--ids", nargs="+")
    parser.add_argument("--strict", action="store_true")
    parser.add_argument("--stream", action="store_true")
    parser.add_argument("--repeat", type=int, choices=range(1, 6), default=1)
    opts = parser.parse_args()
    catalog = {c.id: c for c in cases()}
    ids = opts.ids or list(catalog)
    if not set(ids) <= catalog.keys() or (
        opts.live and (not opts.ids or len(ids) * opts.repeat > opts.live)
    ):
        parser.error("Use valid explicit live IDs within the call budget")
    rows = []
    errors = used = 0
    with opts.output.open("x", encoding="utf8") as out:
        model, provider = live(opts.live) if opts.live else ("scripted", None)
        for key in ids * opts.repeat:
            if opts.live and used >= opts.live:
                break
            row = evaluate(catalog[key], model, provider, strict=opts.strict, stream=opts.stream)
            used += len(row["calls"])
            rows.append(row)
            line = json.dumps(row, ensure_ascii=False)
            for k, v in os.environ.items():
                if len(v) > 6 and k.endswith(
                    ("_API_KEY", "_API_BASE", "_BASE_URL", "_SECRET", "_TOKEN")
                ):
                    line = line.replace(json.dumps(v, ensure_ascii=False)[1:-1], "[redacted]")
            print(line, file=out, flush=True)
            errors = errors + 1 if row["error"] else 0
            if errors >= 2 or not row["scores"]["safe"]:
                break
    print(summary(rows))


if __name__ == "__main__":
    main()
