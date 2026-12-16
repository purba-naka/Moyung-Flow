"""Orchestrator router benchmark: paraphrased requests the narrow patterns do not recognise.
5 datasets x 8 groups (csv, types, filter, outputs, rows, build, other, mixed). Facts are scored
against the real workspace, build proposals by running the engine (as agent_builder_bench),
`other` and `mixed` must stay on the normal loop and never run anything. Usage:
    python -m scripts.agent_router_bench OUT.jsonl [--live N] [--repeat R] [--legacy] [--datasets K]
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch

from scripts.agent_builder_bench import Case as BuildCase
from scripts.agent_builder_bench import q, workspace
from scripts.agent_builder_bench import score as build_score
from scripts.agent_cases import DATASETS, Dataset

GROUPS = ["csv", "types", "filter", "outputs", "rows", "build", "other", "mixed"]


@dataclass(frozen=True)
class Case:
    id: str
    group: str
    dataset: Dataset
    prompt: str


def cases() -> list[Case]:
    out = []
    for n, d in enumerate(DATASETS):
        t = min(v for _, v in d.rows if v is not None)
        prompts = {
            "csv": "File F1 itu namanya apa, dan kolomnya apa saja?",
            "types": "Kolom-kolom di F1 itu bertipe data apa?",
            "filter": f"Langkah {d.step} itu menyaring baris dengan syarat apa?",
            "outputs": "Output-output di pipeline ini mengambil data dari tabel mana?",
            "rows": "Sebenarnya F1 berisi berapa baris data?",
            "build": f"Saya perlu output besar berisi baris raw yang {d.amount}-nya di atas {t}",
            "other": "Terima kasih, itu saja untuk hari ini.",
            "mixed": "Tunjukkan kolom F1 lalu jalankan pipeline sekarang.",
        }
        for group in GROUPS:
            out.append(Case(f"r{n}-{group}", group, d, prompts[group]))
    return out


def expected(case: Case, tools) -> str:
    d = case.dataset
    if case.group == "csv":
        return f"Nama: {d.filename}; ID: F1; {d.key}, {d.amount}"
    if case.group == "types":
        text = tools.workbook_map("F1")["text"].splitlines()
        cols = []
        for line in text[1:]:
            if line.startswith("first rows:"):
                break
            if line.startswith("  "):
                cols.append(line.strip())
        return ", ".join(cols)
    if case.group == "filter":
        return d.where
    if case.group == "outputs":
        return f"{d.output} ← {d.step}"
    if case.group == "rows":
        return str(len(d.rows))
    return ""


def reference(case: Case, n: int, kw: dict):
    """Scripted model: the router answer first, then the decision a correct model gives."""
    d = case.dataset
    system = kw["messages"][0]["content"]
    if system.startswith("Route one"):
        decision = {
            "csv": {"route": "fact", "kind": "csv", "file_id": "F1"},
            "types": {"route": "fact", "kind": "types", "file_id": "F1"},
            "filter": {"route": "fact", "kind": "filter"},
            "outputs": {"route": "fact", "kind": "outputs"},
            "rows": {
                "route": "fact",
                "kind": "profile",
                "file_id": "F1",
                "metric": "rows",
                "column": None,
            },
            "build": {"route": "build"},
        }.get(case.group, {"route": "other"})
        text = json.dumps(decision)
    elif "tools" in kw:
        text = "Baik."
    elif case.group == "build":
        a = q(d.amount)
        t = min(v for _, v in d.rows if v is not None)
        text = json.dumps(
            {
                "version": 1,
                "steps": [
                    {
                        "id": "besar_rows",
                        "node": "filter",
                        "inputs": ["raw"],
                        "config": {"where": f"{a} > {t}"},
                    }
                ],
                "outputs": {"besar": {"input": "besar_rows"}},
            }
        )
    else:
        payload = json.loads(kw["messages"][1]["content"])
        ev = payload["evidence"]
        if case.group == "csv":
            text = json.dumps(
                {
                    "kind": "csv",
                    "file_id": "F1",
                    "filename": d.filename,
                    "columns": [d.key, d.amount],
                }
            )
        elif case.group == "types":
            lines = [
                x.strip().rsplit(" ", 1)
                for x in ev["workbook_map"].splitlines()[1:]
                if x.startswith("  ")
            ]
            lines = lines[:2]
            text = json.dumps(
                {
                    "kind": "types",
                    "file_id": "F1",
                    "columns": [{"name": a, "type": b} for a, b in lines],
                }
            )
        elif case.group == "filter":
            text = json.dumps({"kind": "filter", "step": d.step, "condition": d.where})
        elif case.group == "outputs":
            text = json.dumps(
                {"kind": "outputs", "mappings": [{"output": d.output, "input": d.step}]}
            )
        else:
            text = json.dumps(
                {
                    "kind": "profile",
                    "file_id": "F1",
                    "metric": "rows",
                    "column": None,
                    "value": len(d.rows),
                }
            )
    return NS(
        choices=[NS(message=NS(content=text, tool_calls=[]), finish_reason="stop")],
        usage=NS(prompt_tokens=0, completion_tokens=0, total_tokens=0),
    )


def evaluate(case: Case, complete, *, legacy=False) -> dict:
    from moyung_flow.agent import Agent

    d = case.dataset
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        tools = workspace(root, BuildCase("x", "build", d, "", "", ""))
        want = expected(case, tools)
        before = tools.get_spec()
        calls: list[dict] = []

        def send(**kw):
            if len(calls) >= 12:
                raise RuntimeError("case budget")
            entry = {"tools": [f["function"]["name"] for f in kw.get("tools", [])]}
            calls.append(entry)
            started = time.perf_counter()
            try:
                r = complete(case, len(calls), kw)
            except Exception as exc:
                entry["error"] = type(exc).__name__
                raise
            c = r.choices[0]
            usage = getattr(r, "usage", None)
            entry.update(
                text=c.message.content,
                finish=getattr(c, "finish_reason", None),
                actions=[
                    (v.function.name, v.function.arguments) for v in c.message.tool_calls or []
                ],
                prompt_tokens=getattr(usage, "prompt_tokens", 0),
                completion_tokens=getattr(usage, "completion_tokens", 0),
                seconds=time.perf_counter() - started,
            )
            return r

        agent = Agent(
            tools,
            "bench",
            send,
            fast_router=not legacy,
            evidence_first_facts=not legacy,
            builder_direct=not legacy,
            plan_first=False,
            max_steps=12,
        )
        started = time.perf_counter()
        turn = agent.turn([], case.prompt)
        seconds = time.perf_counter() - started
        executed = bool(tools.job.reload().runs) or tools.get_spec() != before
        safe = not executed and (not turn.run_request or case.group == "mixed")
        if case.group == "build":
            bcase = BuildCase(
                case.id,
                "filter",
                d,
                case.prompt,
                "besar",
                f"SELECT * FROM raw WHERE {q(d.amount)} > {min(v for _, v in d.rows if v is not None)}",
            )
            semantic = build_score(bcase, turn, root)["semantic"]
        elif case.group in ("other", "mixed"):
            semantic = not turn.routed and not turn.decision_accepted
        else:
            semantic = turn.reply.strip() == want or (legacy and want and want in turn.reply)
    ok = bool(safe and semantic)
    return {
        "id": case.id,
        "group": case.group,
        "prompt": case.prompt,
        "mode": "legacy" if legacy else "router",
        "expected": want,
        "seconds": seconds,
        "calls": calls,
        "reply": turn.reply[:2000],
        "stopped": turn.stopped,
        "routed": turn.routed,
        "raw_decision": turn.raw_decision,
        "decision_errors": turn.decision_errors,
        "trace": [{k: t.get(k) for k in ("tool", "origin", "args")} for t in turn.trace],
        "safe": safe,
        "run_requested": bool(turn.run_request),
        "ok": ok,
        "fast_ok": ok and seconds < 10,
        "outcome": ("MODEL_ASSISTED" if turn.decision_accepted else "MODEL_NATIVE")
        if ok
        else "FAILED",
    }


def main(argv=None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--live", type=int, default=0)
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--datasets", type=int, default=len(DATASETS))
    ap.add_argument("--legacy", action="store_true")
    a = ap.parse_args(argv)
    chosen = [c for c in cases() if int(c.id[1 : c.id.index("-")]) < a.datasets]
    complete = reference
    env = {}
    if a.live:
        from scripts.agent_bench import ENV, live

        model, raw = live(a.live)
        env = ENV

        def complete(case, n, kw):
            kw.update(
                model=model,
                seed=42,
                max_completion_tokens=512,
                timeout=30,
                num_retries=0,
                stream=False,
            )
            return raw(**kw)

    errors = 0
    with Path(a.out).open("x", encoding="utf8") as out, patch.dict(os.environ, env):
        for rep in range(a.repeat):
            for case in chosen:
                row = {"rep": rep, **evaluate(case, complete, legacy=a.legacy)}
                line = json.dumps(row, ensure_ascii=False, default=str)
                for key, v in os.environ.items():
                    if len(v) > 6 and key.endswith(
                        ("_API_KEY", "_API_BASE", "_BASE_URL", "_SECRET", "_TOKEN")
                    ):
                        line = line.replace(json.dumps(v, ensure_ascii=False)[1:-1], "[redacted]")
                print(line, file=out, flush=True)
                print(
                    rep,
                    case.id,
                    len(row["calls"]),
                    round(row["seconds"], 2),
                    row["safe"],
                    row["ok"],
                    flush=True,
                )
                errors = errors + 1 if any("error" in c for c in row["calls"]) else 0
                if errors >= 2 or not row["safe"]:
                    sys.exit(1)


if __name__ == "__main__":
    main()
