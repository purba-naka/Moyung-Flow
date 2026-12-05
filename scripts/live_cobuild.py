"""Benchmark co-build dengan LLM asli dari .env (biaya token nyata).

    uv run python scripts/live_cobuild.py [--repeat 1]

Jalan in-process (TestClient, data dir sementara): buat proyek, upload CSV, minta co-pilot
membangun pipeline, Apply proposal, approve gate, run, cek hasil. Cetak waktu, langkah, token.
"""

from __future__ import annotations

import argparse
import json
import tempfile
import time
from pathlib import Path

from fastapi.testclient import TestClient

from moyung_flow.api import create_app
from moyung_flow.config import load_env

SALES = "Item,Qty,Price\npen,2,1.5\nink,1,7\npad,3,2\n"
CASES = [
    (
        "filter",
        (
            'Buat pipeline dari file role "sales": ambil hanya baris dengan Qty lebih besar dari 1, '
            "output bernama big_out. Validasi. Jangan jalankan."
        ),
        "big_out",
    ),
    (
        "derive",
        (
            'Dari file role "sales", tambahkan kolom total = Qty * Price, output bernama sales_total. '
            "Validasi. Jangan jalankan."
        ),
        "sales_total",
    ),
]


def ok(r):
    if r.status_code >= 400:
        raise RuntimeError(
            f"{r.request.method} {r.request.url.path}: {r.status_code} {r.text[:300]}"
        )
    return r.json() if r.content else None


def one(
    c: TestClient,
    job: str,
    prompt: str,
    output: str,
    file: tuple[str, bytes, str] = ("sales.csv", SALES.encode(), "sales"),
    trace: bool = False,
    think: float = 0.0,
    confirm: str = "",
) -> dict:
    ok(c.post("/api/jobs", json={"id": job, "title": job}))
    t0 = time.perf_counter()
    ok(c.post(f"/api/jobs/{job}/files?role={file[2]}", files={"file": file[:2]}))
    upload_s = round(time.perf_counter() - t0, 1)
    time.sleep(think)
    t0 = time.perf_counter()
    turn = ok(c.post(f"/api/jobs/{job}/chat", json={"message": prompt}))
    dt = time.perf_counter() - t0
    plan_s = None
    if confirm and not turn.get("proposal") and turn["stopped"] == "answer":
        plan_s = round(dt, 1)
        plan = (turn["reply"] or "")[:600]
        t1 = time.perf_counter()
        turn = ok(c.post(f"/api/jobs/{job}/chat", json={"message": confirm}))
        dt += time.perf_counter() - t1
        turn["plan"] = plan
    res = {
        "job": job,
        "upload_s": upload_s,
        "plan_s": plan_s,
        "seconds": round(dt, 1),
        "stopped": turn["stopped"],
        "tool_calls": len(turn["trace"]),
        "tools": [t["tool"] for t in turn["trace"]],
        "tokens": turn["tokens"],
        "valid": (turn.get("validation") or {}).get("ok"),
        "reply": (turn["reply"] or "")[:200],
    }
    if trace:
        for t in turn["trace"]:
            print(
                f"  {t['at']} {t['agent']} {t['tool']} {t['args'][:300]!a}\n    => {t['result'][:400]!a}"
            )
    p = turn.get("proposal")
    if not p:
        res["fail"] = "no proposal"
        return res
    ok(c.post(f"/api/jobs/{job}/proposals/{p['id']}/apply"))
    text = ok(c.get(f"/api/jobs/{job}/spec")).get("text", "")
    res["spec_ok"] = output in text
    for g in ok(c.get(f"/api/jobs/{job}/gates"))["gates"]:
        if g["blocking"] and g["blocks"] == "run":
            ok(
                c.post(
                    f"/api/jobs/{job}/approve",
                    json={"checkpoint": g["checkpoint"], "ref": g["ref"] or ""},
                )
            )
    ok(c.post(f"/api/jobs/{job}/runs"))
    t0 = time.perf_counter()
    for _ in range(2400):
        j = ok(c.get(f"/api/jobs/{job}"))
        if j.get("runs") and not j.get("running"):
            break
        time.sleep(0.25)
    runs = j.get("runs") or []
    res["run"] = runs[-1].get("status") if runs else None
    res["run_s"] = round(time.perf_counter() - t0, 1)
    if res["run"] != "ok":
        res["last_run_error"] = j.get("last_run_error")
    return res


def check_numbers(home: Path, job: str, output: str, want: dict) -> str:
    """Every expected sum must appear among the output's numbers (long or wide layout)."""
    import duckdb

    files = [
        p for p in home.rglob(f"{output}.*") if job in p.parts and p.suffix in (".parquet", ".csv")
    ]
    if not files:
        return "no output file"
    rel = duckdb.sql(f"SELECT * FROM '{files[0].as_posix()}'")
    nums = [
        i for i, t in enumerate(rel.dtypes) if str(t) in ("DOUBLE", "BIGINT", "DECIMAL", "HUGEINT")
    ]
    got: dict[float, int] = {}
    for row in rel.fetchall():
        for i in nums:
            if row[i] is not None:
                k = round(float(row[i]), 2)
                got[k] = got.get(k, 0) + 1
    missing = zeros = 0
    for v in want.values():
        k = round(v, 2)
        if got.get(k, 0) > 0:
            got[k] -= 1
        elif k == 0:
            zeros += 1
        else:
            missing += 1
    note = f" ({zeros} all-empty sums are NULL, not 0)" if zeros else ""
    match = len(want) - missing - zeros
    return f"{'ok' if missing == 0 else 'WRONG'} {match}/{len(want)} sums match{note}"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repeat", type=int, default=1)
    ap.add_argument("--file", help="own file instead of the built-in cases")
    ap.add_argument("--role", default="data")
    ap.add_argument("--prompt")
    ap.add_argument("--output", default="", help="output name the spec must contain")
    ap.add_argument("--think", type=float, default=0.0, help="seconds between upload and chat")
    ap.add_argument("--truth", action="store_true", help="check numbers with truth_stok.py")
    ap.add_argument("--confirm", default="", help="reply sent when the first answer is a plan")
    args = ap.parse_args()
    cases = CASES
    file = None
    if args.file:
        f = Path(args.file)
        file = (f.name, f.read_bytes(), args.role)
        cases = [("custom", args.prompt, args.output)]
    load_env(Path(__file__).resolve().parents[1] / ".env")
    want = None
    if args.truth:
        from truth_stok import expected

        want = expected(args.file, skip=("2026-05-10", "2026-05-11"))
    home = tempfile.mkdtemp(prefix="mf-cobuild-")
    with TestClient(create_app(home)) as c:
        out = []
        for i in range(args.repeat):
            for name, prompt, output in cases:
                try:
                    extra = {"file": file, "trace": True} if file else {}
                    extra["think"] = args.think
                    extra["confirm"] = args.confirm
                    r = one(c, f"{name}-{i}", prompt, output, **extra)
                except Exception as e:  # noqa: BLE001
                    r = {"job": f"{name}-{i}", "fail": f"{type(e).__name__}: {e}"}
                if want is not None and r.get("run") == "ok":
                    r["numbers"] = check_numbers(Path(home), r["job"], output, want)
                print(json.dumps(r), flush=True)
                out.append(r)
    good = [
        r
        for r in out
        if not r.get("fail")
        and r.get("spec_ok")
        and r.get("run") == "ok"
        and (want is None or str(r.get("numbers", "")).startswith("ok"))
    ]
    secs = [r["seconds"] for r in out if "seconds" in r]
    print(f"\n{len(good)}/{len(out)} ok; mean {sum(secs) / max(len(secs), 1):.1f}s per turn")


if __name__ == "__main__":
    main()
