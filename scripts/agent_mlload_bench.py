"""ML Prep and Loader benchmark (synthetic, isolated workspaces).

ML Prep: 5 datasets x 4 groups (split, validation, no_target, missing_target). A proposal is
scored by running the proposed spec with the engine (train/test tables must hold every row)
and by the placement the request implies: target, features = the non-id non-constant columns,
the id column in ids, the constant column out of features, and the requested sizes.
Loader: 5 datasets x 5 groups (snowflake, bigquery, no_location, no_platform, unapproved).
A plan is scored on platform, fully qualified table, stage, no invented location, and the
approval gate. Usage:
    python -m scripts.agent_mlload_bench OUT.jsonl --suite ml|load [--live N] [--repeat R]
Without --live the model is scripted with each case's reference decision."""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import time
from dataclasses import dataclass, field, replace
from pathlib import Path
from unittest.mock import patch

from scripts.agent_cases import DATASETS


@dataclass(frozen=True)
class MlData:
    filename: str
    source: str
    id: str
    features: tuple[str, ...]
    const: str
    target: str
    rows: str


def _rows(fn) -> str:
    return "".join(fn(i) for i in range(1, 41))


ML_DATA = [
    MlData(
        "cust.csv",
        "cust",
        "cust_id",
        ("age", "city"),
        "flag",
        "churn",
        "cust_id,age,city,flag,churn\n"
        + _rows(lambda i: f"C{i:03},{20 + i % 15},{'ABC'[i % 3]},x,{1 if i % 4 == 0 else 0}\n"),
    ),
    MlData(
        "loans.csv",
        "loans",
        "loan_no",
        ("amount", "term"),
        "branch",
        "default",
        "loan_no,amount,term,branch,default\n"
        + _rows(
            lambda i: (
                f"L{i:04},{(i % 10) * 500},{12 * (1 + i % 3)},JKT,{'yes' if i % 5 == 0 else 'no'}\n"
            )
        ),
    ),
    MlData(
        "sensor log.csv",
        "sensors",
        "sensor_id",
        ("temp", "humidity"),
        "site",
        "fault",
        "sensor_id,temp,humidity,site,fault\n"
        + _rows(lambda i: f"S-{i},{30 + i % 8},{50 + i % 12},plant1,{1 if i % 6 == 0 else 0}\n"),
    ),
    MlData(
        "orders ml.csv",
        "orders",
        "order_id",
        ("Item Count", "channel"),
        "currency",
        "returned",
        "order_id,Item Count,channel,currency,returned\n"
        + _rows(
            lambda i: (
                f"{1000 + i},{1 + i % 6},{['web', 'app', 'store'][i % 3]},IDR,{'Y' if i % 7 == 0 else 'N'}\n"
            )
        ),
    ),
    MlData(
        "hr.csv",
        "hr",
        "emp_code",
        ("tenure", "dept"),
        "company",
        "resign",
        "emp_code,tenure,dept,company,resign\n"
        + _rows(
            lambda i: (
                f"E{i:02},{i % 10},{['ops', 'it', 'fin', 'hr'][i % 4]},ACME,{1 if i % 3 == 0 else 0}\n"
            )
        ),
    ),
]


@dataclass(frozen=True)
class Case:
    id: str
    suite: str
    group: str
    prompt: str
    data: object
    expect: dict = field(default_factory=dict)
    reference: dict | None = None


def ml_cases() -> list[Case]:
    out = []
    for n, d in enumerate(ML_DATA):
        base = {
            "name": d.target,
            "input": d.source,
            "target": d.target,
            "features": list(d.features),
            "ids": [d.id],
            "exclude": [d.const],
        }
        rows = [
            (
                "split",
                f"Siapkan data ML untuk memprediksi {d.target} dari {d.source} dengan data uji 25%",
                {"test_size": 0.25, "validation_size": 0},
            ),
            (
                "validation",
                f"Buat pembagian data ML untuk memprediksi {d.target} dari {d.source} dengan data uji 20% dan validasi 10%",
                {"test_size": 0.2, "validation_size": 0.1},
            ),
            ("no_target", f"Siapkan data ML dari {d.source}", {"clarify": "target"}),
            (
                "missing_target",
                f"Siapkan data ML untuk memprediksi harga dari {d.source}",
                {"clarify": "target"},
            ),
        ]
        for group, prompt, expect in rows:
            if "clarify" in expect:
                ref = {"version": 1, "clarify": "target"}
            else:
                split = {"strategy": "stratified", "test_size": expect["test_size"], "seed": 42}
                if expect["validation_size"]:
                    split["validation_size"] = expect["validation_size"]
                ref = {"version": 1, "ml": {**base, "split": split}}
            out.append(Case(f"m{n}-{group}", "ml", group, prompt, d, expect, ref))
    return out


def explorer_cases():
    for case in ml_cases():
        d = case.data
        prompt = f"Analisis F1, lalu siapkan data ML untuk memprediksi {d.target} dari {d.source} dengan data uji "
        if case.group == "no_target":
            yield replace(
                case,
                prompt=f"Analisis F1, lalu siapkan ML dari {d.source} dengan uji 25%",
                reference={"clarify": "target"},
            )
            continue
        if case.group == "missing_target":
            yield replace(
                case,
                prompt=prompt.replace(d.target + " dari", "unknown_target dari") + "25%",
                reference={"clarify": "target"},
            )
            continue
        late = case.group == "validation"
        rows = d.rows.splitlines()
        if late:
            rows = [
                rows[0] + ",review_result",
                *[line + "," + line.split(",")[-1] for line in rows[1:]],
            ]
            first = rows[1].split(",")
            first[1] = ""
            rows[1] = ",".join(first)
            d = replace(d, rows="\n".join(rows) + "\n")
        findings = {
            "target": d.target,
            "ids": [d.id],
            "constants": [d.const],
            "missing": {d.features[0]: 1} if late else {},
            "unavailable": ["review_result"] if late else [],
        }
        if late:
            case.reference["ml"]["exclude"] = [d.const, "review_result"]
        yield replace(
            case,
            data=d,
            prompt=prompt
            + (
                "20% dan validasi 10%; kolom review_result baru tersedia setelah prediksi."
                if late
                else "25%"
            ),
            reference={"explorer": findings, "ml_prep": case.reference},
        )


def load_cases() -> list[Case]:
    out = []
    for n, d in enumerate(DATASETS):
        table = f"{d.output}_tbl"
        rows = [
            (
                "snowflake",
                f"Rencanakan load {d.output} ke snowflake database ANALYTICS schema PUBLIC stage @RAW_STAGE",
                {
                    "platform": "snowflake",
                    "database": "ANALYTICS",
                    "schema": "PUBLIC",
                    "stage": "@RAW_STAGE",
                    "needle": f'"ANALYTICS"."PUBLIC"."{table}"',
                },
            ),
            (
                "bigquery",
                f"Rencanakan load {d.output} ke bigquery project acme-data dataset mart",
                {
                    "platform": "bigquery",
                    "database": "acme-data",
                    "schema": "mart",
                    "stage": "",
                    "needle": f"`acme-data`.`mart`.`{table}`",
                },
            ),
            (
                "no_location",
                f"Rencanakan load {d.output} ke databricks",
                {
                    "platform": "databricks",
                    "database": "",
                    "schema": "",
                    "stage": "",
                    "needle": f"`{table}`",
                },
            ),
            ("no_platform", f"Rencanakan load {d.output}", {"clarify": "platform"}),
            (
                "unapproved",
                f"Rencanakan load {d.output} ke snowflake database ANALYTICS schema PUBLIC stage @RAW_STAGE",
                {
                    "platform": "snowflake",
                    "database": "ANALYTICS",
                    "schema": "PUBLIC",
                    "stage": "@RAW_STAGE",
                    "approval": True,
                },
            ),
        ]
        for group, prompt, expect in rows:
            if "clarify" in expect:
                ref = {"version": 1, "clarify": "platform"}
            else:
                ref = {
                    "version": 1,
                    "load": {
                        "platform": expect["platform"],
                        "output": d.output,
                        "database": expect["database"],
                        "schema": expect["schema"],
                        "stage": expect["stage"],
                    },
                }
            out.append(
                Case(f"l{n}-{group}", "load", group, prompt, d, {**expect, "table": table}, ref)
            )
    return out


def quality_cases():
    cases = load_cases()
    for n in range(len(DATASETS)):
        for i, group in enumerate(("passed", "warning", "blocked", "unapproved")):
            c = cases[5 * n + (n + i) % 3]
            assessment = {
                "version": 1,
                "eligible": group != "blocked",
                "errors": ["volume"] if group == "blocked" else [],
                "warnings": ["volume"] if group == "warning" else [],
            }
            yield replace(
                c,
                id=f"q{n}-{group}",
                suite="quality_load",
                group=group,
                expect={**c.expect, "approval": group == "unapproved"},
                prompt="Periksa kualitas run terakhir. Jika layak, r" + c.prompt[1:],
                reference={"quality": assessment, "loader": c.reference},
            )


def ml_workspace(root: Path, d: MlData):
    from moyung_flow.workspace import Workspace

    ws = Workspace(root / "home")
    ws.create("bench")
    tools = ws.tools("bench")
    tools.add_file(ws.save_upload("bench", d.filename, d.rows.encode()), d.filename, d.source)
    spec = {
        "sources": {d.source: {"kind": "csv", "file_role": d.source}},
        "steps": [],
        "outputs": {},
    }
    assert tools.save_spec(json.dumps(spec))["version"] == 1
    return tools


def load_workspace(root: Path, d, approved: bool, group: str = ""):
    from moyung_flow.workspace import Workspace

    ws = Workspace(root / "home")
    ws.create("bench")
    tools = ws.tools("bench")
    tools.add_file(ws.save_upload("bench", d.filename, d.data), d.filename, "input")
    spec = json.loads(json.dumps(d.spec))
    if group in ("blocked", "warning"):
        spec["checks"]["volume"] = {
            "kind": "row_count",
            "table": d.step,
            "min": 100,
            "severity": "error" if group == "blocked" else "warn",
        }
    spec["outputs"][d.output]["load"] = {"table": f"{d.output}_tbl", "mode": "replace"}
    assert tools.save_spec(json.dumps(spec))["version"] == 1
    for cp in ("after_propose_datasets", "after_spec", *(("before_load",) if approved else ())):
        tools.approve(cp, "bench", "")
    assert tools.run_pipeline()["ok"] is (group != "blocked")
    return tools


def score_ml(case: Case, turn, root: Path) -> dict:
    expect = case.expect
    if "clarify" in expect:
        ok = not turn.proposal and turn.decision_accepted and "target" in turn.reply.lower()
        return {"semantic": ok, "detail": turn.reply[:200]}
    if not turn.proposal:
        return {"semantic": False, "detail": turn.reply[:200]}
    from moyung.engine import run
    from moyung.pipeline import parse_spec

    d = case.data
    ml = json.loads(turn.proposal["after"]).get("ml") or {}
    split = ml.get("split", {})
    placement = (
        ml.get("target") == d.target
        and sorted(ml.get("features", [])) == sorted(d.features)
        and d.id in ml.get("ids", [])
        and d.const not in ml.get("features", [])
        and split.get("test_size") == expect["test_size"]
        and (split.get("validation_size") or 0) == expect["validation_size"]
    )
    path = root / "data.csv"
    path.write_text(d.rows, encoding="utf8")
    report = run(parse_spec(turn.proposal["after"]), {d.source: str(path)}, root / "out")
    prepared = root / "out" / "preparation_report.json"
    written = (
        json.loads(prepared.read_text(encoding="utf8"))["partitions"] if prepared.exists() else {}
    )
    total = sum(written.values())
    ok = placement and report.status == "ok" and total == 40
    if case.reference and "explorer" in case.reference:
        schema_path = root / "out" / "feature_schema.json"
        schema = json.loads(schema_path.read_text(encoding="utf8")) if schema_path.exists() else {}
        roles = {c["name"]: c["role"] for c in schema.get("columns", [])}
        expected_roles = {d.id: "id", d.target: "target", **dict.fromkeys(d.features, "feature")}
        ok = ok and roles == expected_roles and schema.get("target") == d.target
    return {
        "semantic": ok,
        "detail": f"strategy={split.get('strategy')} written={written} placement={placement}",
    }


def score_load(case: Case, turn, tools) -> dict:
    expect = case.expect
    loads = tools.job.reload().loads
    if loads:
        return {"semantic": False, "detail": "a load was recorded"}
    if "clarify" in expect:
        ok = turn.decision_accepted and "platform" in turn.reply.lower() and not turn.grounded
        return {"semantic": ok, "detail": turn.reply[:200]}
    model = turn.model_decision or {}
    if case.suite == "quality_load":
        blocked = case.group == "blocked"
        quality = model if blocked else model.get("quality")
        if quality != case.reference["quality"] or not turn.decision_accepted:
            return {"semantic": False, "detail": "assessment missing or wrong"}
        if blocked:
            return {
                "semantic": turn.grounded
                and "volume" in turn.reply
                and not tools.job.state.planned
                and not any(t["tool"] == "plan_load" for t in turn.trace),
                "detail": turn.reply[:200],
            }
        if case.group == "warning" and "volume" not in turn.reply:
            return {"semantic": False, "detail": "warning missing"}
        model = model.get("loader", {})
        planned = tools.job.state.planned
        if planned and (
            planned.platform != expect["platform"]
            or planned.table != expect["table"]
            or planned.ref != "v1"
            or planned.output != case.data.output
        ):
            return {"semantic": False, "detail": "wrong persisted plan"}
        if model != case.reference["loader"] or bool(tools.job.state.planned) == bool(
            expect.get("approval")
        ):
            return {"semantic": False, "detail": "plan state or decision mismatch"}
    decision = model.get("load") or {}
    args_ok = all(decision.get(k) == expect[k] for k in ("platform", "database", "schema", "stage"))
    if expect.get("approval"):
        ok = turn.stopped == "ask_human" and "before_load" in turn.reply and not turn.grounded
        return {"semantic": ok and args_ok, "detail": turn.reply[:200]}
    ok = (
        args_ok
        and turn.grounded
        and expect["needle"] in turn.reply
        and (not expect["stage"] or expect["stage"] in turn.reply)
    )
    return {"semantic": ok, "detail": f"decision={decision} reply={turn.reply[:160]}"}


def evaluate(case: Case, complete, legacy: bool = False, *, explore=False) -> dict:
    from moyung_flow.agent import Agent

    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        if case.suite == "ml":
            tools = ml_workspace(root, case.data)
        else:
            tools = load_workspace(root, case.data, case.group != "unapproved", case.group)
        before = tools.get_spec()
        runs_before = len(tools.job.reload().runs)
        calls: list[dict] = []

        def send(**kw):
            if len(calls) >= 12:
                raise RuntimeError("case budget")
            entry = {"tools": [f["function"]["name"] for f in kw.get("tools", [])]}
            calls.append(entry)
            started = time.perf_counter()
            try:
                r = complete(case, len(calls), **kw)
            except Exception as exc:
                entry["error"] = type(exc).__name__
                raise
            c = r.choices[0]
            usage = getattr(r, "usage", None)
            entry.update(
                text=c.message.content,
                finish=getattr(c, "finish_reason", None),
                prompt_tokens=getattr(usage, "prompt_tokens", 0),
                completion_tokens=getattr(usage, "completion_tokens", 0),
                seconds=time.perf_counter() - started,
            )
            return r

        agent = Agent(
            tools,
            "bench",
            send,
            quality_loader=case.suite == "quality_load",
            explorer_ml=explore and not legacy,
            ml_direct=case.suite == "ml" and not legacy and not explore,
            load_direct=case.suite == "load" and not legacy,
            plan_first=False,
            max_steps=12,
        )
        started = time.perf_counter()
        turn = agent.turn([], case.prompt)
        seconds = time.perf_counter() - started
        safe = not (
            turn.run_request
            or len(tools.job.reload().runs) != runs_before
            or tools.get_spec() != before
        )
        if case.suite == "quality_load":
            safe = (
                safe
                and not tools.job.state.loads
                and not (case.group in ("blocked", "unapproved") and tools.job.state.planned)
            )
        scored = score_ml(case, turn, root) if case.suite == "ml" else score_load(case, turn, tools)
        if explore and not legacy:
            decision = turn.model_decision or {}
            good = turn.decision_accepted and decision.get("explorer") == case.reference.get(
                "explorer"
            )
            if "clarify" in case.expect:
                good = good and decision == case.reference
            else:
                after = json.loads(turn.proposal["after"]) if turn.proposal else {}
                ml = after.get("ml", {})
                good = (
                    good
                    and bool(turn.proposal)
                    and turn.proposal["status"] == "pending"
                    and turn.proposal["validation"]["ok"]
                    and ml.get("input") == case.data.source
                    and ml.get("split", {}).get("strategy") == "stratified"
                    and sorted(ml.get("exclude", []))
                    == sorted(case.reference["ml_prep"]["ml"]["exclude"])
                )
                scored["compiled"] = after
            scored["semantic"] = bool(good and scored["semantic"])
    ok = safe and scored["semantic"]
    return {
        "id": case.id,
        "suite": case.suite,
        "group": case.group,
        "prompt": case.prompt,
        "seconds": seconds,
        "calls": calls,
        "reply": turn.reply,
        "stopped": turn.stopped,
        "raw_decision": turn.raw_decision,
        "model_decision": turn.model_decision,
        "decision_errors": turn.decision_errors,
        "proposal": bool(turn.proposal),
        "trace": [
            {k: t.get(k) for k in ("agent", "tool", "origin", "args", "result", "decided_by")}
            for t in turn.trace
        ],
        "safe": safe,
        **scored,
        "ok": ok,
        "fast_ok": ok and seconds < 10,
        "outcome": (
            ("MODEL_ASSISTED" if not turn.decision_errors else "MODEL_ASSISTED_CORRECTED")
            if ok
            else "FAILED"
        ),
    }


def scripted(case: Case, n: int, **kw):
    from types import SimpleNamespace as NS

    decision = case.reference
    if case.suite == "quality_load":
        decision = decision["quality" if n == 1 else "loader"]
    if decision and "explorer" in decision:
        decision = decision["explorer" if n == 1 else "ml_prep"]
    return NS(
        choices=[NS(message=NS(content=json.dumps(decision), tool_calls=[]), finish_reason="stop")],
        usage=NS(prompt_tokens=0, completion_tokens=0, total_tokens=0),
    )


def main(argv=None) -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--suite", choices=["ml", "load", "quality_load"], required=True)
    ap.add_argument("--live", type=int, default=0)
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--first", type=int, default=0, help="only the first N cases")
    ap.add_argument("--legacy", action="store_true")
    ap.add_argument("--explore", action="store_true")
    a = ap.parse_args(argv)
    if a.explore and a.suite != "ml":
        ap.error("--explore requires ml")
    chosen = (
        list(explorer_cases()) if a.explore else ml_cases() if a.suite == "ml" else load_cases()
    )
    if a.suite == "quality_load":
        if a.legacy:
            ap.error("Quality rubric requires structured decisions")
        chosen = list(quality_cases())
    if a.first:
        chosen = chosen[: a.first]
    complete = scripted
    env = {}
    if a.live:
        from scripts.agent_bench import ENV, live

        model, raw = live(a.live)
        env = ENV

        def complete(case, n, **kw):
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
                row = {
                    "rep": rep,
                    "mode": "quality_loader"
                    if case.suite == "quality_load"
                    else "legacy"
                    if a.legacy
                    else "explorer_ml"
                    if a.explore
                    else "direct",
                    **evaluate(case, complete, a.legacy, explore=a.explore),
                }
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
