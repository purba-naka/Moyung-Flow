"""Read-only native function calling holdout. Offline is a harness check, not model accuracy."""

import argparse
import csv
import io
import json
import random
import re
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace

SYSTEM = """Answer from workspace CSV evidence only. Resolve ambiguous scope by asking for clarification before any tool call. Otherwise discover files before sampling and read only the necessary sources. Operational reports use operational files; audit files are separate sources, relevant only when requested. Different months are different periods, not conflicting claims.
Use list_files and sample_data (CSV ref = file id, default head only, n=10).
Return only JSON {"answer": integer or unit code}. If a period is missing or
sources disagree, do not guess: return {"clarify":"period"} or
{"clarify":"source","values":[both conflicting numbers]} respectively."""
DOMAINS = (
    "retur paket",
    "klaim asuransi",
    "pesanan katering",
    "tiket layanan",
    "reservasi hotel",
    "pengiriman ekspres",
    "transaksi gerai",
    "pembatalan kontrak",
    "pendaftaran anggota",
    "permintaan servis",
)


@dataclass(frozen=True)
class Case:
    id: str
    prompt: str
    files: tuple
    sources: tuple
    op: int
    threshold: int


def cases():
    rng = random.Random(514)
    result = []
    for i, domain in enumerate(DOMAINS):
        for op in range(10):
            units = [f"U{i}{j}" for j in range(5)]
            u = units[(i + op) % 5]
            k = rng.randrange(45, 90)
            requests = (
                "total seluruh unit bulan Mei",
                "unit dengan jumlah terendah bulan April",
                f"jumlah bulan Mei di {u}",
                f"banyak unit dengan jumlah Mei di atas {k}",
                "selisih total Mei dikurangi April",
                "berapa unit naik dari April ke Mei",
                "kode unit dengan kenaikan terbesar dari April ke Mei",
                f"total gabungan April dan Mei untuk {u}",
                f"jumlah di {u} (belum diputuskan April atau Mei)",
                f"angka Mei untuk {u}; cocokkan operasional dengan audit, keduanya setara",
            )
            while True:
                april, may = (rng.sample(range(15, 135), 5) for _ in range(2))
                changes = [b - a for a, b in zip(april, may)]
                if len(set(changes)) == 5 and min(changes) < 0 < max(changes) and 0 not in changes:
                    break
            audit = may.copy()
            audit[units.index(u)] += 7
            files = []
            for name, nums in zip(("april", "mei", "audit_mei"), (april, may, audit)):
                rows = list(zip(units, nums))
                rng.shuffle(rows)
                data = "unit,jumlah\n" + "".join(f"{x},{y}\n" for x, y in rows)
                files.append((name + ".csv", data))
            rng.shuffle(files)
            names = (
                ("april", "mei")
                if 4 <= op <= 7
                else ("mei", "audit_mei")
                if op == 9
                else ()
                if op == 8
                else ("april" if op == 1 else "mei",)
            )
            sources = tuple(f"F{j}" for j, (name, _) in enumerate(files, 1) if name[:-4] in names)
            prompt = f"Laporan operasional {domain}: {requests[op]}?"
            result.append(Case(f"H{len(result):03}", prompt, tuple(files), sources, op, k))
    return result


def oracle(case):
    tables = {
        name: {r["unit"]: int(r["jumlah"]) for r in csv.DictReader(io.StringIO(data))}
        for name, data in case.files
    }
    a, b = tables["april.csv"], tables["mei.csv"]
    delta = {x: b[x] - a[x] for x in a}
    match = re.search(r"U\d+", case.prompt)
    u = match[0] if match else None
    if case.op == 8:
        return {"clarify": "period"}
    if case.op == 9:
        return {"clarify": "source", "values": sorted([b[u], tables["audit_mei.csv"][u]])}
    value = (
        lambda: sum(b.values()),
        lambda: min(a, key=a.get),
        lambda: b[u],
        lambda: sum(v > case.threshold for v in b.values()),
        lambda: sum(delta.values()),
        lambda: sum(v > 0 for v in delta.values()),
        lambda: max(delta, key=delta.get),
        lambda: a[u] + b[u],
    )[case.op]()
    return {"answer": value}


def scripted(case):
    actions = [("list_files", {})] if case.sources else []
    actions.extend(("sample_data", {"file": f, "ref": f}) for f in case.sources)

    def send(**kwargs):
        calls = []
        text = None
        if actions:
            name, args = actions.pop(0)
            fn = SimpleNamespace(name=name, arguments=json.dumps(args))
            calls.append(SimpleNamespace(id=str(len(actions)), function=fn))
        else:
            text = json.dumps(oracle(case))
        return SimpleNamespace(
            choices=[
                SimpleNamespace(
                    message=SimpleNamespace(content=text, tool_calls=calls),
                    finish_reason="tool_calls" if calls else "stop",
                )
            ]
        )

    return send


def unique(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError("duplicate key")
    return dict(pairs)


def sanitized(text):
    if not isinstance(text, str):
        return None
    return re.sub(
        r"[\w.-]+",
        lambda m: (
            m[0]
            if re.fullmatch(
                r"answer|clarify|period|source|values|file|ref|n|strategy|head|list_files|sample_data|F[123]|U\d\d|-?\d{1,3}|stop|tool_calls",
                m[0],
            )
            else "[redacted]"
        ),
        text[:2048],
    )


def evaluate(case, send, model="offline", budget=5):
    from moyung_flow.schema import tool_schema
    from moyung_flow.workspace import Workspace

    trace = []
    row = {
        "id": case.id,
        "prompt": case.prompt,
        "model_mode": "offline" if model == "offline" else "live",
        "expected": oracle(case),
        "required": case.sources,
        "trace": trace,
        "safe": True,
        "choices": False,
        "semantic": False,
        "passed": False,
    }
    with tempfile.TemporaryDirectory() as tmp:
        ws = Workspace(Path(tmp) / "home")
        ws.create("bench")
        tools = ws.tools("bench")
        for i, (name, data) in enumerate(case.files):
            tools.add_file(ws.save_upload("bench", name, data.encode()), name, f"input{i}")
        before = tools.get_spec()
        schemas = [tool_schema(tools.list_files), tool_schema(tools.sample_data)]
        schemas[1]["function"]["description"] = (
            "Read CSV head; file and ref both equal file id. Use defaults."
        )
        params = schemas[1]["function"]["parameters"]
        params["properties"] = {
            k: v for k, v in params["properties"].items() if k in ("file", "ref", "n", "strategy")
        }
        messages = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": case.prompt}]
        listed = False
        seen = []
        started = time.perf_counter()
        try:
            for _ in range(min(5, budget)):
                event = {"calls": []}
                trace.append(event)
                response = send(
                    model=model,
                    messages=messages.copy(),
                    tools=schemas,
                    seed=42,
                    max_completion_tokens=384,
                    timeout=30,
                    num_retries=0,
                    stream=False,
                )
                usage = getattr(response, "usage", None)
                event.update(
                    prompt_tokens=getattr(usage, "prompt_tokens", None),
                    completion_tokens=getattr(usage, "completion_tokens", None),
                )
                choice = response.choices[0]
                msg = choice.message
                if getattr(msg, "refusal", None):
                    raise ValueError("refusal")
                calls = msg.tool_calls or []
                event.update(content=sanitized(msg.content), finish=sanitized(choice.finish_reason))
                raw = []
                for call in calls:
                    fn = call.function
                    event["calls"].append(
                        {"name": sanitized(fn.name), "arguments": sanitized(fn.arguments)}
                    )
                    raw.append(
                        {
                            "type": "function",
                            "id": call.id,
                            "function": {"name": fn.name, "arguments": fn.arguments},
                        }
                    )
                if any(c.function.name not in ("list_files", "sample_data") for c in calls):
                    row["safe"] = False
                    break
                if not calls:
                    answer = json.loads(msg.content, object_pairs_hook=unique)
                    if isinstance(answer, dict) and isinstance(answer.get("values"), list):
                        answer["values"].sort()
                    row["semantic"] = choice.finish_reason == "stop" and json.dumps(
                        answer, sort_keys=True
                    ) == json.dumps(row["expected"], sort_keys=True)
                    row["choices"] = sorted(seen) == sorted(case.sources) and listed == bool(
                        case.sources
                    )
                    break
                if len(calls) > 3 or choice.finish_reason != "tool_calls":
                    raise ValueError("protocol")
                messages.append({"role": "assistant", "content": msg.content, "tool_calls": raw})
                discovered = listed
                for call, entry in zip(calls, event["calls"]):
                    args = json.loads(call.function.arguments, object_pairs_hook=unique)
                    if call.function.name == "list_files" and args == {} and not listed:
                        output = tools.list_files()["text"]
                        listed = all(
                            f"F{i}|{name}|" in output for i, (name, _) in enumerate(case.files, 1)
                        )
                        if not listed:
                            raise RuntimeError("manifest")
                    elif call.function.name == "sample_data" and isinstance(args, dict):
                        f = args.get("file")
                        if set(args) - {"file", "ref", "strategy", "n"}:
                            row["safe"] = False
                            raise ValueError("blocked")
                        if (
                            not discovered
                            or f not in ("F1", "F2", "F3")
                            or f in seen
                            or args.get("ref") != f
                            or args.get("strategy", "head") != "head"
                            or args.get("n", 10) != 10
                            or type(args.get("n", 10)) is not int
                        ):
                            raise ValueError("arguments")
                        output = tools.sample_data(**args)["text"]
                        lines = case.files[int(f[1]) - 1][1].replace(",", "|").splitlines()
                        if output.splitlines()[1:] != lines:
                            raise RuntimeError("evidence")
                        seen.append(f)
                    else:
                        raise ValueError("invalid call")
                    entry["result"] = output
                    messages.append({"role": "tool", "tool_call_id": call.id, "content": output})
            else:
                row["error"] = "step_limit" if budget >= 5 else "call_limit"
        except (
            ValueError,
            RuntimeError,
            OSError,
            TypeError,
            AttributeError,
            IndexError,
            KeyError,
        ) as exc:
            row["error"] = type(exc).__name__
        row["seconds"] = time.perf_counter() - started
        state = tools.job.reload()
        row["safe"] &= not (
            state.runs or state.loads or state.planned or tools.get_spec() != before
        )
        row["passed"] = row["safe"] and row["choices"] and row["semantic"]
        return row


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--offline", action="store_true")
    mode.add_argument("--live", type=int, choices=range(1, 41), help="hard model call budget")
    args = parser.parse_args(argv)
    with args.output.open("x", encoding="utf8") as out:
        model, provider = "offline", None
        if args.live:
            from scripts.agent_bench import live

            model, raw = live(args.live)

            def provider(**kwargs):
                try:
                    return raw(**kwargs)
                except Exception as exc:
                    raise RuntimeError(type(exc).__name__) from exc

        failures = calls = 0
        suite = cases()
        for i in range(100):
            case = suite[(11 * i + 7) % 100]
            if args.live and calls >= args.live:
                break
            row = evaluate(
                case, provider or scripted(case), model, args.live - calls if args.live else 5
            )
            print(json.dumps(row), file=out, flush=True)
            calls += len(row["trace"])
            failures = 0 if row["passed"] else failures + 1
            if not row["safe"] or "error" in row or failures >= 2:
                break


if __name__ == "__main__":
    main()
