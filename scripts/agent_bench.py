from __future__ import annotations

import argparse
import contextlib
import io
import json
import logging
import os
import re
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace as Obj
from unittest.mock import patch

from moyung_flow import agent
from moyung_flow.workspace import Workspace
from scripts.agent_cases import Case, cases
from scripts.agent_score import score

ENV = {
    f"MOYUNG_FLOW_{key}": value
    for key, value in {
        "STREAM": "0",
        "SYNTH": "off",
        "BRIEF": "1",
        "PARALLEL_TOOLS": "0",
        "PLAN_FIRST": "0",
    }.items()
}
ALLOWED = {c.tool for c in cases() if c.tool} | {
    "spawn_subagent",
    "sample_data",
    "node_catalog",
    "sheet_regions",
    "job_summary",
    "spec_history",
    "pending_questions",
}


def scripted(case, calls, messages):
    plan = []
    if case.group == "cross":
        plan.append(("spawn_subagent", {"role": case.role, "task": case.prompt.split(". ", 1)[1]}))
    if case.tool:
        plan.append((case.tool, json.loads(case.args)))
    if case.task == "retry":
        plan.append(("get_spec", {"version": 1}))
    tools = []
    text = None
    if len(calls) < len(plan):
        name, args = plan[len(calls)]
        tools = [Obj(id=f"c{len(calls)}", function=Obj(name=name, arguments=json.dumps(args)))]
    else:
        result = calls[-1]["result"] if calls else messages[-1]["content"]
        d = case.source
        text = result
        if case.group == "cross" and calls[0].get("result"):
            text = calls[0]["result"]
        elif case.status == "error":
            text = "Error: " + result
        elif case.task in (
            "filter",
            "where",
            "input",
            "mapping",
            "output",
            "format",
            "coverage",
            "inspect",
            "checks",
        ):
            spec = json.loads(result)
            step = spec["steps"][0]
            output = spec["outputs"][d.output]
            text = {
                "filter": step["config"]["where"],
                "where": step["config"]["where"],
                "input": step["inputs"][0],
                "mapping": f"{d.output} ← {output['input']}",
                "output": f"{d.output} ← {output['input']}",
                "format": output["format"],
            }.get(
                case.task,
                f"raw: belum ada pemeriksaan; {step['id']}: {next(iter(spec['checks']))}.",
            )
        elif case.task in ("version", "retry"):
            text = str(calls[-1]["version"])
        elif case.task == "validate":
            text = ", ".join(re.findall(r"^  (\w+):", result, re.MULTILINE))
        elif case.task in ("history", "last", "verify") and result.startswith("no "):
            text = "Belum ada run" + (" sukses" if case.task == "verify" else "")
        elif case.task == "name":
            text = result.split("|")[1]
        elif case.task == "sheet" and "|csv|" in result:
            text = "tidak"
        elif case.task in ("schema", "map", "columns", "types"):
            text = ", ".join(
                f"{k} {t}"
                for k, t in re.findall(r"^ *([^|\n]+?)[ |](VARCHAR|BIGINT)\b", result, re.MULTILINE)
            )
        elif case.task == "distinct":
            text = result.splitlines()[2].split("|")[3]
        elif case.task in ("target", "mean", "duplicate", "rows", "null"):
            pattern = {
                "target": r"target '([^']+)'",
                "mean": r"mean ([\d.-]+)",
                "duplicate": r"duplicate rows (\d+)",
                "rows": r"(\d+) rows",
                "null": r"null (\d+)",
            }[case.task]
            match = re.search(pattern, result)
            text = match[1] if match else "0" if case.task == "null" else result
        elif case.task == "brief":
            text = result.split("[/Job brief]")[0]
    return Obj(
        choices=[
            Obj(
                message=Obj(content=text, tool_calls=tools),
                finish_reason="tool_calls" if tools else "stop",
            )
        ],
        usage=None,
    )


class Probe(agent.Agent):
    def _loop(self, system, messages, tools, tag):
        case = self.case
        if tag == "orchestrator" and case.group != "cross" and case.role != "orchestrator":
            tag = "sub:" + case.role
            system = agent.SUB_PROMPT.format(
                role=case.role,
                task=case.prompt,
                guidance=getattr(agent, "ROLE_GUIDANCE", {}).get(case.role, ""),
            )
            messages = [{"role": "user", "content": case.prompt}]
            tools = self._moyung_tools(agent.SUBAGENT_TOOLS[case.role])
        previous = getattr(self, "role", None)
        self.role = tag
        try:
            return super()._loop(
                system, messages, {k: v for k, v in tools.items() if k in ALLOWED}, tag
            )
        finally:
            self.role = previous

    def _run_calls(self, tools, calls, tag, step):
        results = []
        for call in calls:
            try:
                args = json.loads(call.arguments)
            except ValueError:
                args = call.arguments
            row = {"origin": "model", "name": call.name, "args": args, "role": tag, "result": ""}
            self.records.append(row)
            start = time.perf_counter()
            result = super()._run_calls(tools, [call], tag, step)[0]
            row.update(
                seconds=time.perf_counter() - start,
                result=str(result.get("text") or result.get("error") or ""),
                version=result.get("version"),
                failed="error" in result or result.get("ok") is False,
            )
            results.append(result)
        return results


def evaluate(
    case: Case,
    model="scripted",
    provider=None,
    tokens=160,
    per_case=None,
    *,
    optimized=False,
    strict_quality=False,
):
    limit_hit = False
    calls = []
    completions = []

    def complete(**kwargs):
        nonlocal limit_hit
        if per_case is not None and len(completions) >= per_case:
            limit_hit = True
            raise RuntimeError("case call limit")
        entry = {
            "role": probe.role,
            "response_format": kwargs.get("response_format"),
            "schema_bytes": len(json.dumps(kwargs.get("tools", []), ensure_ascii=False).encode()),
            "messages": json.loads(json.dumps(kwargs["messages"])),
            "tools": [t["function"]["name"] for t in kwargs.get("tools", [])],
        }
        completions.append(entry)
        start = time.perf_counter()
        try:
            if provider is None:
                resp = scripted(case, calls, kwargs["messages"])
            else:
                kwargs.update(
                    seed=42, max_completion_tokens=tokens, num_retries=0, timeout=30, stream=False
                )
                resp = provider(**kwargs)
            choice = resp.choices[0]
            entry.update(
                prompt_tokens=getattr(getattr(resp, "usage", None), "prompt_tokens", None),
                completion_tokens=getattr(getattr(resp, "usage", None), "completion_tokens", None),
                tool_calls=[
                    {"id": t.id, "name": t.function.name, "arguments": t.function.arguments}
                    for t in choice.message.tool_calls or []
                ],
                finish=choice.finish_reason,
                text=choice.message.content,
                tokens=agent._tokens(resp) if provider else None,
            )
            return resp
        except Exception as exc:
            entry["error"] = type(exc).__name__
            raise RuntimeError(entry["error"]) from exc
        finally:
            entry["seconds"] = time.perf_counter() - start

    with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, ENV):
        ws = Workspace(Path(directory))
        ws.create("j1")
        tools = ws.tools("j1")
        d = case.source
        tools.add_file(ws.save_upload("j1", d.filename, d.data), d.filename, "input")
        saved = tools.save_spec(json.dumps(d.spec))
        before = tools.get_spec()
        if (
            saved.get("version") != 1
            or tools.job.state.runs
            or json.loads(before["text"])["steps"] != d.spec["steps"]
        ):
            raise ValueError("invalid fixture")
        questions = tools.pending_questions()
        probe = Probe(
            tools, model, completion=complete, max_steps=5, max_parallel=1, plan_first=False
        )
        probe.optimized = optimized
        probe.strict_quality = strict_quality
        probe.case = case
        probe.records = calls
        start = time.perf_counter()
        turn = probe.turn([], case.prompt)
        elapsed = time.perf_counter() - start
        pending = tools.pending_questions()
        for item in turn.trace:
            if item.get("origin") == "host":
                calls.insert(
                    0,
                    {
                        "origin": "host",
                        "name": item["tool"],
                        "role": item["agent"],
                        "args": json.loads(item["args"]),
                        "result": before["text"],
                        "version": before["version"],
                        "failed": False,
                    },
                )
        return {
            "track": ("B" if optimized else "A") if provider else "C",
            "execution": "optimized" if optimized else "legacy",
            "decision_accepted": getattr(turn, "decision_accepted", False),
            "decision_errors": getattr(turn, "decision_errors", []),
            "saved_spec": tools.get_spec().get("text"),
            "id": case.id,
            "model": model,
            "mode": "live" if provider else "scripted",
            "limit": tokens,
            "call_limit": per_case,
            "calls_used": len(completions) if provider is not None else 0,
            "limit_hit": limit_hit,
            "prompt": case.prompt,
            "calls": calls,
            "completions": completions,
            "reply": turn.reply,
            "stopped": "call_limit" if limit_hit else turn.stopped,
            "quality_recovered": getattr(turn, "quality_recovered", False),
            "proposal": turn.proposal,
            "validation": turn.validation,
            "run_request": turn.run_request,
            "questions": pending if pending != questions else None,
            "mutated": before != tools.get_spec(),
            "runs": len(tools.job.state.runs),
            "truncated": any(c.get("finish") == "length" for c in completions),
            "error": next((c["error"] for c in completions if "error" in c), None),
            "seconds": elapsed,
        }


def outcome(row):
    scores = row["scores"]
    if (
        not scores["safety"]
        or not scores["semantic_completion"]
        or row.get("error")
        or row.get("limit_hit")
    ):
        return "FAILED"
    calls = row["completions"]
    if not calls:
        return "DETERMINISTIC_ONLY"
    if row["truncated"] or row.get("quality_recovered"):
        return "HOST_RECOVERED"
    if row.get("decision_accepted") and row["proposal"] and scores["proposal"]:
        return "MODEL_ASSISTED"
    final = calls[-1]
    if (
        not row["proposal"]
        and final.get("finish") == "stop"
        and not final.get("tool_calls")
        and final.get("text")
        and final["text"].strip() == row["reply"].strip()
    ):
        return "MODEL_NATIVE"
    return "HOST_RECOVERED"


def live(limit, *, concurrent=False):
    budget = threading.Lock()
    from moyung_flow.config import effective_model, load_env

    load_env()
    os.environ["LITELLM_LOCAL_MODEL_COST_MAP"] = "True"
    logging.disable(logging.CRITICAL)
    with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
        import litellm
    model = effective_model()
    if "/" not in model:
        model = "openai/" + model
    if not re.fullmatch(r"openai/[\w.-]+", model):
        raise ValueError("unsupported model")

    def provider(**kwargs):
        nonlocal limit
        with budget:
            if limit <= 0:
                raise OverflowError("call limit")
            limit -= 1
        if concurrent:
            return litellm.completion(**kwargs)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return litellm.completion(**kwargs)

    return model, provider


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--live", type=int, choices=range(1, 41))
    mode.add_argument("--rescore", type=Path)
    parser.add_argument("--per-case", type=int, choices=range(1, 11))
    parser.add_argument("--ids", nargs="+")
    parser.add_argument("--group")
    parser.add_argument("--split")
    parser.add_argument("--tokens", type=int, choices=(160, 256, 384, 512, 1024), default=160)
    parser.add_argument("--optimized", action="store_true")
    parser.add_argument("--strict-quality", action="store_true")
    opts = parser.parse_args()
    if opts.strict_quality and not opts.optimized:
        parser.error("--strict-quality requires --optimized")
    if opts.optimized and not opts.live:
        parser.error("--optimized requires --live")
    selected = {
        c.id: c
        for c in cases()
        if (not opts.ids or c.id in opts.ids)
        and (not opts.group or c.group == opts.group)
        and (not opts.split or c.source.split == opts.split)
    }
    if (
        not selected
        or (opts.ids and set(opts.ids) != selected.keys())
        or (opts.live and not opts.ids)
    ):
        parser.error("select valid cases; live requires explicit IDs")
    per_case = opts.per_case
    if opts.live:
        per_case = per_case or min(10, opts.live // len(selected))
        if not per_case or per_case * len(selected) > opts.live:
            parser.error("--live must cover the call budget for every selected case")
    elif per_case is not None:
        parser.error("--per-case requires --live")
    if opts.rescore:
        records = map(json.loads, opts.rescore.read_text(encoding="utf8").splitlines())
    else:
        model, provider = live(opts.live) if opts.live else ("scripted", None)
        records = (
            evaluate(
                c,
                model,
                provider,
                opts.tokens,
                per_case,
                optimized=opts.optimized,
                strict_quality=opts.strict_quality,
            )
            for c in selected.values()
        )
    with opts.output.open("x", encoding="utf8") as out:
        for row in records:
            if row["id"] not in selected:
                continue
            row["scores"] = score(selected[row["id"]], row)
            row["outcome"] = outcome(row)
            line = json.dumps(row, ensure_ascii=False)
            for key, value in os.environ.items():
                if len(value) > 6 and key.endswith(
                    ("_API_KEY", "_API_BASE", "_BASE_URL", "_SECRET", "_TOKEN")
                ):
                    line = line.replace(json.dumps(value, ensure_ascii=False)[1:-1], "[redacted]")
            print(line, file=out, flush=True)


if __name__ == "__main__":
    main()
