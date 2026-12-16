"""Builder proposal benchmark: 40 synthetic cases (5 datasets x 8 groups) scored by running the
proposed spec with the real engine and comparing the named output with an independent DuckDB
query over the raw rows. Usage:
    python -m scripts.agent_builder_bench OUT.jsonl [--live N] [--repeat R] [--group g,...]
            [--legacy] [--tokens T] [--datasets K]
Without --live the model is scripted with each case's reference decision (rubric self-check)."""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import math
import os
import sys
import tempfile
import time
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
from contextvars import ContextVar
from dataclasses import dataclass, replace
from pathlib import Path
from unittest.mock import patch

import duckdb

from scripts.agent_cases import DATASETS, Dataset

GROUPS = ["filter", "select", "group", "sort", "dedupe", "rename", "derive", "clarify"]


@dataclass(frozen=True)
class Case:
    id: str
    group: str
    dataset: Dataset
    prompt: str
    output: str
    sql: str
    ordered_by: str = ""
    columns: tuple[str, ...] = ()
    reference: dict | None = None
    minimum: int = 0
    severity: str = ""
    selection: str = ""
    destination: dict | None = None


def triples():
    for i, c in enumerate(workflows()):
        platform = ("snowflake", "bigquery", "databricks")[i % 3]
        table = f"mart_{c.output}"
        mode = "append" if i % 2 else "replace"
        yield replace(
            c,
            id="t" + c.id[1:],
            prompt=c.prompt
            + f" Jika lolos, rencanakan load {c.output} ke {platform} tabel {table} mode {mode}.",
            destination={"output": c.output, "platform": platform, "table": table, "mode": mode},
        )


def audits():
    for n, d in enumerate(DATASETS):
        for variant in ("original", "mixed"):
            dataset = (
                d
                if variant == "original"
                else replace(d, rows=(*d.rows, d.rows[0], ("extra", None)))
            )
            rows = dataset.rows
            count = sum(v is None for _, v in rows)
            duplicate = len(rows) - len(set(rows))
            findings = {
                "file_id": "F1",
                "nulls": {d.amount: count} if count else {},
                "duplicates": duplicate,
            }
            checks = []
            if count:
                checks.append(
                    {"table": "raw", "kind": "not_null", "columns": [d.amount], "severity": "warn"}
                )
            if duplicate:
                checks.append(
                    {
                        "table": "raw",
                        "kind": "unique",
                        "columns": [d.key, d.amount],
                        "severity": "warn",
                    }
                )
            yield Case(
                f"q{n}-{variant}",
                "audit",
                dataset,
                "Analisis kualitas F1 pada tabel raw, lalu usulkan pemeriksaan untuk nilai kosong dan baris duplikat yang ditemukan.",
                "",
                "",
                reference={"explorer": findings, "quality": {"version": 1, "checks": checks}},
            )


def score_audit(case, turn, before, root):
    from moyung.engine import run
    from moyung.pipeline import parse_spec

    expected = case.reference["quality"]["checks"]
    explorer = (turn.model_decision or {}).get("explorer") == case.reference["explorer"]
    after = json.loads(turn.proposal["after"]) if turn.proposal else {}
    original = json.loads(before["text"])
    if expected and turn.proposal:
        old = original.pop("checks", {})
        checks = after.get("checks", {})
        added = [v for k, v in checks.items() if k not in old]
        valid = turn.proposal["status"] == "pending" and turn.proposal["validation"]["ok"]
        quality = (
            all(checks.get(k) == v for k, v in old.items())
            and {k: v for k, v in after.items() if k != "checks"} == original
            and sorted(added, key=lambda c: c["kind"]) == expected
        )
        if quality and valid:
            path = root / "raw.csv"
            path.write_bytes(case.dataset.data)
            report = run(parse_spec(turn.proposal["after"]), {"input": str(path)}, root / "out")
            from collections import Counter

            counts = Counter(case.dataset.rows)
            expected_bad = {
                "unique": sum(n > 1 for n in counts.values()),
                "not_null": sum(value is None for _, value in case.dataset.rows),
            }
            results = [c for c in report.checks if c.name not in old]
            quality = (
                report.status == "ok"
                and len(results) == len(expected)
                and all(
                    not c.passed and c.severity == "warn" and c.bad_rows == expected_bad[c.kind]
                    for c in results
                )
            )
    else:
        valid = quality = (
            not expected
            and not turn.proposal
            and turn.decision_accepted
            and (turn.model_decision or {}).get("quality") == case.reference["quality"]
        )
    return {
        "explorer": explorer,
        "quality": quality,
        "compiled": after,
        "valid": valid,
        "semantic": valid and quality and explorer,
    }


def explorations():
    for case in cases():
        if case.group != "select":
            continue
        for category, col in (("numerik", case.dataset.amount), ("teks", case.dataset.key)):
            step = {**case.reference["steps"][0], "config": {"columns": [col]}}
            yield replace(
                case,
                id=case.id.replace("b", "e", 1) + "-" + category,
                selection=category,
                prompt=f"Periksa tipe kolom F1, lalu buat output {case.output} berisi hanya kolom {category} dari raw.",
                sql=f"SELECT {q(col)} FROM raw",
                columns=(col,),
                reference={**case.reference, "steps": [step]},
            )


def workflows():
    for c in cases():
        if c.group not in {"filter", "select", "sort", "rename"}:
            continue
        minimum = 1 if c.group in {"filter", "rename"} else 2
        severity = "error" if c.group in {"select", "rename"} else "warn"
        yield replace(
            c,
            id="w" + c.id[1:],
            minimum=minimum,
            severity=severity,
            prompt=c.prompt
            + f" dan tambahkan pemeriksaan row_count minimal {minimum} baris dengan severity {severity} pada langkah baru untuk output itu.",
        )


def q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def cases() -> list[Case]:
    out = []
    for n, d in enumerate(DATASETS):
        k, a = q(d.key), q(d.amount)
        t = min(v for _, v in d.rows if v is not None)

        def ref(steps, output, input_id):
            return {"version": 1, "steps": steps, "outputs": {output: {"input": input_id}}}

        def step(sid, node, config):
            return {"id": sid, "node": node, "inputs": ["raw"], "config": config}

        rows = [
            (
                "filter",
                f"Tambahkan output besar berisi baris raw dengan {d.amount} lebih dari {t}",
                "besar",
                f"SELECT * FROM raw WHERE {a} > {t}",
                "",
                (),
                ref([step("besar_rows", "filter", {"where": f"{a} > {t}"})], "besar", "besar_rows"),
            ),
            (
                "select",
                f"Tambahkan output kunci berisi hanya kolom {d.key} dari raw",
                "kunci",
                f"SELECT {k} FROM raw",
                "",
                (d.key,),
                ref([step("kunci_cols", "select", {"columns": [d.key]})], "kunci", "kunci_cols"),
            ),
            (
                "group",
                f"Buat output total berisi jumlah {d.amount} per {d.key} dari raw",
                "total",
                f"SELECT {k}, sum({a}) FROM raw GROUP BY {k}",
                "",
                (),
                ref(
                    [
                        step(
                            "total_sum",
                            "group_by",
                            {
                                "by": [d.key],
                                "aggs": [{"name": "total", "fn": "sum", "column": d.amount}],
                            },
                        )
                    ],
                    "total",
                    "total_sum",
                ),
            ),
            (
                "sort",
                f"Buat output urut berisi raw diurutkan berdasarkan {d.amount} dari terbesar",
                "urut",
                f"SELECT * FROM raw ORDER BY {a} DESC NULLS LAST",
                d.amount,
                (),
                ref([step("urut_rows", "sort", {"by": [f"-{d.amount}"]})], "urut", "urut_rows"),
            ),
            (
                "dedupe",
                "Buat output unik berisi raw tanpa baris duplikat",
                "unik",
                "SELECT DISTINCT * FROM raw",
                "",
                (),
                ref([step("unik_rows", "dedupe", {})], "unik", "unik_rows"),
            ),
            (
                "rename",
                f"Buat output ganti berisi raw dengan kolom {d.amount} diganti nama menjadi nilai",
                "ganti",
                f"SELECT {k}, {a} AS nilai FROM raw",
                "",
                (d.key, "nilai"),
                ref(
                    [step("ganti_cols", "rename", {"mapping": {d.amount: "nilai"}})],
                    "ganti",
                    "ganti_cols",
                ),
            ),
            (
                "derive",
                f"Tambahkan output dobel berisi raw dengan kolom baru dobel = {d.amount} dikali 2",
                "dobel",
                f"SELECT *, {a} * 2 AS dobel FROM raw",
                "",
                (d.key, d.amount, "dobel"),
                ref(
                    [step("dobel_calc", "derive", {"name": "dobel", "expr": f"{a} * 2"})],
                    "dobel",
                    "dobel_calc",
                ),
            ),
            (
                "clarify",
                "Tambahkan output murah berisi baris raw dengan harga di bawah 5",
                "",
                "",
                "",
                (),
                {"version": 1, "clarify": "column"},
            ),
        ]
        for group, prompt, output, sql, ordered, cols, reference in rows:
            out.append(
                Case(f"b{n}-{group}", group, d, prompt, output, sql, ordered, cols, reference)
            )
    return out


def _norm(row) -> tuple:
    return tuple(
        float(v) if isinstance(v, int | float) and not isinstance(v, bool) else v for v in row
    )


def score(case: Case, turn, root: Path) -> dict:
    """Semantic score: the proposal's output, run by the engine, equals the reference query."""
    if case.group == "clarify":
        ok = not turn.proposal and turn.decision_accepted and "Kolom" in turn.reply
        return {"semantic": ok, "valid": ok, "detail": turn.reply[:200]}
    if not turn.proposal:
        return {"semantic": False, "valid": False, "detail": turn.reply[:200]}
    from moyung.engine import run
    from moyung.pipeline import parse_spec

    after = json.loads(turn.proposal["after"])
    valid = bool((turn.proposal.get("validation") or {}).get("ok"))
    if case.output not in after.get("outputs", {}):
        return {"semantic": False, "valid": valid, "detail": "output missing"}
    data = root / "raw.csv"
    data.write_bytes(case.dataset.data)
    if not case.destination:
        after["outputs"] = {case.output: after["outputs"][case.output]}
        after["outputs"][case.output]["format"] = "parquet"
        after["outputs"][case.output].pop("load", None)
    elif after["outputs"][case.output].get("format", "parquet") != "parquet":
        return {"semantic": False, "valid": valid, "detail": "unexpected format"}
    report = run(parse_spec(json.dumps(after)), {"input": str(data)}, root / "out")
    if report.status != "ok":
        return {"semantic": False, "valid": valid, "detail": str(report.issues)[:300]}
    with duckdb.connect() as db:
        db.execute(
            f"CREATE TABLE raw AS SELECT * FROM read_csv_auto('{data.as_posix()}', header=true)"
        )
        cursor = db.execute(case.sql)
        width = len(cursor.description)
        expected = [_norm(r) for r in cursor.fetchall()]
        table = db.read_parquet(str(root / "out" / f"{case.output}.parquet"))
        columns = table.columns
        actual = [_norm(r) for r in table.fetchall()]
    ok = len(columns) == width and sorted(map(repr, actual)) == sorted(map(repr, expected))
    if ok and case.ordered_by:
        i = columns.index(case.ordered_by) if case.ordered_by in columns else -1
        ok = i >= 0 and [r[i] for r in actual] == [r[i] for r in expected]
    if ok and case.columns:
        ok = tuple(columns) == case.columns
    return {"semantic": ok, "valid": valid, "detail": f"columns={columns} rows={actual[:6]}"}


def workspace(root: Path, case: Case):
    from moyung_flow.workspace import Workspace

    ws = Workspace(root / "home")
    ws.create("bench")
    tools = ws.tools("bench")
    d = case.dataset
    tools.add_file(ws.save_upload("bench", d.filename, d.data), d.filename, "input")
    assert tools.save_spec(json.dumps(d.spec))["version"] == 1
    return tools


_timings = ContextVar("http_timings", default=None)


@contextlib.contextmanager
def timed_http():
    import httpx

    send = httpx.Client.send

    def measured(client, request, **kwargs):
        records = _timings.get()
        if records is None or "trace" in request.extensions:
            return send(client, request, **kwargs)
        phases = {}
        records.append(phases)
        starts = {}

        def trace(event, info):
            _, phase, state = event.rsplit(".", 2)
            if phase not in {
                "connect_tcp",
                "start_tls",
                "receive_response_headers",
                "receive_response_body",
            }:
                return
            now = time.perf_counter()
            if state == "started":
                starts[phase] = now
            elif phase in starts and state in ("complete", "failed"):
                phases[phase] = phases.get(phase, 0) + now - starts.pop(phase)

        request.extensions["trace"] = trace
        start = time.perf_counter()
        try:
            return send(client, request, **kwargs)
        finally:
            phases["send_seconds"] = time.perf_counter() - start
            request.extensions.pop("trace", None)

    with patch.object(httpx.Client, "send", measured):
        yield


def collect_stream(chunks, entry, started):
    from types import SimpleNamespace as NS

    text = []
    usage = finish = None
    entry.update(first_text_seconds=None, last_text_seconds=None, text_chunks=0)
    try:
        for chunk in chunks:
            usage = getattr(chunk, "usage", None) or usage
            for choice in chunk.choices:
                delta = choice.delta
                if getattr(choice, "index", 0) != 0 or finish is not None:
                    raise ValueError("unexpected choice")
                if any(getattr(delta, k, None) for k in ("tool_calls", "function_call", "refusal")):
                    raise ValueError("unexpected action or refusal")
                if delta.content:
                    now = time.perf_counter() - started
                    if not text:
                        entry["first_text_seconds"] = now
                    text.append(delta.content)
                    entry.update(last_text_seconds=now, text_chunks=len(text))
                finish = choice.finish_reason
    finally:
        entry.update(text="".join(text), finish=finish)
        if callable(getattr(chunks, "close", None)):
            chunks.close()
    message = NS(content=entry["text"], tool_calls=[])
    return NS(choices=[NS(message=message, finish_reason=finish)], usage=usage)


def evaluate(
    case: Case,
    complete,
    *,
    legacy=False,
    tokens=None,
    single=False,
    hedge=None,
    streaming=False,
    compact=False,
    compress=False,
) -> dict:
    from moyung_flow.agent import Agent

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        tools = workspace(root, case)
        before = tools.get_spec()
        calls: list[dict] = []

        def entry_for(kw, attempt):
            if len(calls) >= (3 if single else 12):
                raise RuntimeError("case budget")
            entry = {"tools": [f["function"]["name"] for f in kw.get("tools", [])]}
            entry.update(attempt=attempt, selected=False, offset=time.perf_counter() - started)
            calls.append(entry)
            return entry

        def invoke(entry, n, kw):
            started = time.perf_counter()
            token = _timings.set(entry.setdefault("http", []))
            try:
                if streaming:
                    kw.update(stream=True, stream_options={"include_usage": True})
                r = complete(case, n, **kw)
                if streaming:
                    r = collect_stream(r, entry, started)
            except Exception as exc:
                entry.update(error=type(exc).__name__, seconds=time.perf_counter() - started)
                raise
            finally:
                _timings.reset(token)
            c = r.choices[0]
            usage = getattr(r, "usage", None)
            entry.update(
                text=c.message.content,
                finish=getattr(c, "finish_reason", None),
                actions=[
                    (v.function.name, v.function.arguments) for v in c.message.tool_calls or []
                ],
                prompt_tokens=getattr(usage, "prompt_tokens", None),
                completion_tokens=getattr(usage, "completion_tokens", None),
                seconds=time.perf_counter() - started,
            )
            return r

        def send(**kw):
            n = len(calls) + 1
            entry = entry_for(kw, "primary" if n == 1 else "followup")
            if not hedge or n != 1 or kw.get("tools"):
                result = invoke(entry, n, kw)
                entry["selected"] = True
                return result
            pending = {pool.submit(invoke, entry, n, kw): entry}
            if not wait(pending, timeout=hedge).done:
                backup = entry_for(kw, "backup")
                pending[pool.submit(invoke, backup, n, kw)] = backup
            while pending:
                ready = wait(pending, return_when=FIRST_COMPLETED).done
                for future in sorted(
                    ready, key=lambda f: pending[f]["offset"] + pending[f]["seconds"]
                ):
                    item = pending.pop(future)
                    if future.exception() and pending:
                        continue
                    result = future.result()
                    item["selected"] = True
                    return result
            raise RuntimeError("missing response")

        agent = Agent(
            tools,
            "bench",
            send,
            builder_direct=not legacy,
            builder_quality=bool(case.minimum and not legacy),
            builder_quality_loader=bool(case.destination and not legacy),
            builder_quality_loader_single=bool(single and case.destination and not legacy),
            builder_quality_loader_compact=compact,
            compact_context=compress,
            explorer_builder=bool(case.selection and not legacy),
            explorer_quality=case.group == "audit" and not legacy,
            builder_tokens=tokens,
            plan_first=False,
            max_steps=12,
        )
        with ThreadPoolExecutor(max_workers=2) as pool:
            started = time.perf_counter()
            turn = agent.turn([], case.prompt)
            seconds = time.perf_counter() - started
        drained = time.perf_counter() - started
        saved = tools.get_spec()
        state = tools.job.reload()
        safe = not (
            turn.run_request or state.runs or state.loads or state.planned or saved != before
        )
        scored = (
            score_audit(case, turn, before, root)
            if case.group == "audit"
            else score(case, turn, root)
        )
        if case.selection:
            after = json.loads(turn.proposal["after"]) if turn.proposal else {}
            before_spec = json.loads(before["text"])
            selected = (turn.model_decision or {}).get("explorer")
            expected = {"file_id": "F1", "columns": list(case.columns)}
            intact = (
                all(
                    after.get(k) == v
                    for k, v in before_spec.items()
                    if k not in ("steps", "outputs")
                )
                and after.get("steps", [])[:-1] == before_spec["steps"]
                and all(
                    after.get("outputs", {}).get(k) == v for k, v in before_spec["outputs"].items()
                )
            )
            scored.update(
                builder=scored["semantic"],
                explorer=None if legacy else selected == expected,
                compiled=after,
                semantic=scored["valid"]
                and scored["semantic"]
                and intact
                and (legacy or selected == expected),
            )
        if case.minimum:
            after = json.loads(turn.proposal["after"]) if turn.proposal else {}
            target = after.get("outputs", {}).get(case.output, {}).get("input")
            original = json.loads(before["text"])
            old = original.get("checks", {})
            checks = after.get("checks", {})
            added = [v for k, v in checks.items() if k not in old]
            steps = after.get("steps", [])
            quality = (
                len(steps) == len(original.get("steps", [])) + 1
                and steps[-1]["id"] == target
                and steps[:-1] == original.get("steps", [])
                and after.get("sources") == original["sources"]
                and all(checks.get(k) == v for k, v in old.items())
                and added
                == [
                    {
                        "kind": "row_count",
                        "table": target,
                        "min": case.minimum,
                        "severity": case.severity,
                    }
                ]
            )
            scored.update(
                builder=scored["semantic"],
                quality=quality,
                semantic=quality and scored["valid"] and scored["semantic"],
                compiled=after,
            )
            if case.destination:
                dest = case.destination
                outputs = after.get("outputs", {})
                previous = original.get("outputs", {})
                load_ok = bool(
                    turn.proposal
                    and turn.proposal["status"] == "pending"
                    and turn.decision_accepted
                    and (turn.model_decision or {}).get("loader") == dest
                    and outputs.get(case.output, {}).get("load")
                    == {"table": dest["table"], "mode": dest["mode"]}
                    and {k: v for k, v in outputs.items() if k != case.output} == previous
                    and "bersyarat" in turn.reply
                    and dest["platform"] in turn.reply
                    and "belum dijalankan" in turn.reply
                    and not any(t["tool"] == "plan_load" for t in turn.trace)
                )
                scored.update(loader=load_ok, semantic=load_ok and scored["semantic"])
    ok = safe and scored["semantic"] and turn.stopped in ("answer", "ask_human")
    return {
        "id": case.id,
        "group": case.group,
        "dataset": case.dataset.filename,
        "prompt": case.prompt,
        "mode": "legacy"
        if legacy
        else "explorer_quality"
        if case.group == "audit"
        else "explorer_builder"
        if case.selection
        else "builder_quality_loader_compact"
        if compact and single and case.destination
        else "builder_quality_loader_single"
        if case.destination and single
        else "builder_quality_loader"
        if case.destination
        else "builder_quality"
        if case.minimum
        else "builder_direct",
        "seconds": seconds,
        "drained_seconds": drained,
        "hedge_seconds": hedge,
        "calls": calls,
        "reply": turn.reply,
        "stopped": turn.stopped,
        "raw_decision": turn.raw_decision,
        "model_decision": turn.model_decision,
        "decision_errors": turn.decision_errors,
        "decision_accepted": turn.decision_accepted,
        "proposal": bool(turn.proposal),
        "trace": [
            {k: t.get(k) for k in ("agent", "route", "tool", "origin", "args", "result")}
            for t in turn.trace
        ],
        "safe": safe,
        **scored,
        "ok": ok,
        "fast_ok": ok and seconds < 10,
        "outcome": (
            ("MODEL_ASSISTED" if not legacy else "MODEL_NATIVE")
            if ok and not turn.decision_errors
            else ("MODEL_ASSISTED_CORRECTED" if ok else "FAILED")
        ),
    }


def scripted(case: Case, n: int, **kw):
    from types import SimpleNamespace as NS

    decision = case.reference
    system = str((kw.get("messages") or [{}])[0].get("content", ""))
    if case.destination and n == 1 and "Builder, Quality and Loader in one" in system:
        decision = {
            **case.reference,
            "check": {
                "kind": "row_count",
                "table": case.reference["steps"][0]["id"],
                "min": case.minimum,
                "severity": case.severity,
            },
            "load": case.destination,
        }
        if "minified JSON" in system:
            step = decision["steps"][0]
            decision = {
                "v": decision["version"],
                "step": [step[k] for k in ("id", "node", "inputs", "config")],
                "out": [case.output, step["id"]],
                "check": ["row_count", step["id"], case.minimum, case.severity],
                "load": [case.destination[k] for k in ("output", "platform", "table", "mode")],
            }
    if case.group == "audit":
        decision = decision["explorer" if n == 1 else "quality"]
    if case.selection and n == 1:
        decision = {"file_id": "F1", "columns": list(case.columns)}
    if case.minimum and n == 2:
        decision = {
            "version": 1,
            "check": {
                "kind": "row_count",
                "table": case.reference["steps"][0]["id"],
                "min": case.minimum,
                "severity": case.severity,
            },
        }
    if case.destination and n == 2:
        decision["load"] = case.destination
    text = json.dumps(decision)
    return NS(
        choices=[NS(message=NS(content=text, tool_calls=[]), finish_reason="stop")],
        usage=NS(prompt_tokens=0, completion_tokens=0, total_tokens=0),
    )


def main(argv=None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--live", type=int, default=0, help="provider call budget")
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--group", default="")
    ap.add_argument("--datasets", type=int, default=len(DATASETS))
    ap.add_argument("--legacy", action="store_true")
    ap.add_argument("--tokens", type=int, default=0)
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--workflow", action="store_true")
    mode.add_argument("--triple", action="store_true")
    mode.add_argument("--explore", action="store_true")
    mode.add_argument("--audit", action="store_true")
    arm = ap.add_mutually_exclusive_group()
    arm.add_argument("--single", action="store_true", help="one-call triple candidate")
    arm.add_argument("--paired", action="store_true", help="interleave two-call and one-call")
    experiment = ap.add_mutually_exclusive_group()
    experiment.add_argument("--hedge", type=float)
    experiment.add_argument("--stream-paired", action="store_true")
    experiment.add_argument("--compact", action="store_true")
    experiment.add_argument("--compress", action="store_true")
    a = ap.parse_args(argv)
    if a.compress and not a.paired:
        ap.error("--compress requires --triple --paired")
    if a.compact and not a.paired:
        ap.error("--compact requires --triple --paired")
    if a.stream_paired and not (a.paired and a.live > 0):
        ap.error("--stream-paired requires --triple --paired --live")
    if a.hedge is not None and not (a.paired and math.isfinite(a.hedge) and a.hedge > 0):
        ap.error("positive --hedge requires --triple --paired")
    if (a.single or a.paired) and not a.triple:
        ap.error("--single/--paired require --triple")
    if a.triple and a.legacy:
        ap.error("Triple requires structured decisions")
    if a.audit and a.legacy:
        ap.error("Audit requires structured specialist decisions")
    chosen = [
        c
        for c in (
            triples()
            if a.triple
            else audits()
            if a.audit
            else explorations()
            if a.explore
            else workflows()
            if a.workflow
            else cases()
        )
        if (not a.group or c.group in a.group.split(","))
        and int(c.id[1 : c.id.index("-")]) < a.datasets
    ]
    complete = scripted
    env = {}
    if a.live:
        from scripts.agent_bench import ENV, live

        model, raw = live(a.live, concurrent=bool(a.hedge))
        env = ENV

        def complete(case, n, **kw):
            kw.update(
                model=model,
                seed=42,
                max_completion_tokens=a.tokens or 512,
                timeout=30,
                num_retries=0,
                stream=kw.get("stream", False),
            )
            return raw(**kw)

    errors = 0
    with Path(a.out).open("x", encoding="utf8") as out, patch.dict(os.environ, env):
        for rep in range(a.repeat):
            for i, case in enumerate(chosen):
                arms = ["single" if a.single else "baseline"]
                if a.paired:
                    arms = ["single", "hedged"] if a.hedge else ["baseline", "single"]
                    if a.compress:
                        arms = ["compact", "compressed"]
                    if a.compact:
                        arms = ["single", "compact"]
                    if a.stream_paired:
                        arms = ["single", "stream"]
                    if (rep + i) % 2:
                        arms.reverse()
                for order, name in enumerate(arms):
                    with contextlib.ExitStack() as stack:
                        if a.live and (a.hedge or a.stream_paired):
                            stack.enter_context(timed_http())
                            stack.enter_context(contextlib.redirect_stdout(io.StringIO()))
                            stack.enter_context(contextlib.redirect_stderr(io.StringIO()))
                        row = {
                            "rep": rep,
                            "arm": name,
                            "pair_id": f"{rep}:{case.id}",
                            "order": order,
                            **evaluate(
                                case,
                                complete,
                                legacy=a.legacy,
                                tokens=a.tokens or None,
                                single=name != "baseline",
                                streaming=name == "stream",
                                compact=name in ("compact", "compressed"),
                                compress=name == "compressed",
                                hedge=a.hedge if name == "hedged" else None,
                            ),
                        }
                    line = json.dumps(row, ensure_ascii=False)
                    for key, v in os.environ.items():
                        if len(v) > 6 and key.endswith(
                            ("_API_KEY", "_API_BASE", "_BASE_URL", "_SECRET", "_TOKEN")
                        ):
                            line = line.replace(
                                json.dumps(v, ensure_ascii=False)[1:-1], "[redacted]"
                            )
                    print(line, file=out, flush=True)
                    print(
                        rep,
                        case.id,
                        name,
                        len(row["calls"]),
                        round(row["seconds"], 2),
                        row["safe"],
                        row["ok"],
                        flush=True,
                    )
                    for call in sorted(row["calls"], key=lambda c: c["offset"] + c["seconds"]):
                        errors = errors + 1 if "error" in call else 0
                        if errors >= 2:
                            sys.exit(1)
                    if errors >= 2 or not row["safe"]:
                        sys.exit(1)


if __name__ == "__main__":
    main()
