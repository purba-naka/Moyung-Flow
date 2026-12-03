"""moyung-flow load test driver (asyncio + httpx + psutil). Starts its own server on a fresh
temp home (never ~/.moyung-flow), seeds it, runs one scenario, writes results/<name>.json,
prints markdown tables, and stops the server.

    uv run --with psutil python .performance-optimization/loadtest/lt.py SCENARIO [--port 8731]
        [--proto] [--seed 30] [--stage-s 30] [--soak-min 10] [--no-browser]

SCENARIO: normal | peak | stress | soak | chatstuck
Errors = transport errors/timeouts, 5xx, or unexpected 4xx. 409 on POST runs/chat (already
running/answering) is counted as `conflict`, not an error: it's the app's normal back-pressure.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import random
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from collections import defaultdict
from pathlib import Path

import httpx
import psutil

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
PY = ROOT / ".venv" / "Scripts" / "python.exe"
if not PY.exists():
    PY = Path(sys.executable)

# ---------------------------------------------------------------- recording


class Rec:
    def __init__(self) -> None:
        self.stage = "main"
        self.rows: dict[tuple, list] = defaultdict(list)  # (stage, ep) -> [(lat_ms, kind)]
        self.stage_t: dict[str, list] = {}
        self.samples: list[dict] = []
        self.probes: list[dict] = []

    def set_stage(self, name: str) -> None:
        now = time.perf_counter()
        if self.stage in self.stage_t:
            self.stage_t[self.stage][1] = now
        self.stage = name
        self.stage_t[name] = [now, now]

    def end(self) -> None:
        self.stage_t[self.stage][1] = time.perf_counter()

    def add(self, ep: str, ms: float, kind: str, code: object = None) -> None:
        self.rows[(self.stage, ep)].append((ms, kind, code))


def pct(v: list[float], p: float) -> float:
    if not v:
        return float("nan")
    v = sorted(v)
    k = (len(v) - 1) * p / 100
    f = int(k)
    return v[f] + (v[min(f + 1, len(v) - 1)] - v[f]) * (k - f)


async def req(rec: Rec, c: httpx.AsyncClient, ep: str, method: str, url: str, **kw):
    t = time.perf_counter()
    kind, r = "ok", None
    try:
        r = await c.request(method, url, **kw)
        if r.status_code >= 500:
            kind = "error"
        elif r.status_code == 409 and ep in ("POST runs", "POST chat"):
            kind = "conflict"
        elif r.status_code >= 400:
            kind = "error"
    except Exception as e:  # noqa: BLE001
        kind, r = "error", type(e).__name__
    rec.add(
        ep,
        (time.perf_counter() - t) * 1000,
        kind,
        r if isinstance(r, str) else (r.status_code if r is not None else None),
    )
    if isinstance(r, str):
        return None
    return r


# ---------------------------------------------------------------- server


def start_server(port: int, proto: bool, home: str, env: dict | None = None) -> subprocess.Popen:
    args = [str(PY), str(HERE / "server.py"), str(port), home, "--watch", "5"]
    if proto:
        args.append("--proto")
    log = open(Path(home).parent / f"server-{port}.log", "w")  # noqa: SIM115
    p = subprocess.Popen(
        args, cwd=ROOT, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, **(env or {})}
    )
    for _ in range(100):
        try:
            httpx.get(f"http://127.0.0.1:{port}/api/health", timeout=1)
            return p
        except Exception:  # noqa: BLE001
            time.sleep(0.2)
    p.kill()
    raise SystemExit("server did not start")


def server_proc(pid: int) -> psutil.Process:
    """uv's Windows venv python.exe is a trampoline that spawns the real interpreter."""
    root = psutil.Process(pid)
    procs = [root, *root.children(recursive=True)]
    return max(procs, key=lambda p: p.memory_info().rss)


def kill_tree(pid: int) -> None:
    try:
        root = psutil.Process(pid)
        for p in [*root.children(recursive=True), root]:
            p.kill()
    except psutil.Error:
        pass


async def monitor(rec: Rec, pid: int, stop: asyncio.Event, every: float = 1.0) -> None:
    proc = server_proc(pid)
    proc.cpu_percent(None)
    t0 = time.perf_counter()
    while not stop.is_set():
        await asyncio.sleep(every)
        try:
            with proc.oneshot():
                rec.samples.append(
                    {
                        "t": round(time.perf_counter() - t0, 1),
                        "stage": rec.stage,
                        "cpu": proc.cpu_percent(None),
                        "rss_mb": proc.memory_info().rss / 2**20,
                        "threads": proc.num_threads(),
                        "handles": proc.num_handles() if os.name == "nt" else proc.num_fds(),
                    }
                )
        except psutil.Error:
            return


# ---------------------------------------------------------------- clients

JOBS_LT: list[str] = []
PROFILE_FILE = {"demo-penjualan": "penjualan_nov.csv"}


def pick_job() -> str:
    return random.choice(JOBS_LT[:-1] + ["demo-penjualan"] * 3)  # JOBS_LT[-1] = probe job


async def sse_stream(base: str, job: str, stop: asyncio.Event, opened: list) -> None:
    async with httpx.AsyncClient(timeout=httpx.Timeout(10, read=None)) as c:
        try:
            async with c.stream("GET", f"{base}/api/jobs/{job}/events") as r:
                opened.append(job)
                it = r.aiter_lines()
                while not stop.is_set():
                    try:
                        await asyncio.wait_for(it.__anext__(), 1.0)
                    except TimeoutError:
                        continue
                    except StopAsyncIteration:
                        break
        except Exception:  # noqa: BLE001
            pass


class SSEPool:
    def __init__(self, base: str) -> None:
        self.base, self.tasks, self.stops, self.opened = base, [], [], []

    def resize(self, n: int) -> None:
        while len(self.tasks) < n:
            ev = asyncio.Event()
            self.stops.append(ev)
            self.tasks.append(
                asyncio.create_task(sse_stream(self.base, pick_job(), ev, self.opened))
            )
        while len(self.tasks) > n:
            self.stops.pop().set()
            self.tasks.pop()

    async def close(self) -> None:
        for s in self.stops:
            s.set()
        await asyncio.gather(*self.tasks, return_exceptions=True)


PROBE_RUNS: dict[str, int] = defaultdict(int)  # accepted probe runs per probe job


async def sse_probe(rec: Rec, base: str, c: httpx.AsyncClient, job: str) -> None:
    """A *new* tab: open SSE (after=-1, full replay), POST run, time until *our* run_started
    arrives. Only probes run the probe job (pick_job excludes it), so ours is the N-th
    run_started on that job; replayed older ones are skipped by counting."""
    got = asyncio.Event()
    t_post: dict = {}

    async def listen():
        seen = 0
        async with httpx.AsyncClient(timeout=httpx.Timeout(10, read=None)) as sc:
            async with sc.stream("GET", f"{base}/api/jobs/{job}/events") as r:
                ev = None
                async for line in r.aiter_lines():
                    if line.startswith("event:"):
                        ev = line.split(":", 1)[1].strip()
                    elif line.startswith("data:") and ev == "run_started":
                        seen += 1
                        if "want" in t_post and seen >= t_post["want"] and not got.is_set():
                            t_post["got"] = time.perf_counter()
                            got.set()
                    elif line.startswith("data:") and ev == "run_finished" and got.is_set():
                        return

    task = asyncio.create_task(listen())
    await asyncio.sleep(0.5)
    t_post["want"] = PROBE_RUNS[job] + 1
    t_post["t"] = time.perf_counter()
    r = await req(rec, c, "POST runs (probe)", "POST", f"{base}/api/jobs/{job}/runs")
    ms = None
    if r is not None and r.status_code == 202:
        PROBE_RUNS[job] += 1
        try:
            await asyncio.wait_for(got.wait(), 45)
            ms = (t_post["got"] - t_post["t"]) * 1000
        except TimeoutError:
            ms = 45000.0  # starved beyond the probe window
    rec.probes.append({"stage": rec.stage, "kind": "sse_new_tab_ms", "v": ms})
    rec.probes.append({"stage": rec.stage, "kind": "sse_new_tab_ms", "v": ms})
    try:
        await asyncio.wait_for(task, 30)
    except Exception:  # noqa: BLE001
        task.cancel()


async def health_probe(rec: Rec, base: str, stop: asyncio.Event) -> None:
    async with httpx.AsyncClient(timeout=60) as c:
        while not stop.is_set():
            await req(rec, c, "health (probe 1/s)", "GET", f"{base}/api/health")
            await asyncio.sleep(1)


async def page_view(rec: Rec, c: httpx.AsyncClient, base: str, job: str) -> None:
    """What the Flow page fetches on open (01: job+gates twice, flow, runs/last, chat, nodes)."""
    j = f"{base}/api/jobs/{job}"
    await asyncio.gather(
        req(rec, c, "GET job", "GET", j), req(rec, c, "GET gates", "GET", j + "/gates")
    )
    await asyncio.gather(
        req(rec, c, "GET job", "GET", j),
        req(rec, c, "GET gates", "GET", j + "/gates"),
        req(rec, c, "GET flow", "GET", j + "/flow"),
        req(rec, c, "GET runs/last", "GET", j + "/runs/last"),
        req(rec, c, "GET chat", "GET", j + "/chat"),
        req(rec, c, "GET nodes", "GET", f"{base}/api/nodes"),
    )


async def tab(rec: Rec, base: str, stop: asyncio.Event, think: tuple[float, float]) -> None:
    async with httpx.AsyncClient(timeout=60) as c:
        n = 0
        while not stop.is_set():
            n += 1
            if n % 5 == 1:
                await req(rec, c, "GET /api/jobs", "GET", f"{base}/api/jobs")
            await page_view(rec, c, base, "demo-penjualan" if random.random() < 0.6 else pick_job())
            await asyncio.sleep(random.uniform(*think))


async def periodic(stop: asyncio.Event, every: float, fn) -> None:
    while not stop.is_set():
        try:
            await asyncio.wait_for(stop.wait(), every)
        except TimeoutError:
            await fn()


MIX = [  # (label, weight)
    ("GET /api/jobs", 5),
    ("GET job", 20),
    ("GET gates", 15),
    ("GET flow", 8),
    ("GET nodes", 5),
    ("GET profile", 5),
    ("GET runs/last", 15),
    ("POST spec/validate", 5),
    ("POST runs", 5),
    ("POST chat", 5),
    ("GET spec", 7),
    ("GET health", 5),
]


async def vu(rec: Rec, base: str, stop: asyncio.Event) -> None:
    labels, weights = zip(*MIX)
    async with httpx.AsyncClient(timeout=60) as c:
        while not stop.is_set():
            ep = random.choices(labels, weights)[0]
            job = pick_job()
            j = f"{base}/api/jobs/{job}"
            m, url, kw = "GET", None, {}
            if ep == "GET /api/jobs":
                url = f"{base}/api/jobs"
            elif ep == "GET job":
                url = j
            elif ep == "GET nodes":
                url = f"{base}/api/nodes"
            elif ep == "GET health":
                url = f"{base}/api/health"
            elif ep == "GET profile":
                url, kw = (
                    j + "/profile",
                    {"params": {"file": PROFILE_FILE.get(job, "penjualan.csv")}},
                )
            elif ep == "POST spec/validate":
                m, url = "POST", j + "/spec/validate"
            elif ep == "POST runs":
                m, url = "POST", j + "/runs"
            elif ep == "POST chat":
                m, url, kw = "POST", j + "/chat", {"json": {"message": "halo, ringkas job ini"}}
            else:
                url = j + "/" + ep.split(" ", 1)[1]
            await req(rec, c, ep, m, url, **kw)
            await asyncio.sleep(random.uniform(0.2, 0.8))


async def browser_probe(rec: Rec, base: str, n: int = 3) -> None:
    p = await asyncio.create_subprocess_exec(
        "node",
        str(HERE / "browser.mjs"),
        base,
        "demo-penjualan",
        str(n),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        cwd=str(ROOT / "web"),
    )
    out, err = await p.communicate()
    try:
        res = json.loads(out.decode().strip().splitlines()[-1])
    except Exception:  # noqa: BLE001
        res = [{"ok": False, "err": err.decode()[-300:]}]
    rec.probes.append({"stage": rec.stage, "kind": "browser_flow", "v": res})


# ---------------------------------------------------------------- scenarios


async def setup_watch(c: httpx.AsyncClient, base: str, folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    await c.put(
        f"{base}/api/jobs/demo-penjualan/watch",
        json={"folder": str(folder), "role": "penjualan", "extensions": [".csv"]},
    )


def drop_file(folder: Path, i: int) -> None:
    rows = ["Tanggal,Unit,Item,Qty,Harga"] + [
        f"2026-11-{1 + k % 28:02d},Jakarta,pena,{k % 9},{1000 + k}" for k in range(400)
    ]
    (folder / f"drop_{i:03d}.csv").write_text("\n".join(rows) + "\n")


async def scenario(name: str, base: str, a, rec: Rec, watch_dir: Path) -> None:
    stop_all = asyncio.Event()
    hp = asyncio.create_task(health_probe(rec, base, stop_all))
    sse = SSEPool(base)
    c = httpx.AsyncClient(timeout=60)
    await setup_watch(c, base, watch_dir)
    bg: list[asyncio.Task] = []
    try:
        if name in ("normal", "peak", "soak"):
            tabs = 3 if name != "peak" else 5
            think = (3, 8) if name != "peak" else (1, 4)
            rec.set_stage(name)
            sse.resize(tabs)
            for _ in range(tabs):
                bg.append(asyncio.create_task(tab(rec, base, stop_all, think)))
            if name == "peak":
                bg.append(
                    asyncio.create_task(
                        periodic(
                            stop_all,
                            10,
                            lambda: req(
                                rec, c, "POST runs", "POST", f"{base}/api/jobs/demo-penjualan/runs"
                            ),
                        )
                    )
                )
                bg.append(
                    asyncio.create_task(
                        periodic(
                            stop_all,
                            15,
                            lambda: req(
                                rec,
                                c,
                                "POST chat",
                                "POST",
                                f"{base}/api/jobs/demo-penjualan/chat",
                                json={"message": "halo, ringkas job ini"},
                            ),
                        )
                    )
                )
            if name == "soak":
                bg.append(
                    asyncio.create_task(
                        periodic(
                            stop_all,
                            30,
                            lambda: req(
                                rec, c, "POST runs", "POST", f"{base}/api/jobs/demo-penjualan/runs"
                            ),
                        )
                    )
                )
                cnt = {"i": 0}

                async def drop():
                    cnt["i"] += 1
                    drop_file(watch_dir, cnt["i"])

                bg.append(asyncio.create_task(periodic(stop_all, 60, drop)))
            dur = {"normal": 60, "peak": 90, "soak": a.soak_min * 60}[name]
            if name == "soak":
                for m in range(a.soak_min):
                    rec.set_stage(f"soak-min{m + 1:02d}")
                    await asyncio.sleep(60)
            else:
                t_end = time.perf_counter() + dur
                await asyncio.sleep(dur / 3)
                await sse_probe(rec, base, c, JOBS_LT[-1])
                if not a.no_browser:
                    await browser_probe(rec, base, 3)
                await asyncio.sleep(max(0, t_end - time.perf_counter()))
        elif name == "stress":
            stages = [(1, 0), (5, 10), (10, 20), (20, 30), (30, 40), (40, 50), (50, 60)]
            vus: list[tuple[asyncio.Task, asyncio.Event]] = []
            for n_vu, n_sse in stages:
                rec.set_stage(f"vu{n_vu}/sse{n_sse}")
                sse.resize(n_sse)
                while len(vus) < n_vu:
                    ev = asyncio.Event()
                    vus.append((asyncio.create_task(vu(rec, base, ev)), ev))
                t_end = time.perf_counter() + a.stage_s
                await asyncio.sleep(3)
                probes = [sse_probe(rec, base, c, JOBS_LT[-1])]
                if not a.no_browser and n_vu in (1, 20, 50):
                    probes.append(browser_probe(rec, base, 2))
                await asyncio.gather(*probes)
                await asyncio.sleep(max(0, t_end - time.perf_counter()))
            for _, ev in vus:
                ev.set()
            await asyncio.gather(*[t for t, _ in vus], return_exceptions=True)
        elif name == "sseidle":
            # 05 §1.1 at scale: N *idle* tabs (jobs that never emit), then a new tab's
            # run_started latency + UI reads. No run churn wakes the blocked executor threads.
            idle = JOBS_LT[:20]
            streams: list = []
            for n in (0, 10, 20, 30, 40, 60):
                rec.set_stage(f"idle-sse{n}")
                while len(streams) < n:
                    ev = asyncio.Event()
                    streams.append(
                        (
                            asyncio.create_task(
                                sse_stream(base, idle[len(streams) % len(idle)], ev, sse.opened)
                            ),
                            ev,
                        )
                    )
                await asyncio.sleep(3)
                for _ in range(2):
                    await sse_probe(rec, base, c, JOBS_LT[-1])
                    await asyncio.gather(
                        *[
                            req(rec, c, "GET job", "GET", f"{base}/api/jobs/demo-penjualan")
                            for _ in range(5)
                        ]
                    )
                await asyncio.sleep(2)
            for _, ev in streams:
                ev.set()
            await asyncio.gather(*[t for t, _ in streams], return_exceptions=True)
        elif name == "chatstuck":
            # 05 §1.2 at scale: server started with LT_LLM_SLEEP=20 (each fake LLM step blocks
            # 20 s, like a hung provider). Fire N chats on N jobs, keep reading the UI for 25 s.
            for n in (4, 20, 45):
                rec.set_stage(f"stuck-chats{n}")
                jobs = (JOBS_LT + ["demo-penjualan", "demo-gudang", "demo-rkap-berantakan"])[:n]
                fired = [
                    asyncio.create_task(
                        req(
                            rec,
                            c,
                            "POST chat",
                            "POST",
                            f"{base}/api/jobs/{j}/chat",
                            json={"message": "halo"},
                        )
                    )
                    for j in jobs
                ]
                async with httpx.AsyncClient(timeout=60) as rc:
                    for _ in range(12):
                        await asyncio.sleep(2)
                        await asyncio.gather(
                            req(rec, rc, "GET job", "GET", f"{base}/api/jobs/demo-penjualan"),
                            req(
                                rec,
                                rc,
                                "GET runs/last",
                                "GET",
                                f"{base}/api/jobs/demo-penjualan/runs/last",
                            ),
                        )
                await asyncio.gather(*fired)
                for j in jobs:  # free per-job "still answering" slots
                    await c.post(f"{base}/api/jobs/{j}/chat/stop")
    finally:
        stop_all.set()
        rec.end()
        await asyncio.gather(*bg, return_exceptions=True)
        await sse.close()
        await asyncio.gather(hp, return_exceptions=True)
        await c.aclose()


# ---------------------------------------------------------------- report


def summarize(rec: Rec) -> dict:
    out: dict = {"stages": {}, "samples": rec.samples, "probes": rec.probes}
    for stage, (t0, t1) in rec.stage_t.items():
        dur = max(t1 - t0, 1e-6)
        eps, tot, err = {}, 0, 0
        for (s, ep), rows in rec.rows.items():
            if s != stage:
                continue
            lat = [r[0] for r in rows]
            e = sum(1 for r in rows if r[1] == "error")
            cf = sum(1 for r in rows if r[1] == "conflict")
            codes: dict = defaultdict(int)
            for r in rows:
                if r[1] == "error":
                    codes[str(r[2])] += 1
            eps[ep] = {
                "codes": dict(codes),
                "n": len(rows),
                "rps": len(rows) / dur,
                "err": e,
                "conflict": cf,
                "p50": pct(lat, 50),
                "p95": pct(lat, 95),
                "p99": pct(lat, 99),
                "max": max(lat),
            }
            tot += len(rows)
            err += e
        smp = [x for x in rec.samples if x["stage"] == stage]
        res = (
            {
                k: (statistics.mean(x[k] for x in smp), max(x[k] for x in smp))
                for k in ("cpu", "rss_mb", "threads", "handles")
            }
            if smp
            else {}
        )
        out["stages"][stage] = {
            "dur_s": dur,
            "rps": tot / dur,
            "n": tot,
            "err": err,
            "err_pct": 100 * err / max(tot, 1),
            "endpoints": eps,
            "res": res,
        }
    return out


def print_md(s: dict) -> None:
    for stage, d in s["stages"].items():
        r = d["res"]
        print(
            f"\n### {stage} — {d['n']} req in {d['dur_s']:.0f}s = {d['rps']:.1f} req/s, "
            f"errors {d['err']} ({d['err_pct']:.2f}%)"
        )
        if r:
            print(
                f"CPU avg/max {r['cpu'][0]:.0f}/{r['cpu'][1]:.0f}% · RSS avg/max "
                f"{r['rss_mb'][0]:.0f}/{r['rss_mb'][1]:.0f} MB · threads avg/max "
                f"{r['threads'][0]:.0f}/{r['threads'][1]} · handles max {r['handles'][1]}"
            )
        print(
            "| endpoint | n | req/s | p50 | p95 | p99 | max | err | 409 |\n|---|---|---|---|---|---|---|---|---|"
        )
        for ep, e in sorted(d["endpoints"].items()):
            print(
                f"| {ep} | {e['n']} | {e['rps']:.2f} | {e['p50']:.0f} | {e['p95']:.0f} | "
                f"{e['p99']:.0f} | {e['max']:.0f} | {e['err']} {e['codes'] or ''} | {e['conflict']} |"
            )
    for p in s["probes"]:
        v = p["v"]
        if p["kind"] == "browser_flow":
            v = [{k: x.get(k) for k in ("ok", "ready", "fcp", "lcp")} for x in v]
        print(f"probe {p['stage']} {p['kind']}: {v}")


async def amain(a) -> None:
    tmp = Path(tempfile.mkdtemp(prefix="mf-lt-"))
    home = tmp / "home"
    base = f"http://127.0.0.1:{a.port}"
    srv = start_server(
        a.port, a.proto, str(home), {"LT_LLM_SLEEP": "10"} if a.scenario == "chatstuck" else None
    )
    try:
        t = time.perf_counter()
        subprocess.run(
            [str(PY), str(HERE / "seed.py"), base, str(a.seed)],
            cwd=ROOT,
            check=True,
            stdout=subprocess.DEVNULL,
        )
        print(f"seeded in {time.perf_counter() - t:.1f}s", flush=True)
        JOBS_LT.extend(f"lt-{i:02d}" for i in range(a.seed))
        rec = Rec()
        stop = asyncio.Event()
        mon = asyncio.create_task(monitor(rec, srv.pid, stop, 5.0 if a.scenario == "soak" else 1.0))
        rec.set_stage("idle")
        await asyncio.sleep(5)
        await scenario(a.scenario, base, a, rec, tmp / "watch")
        stop.set()
        await mon
        s = summarize(rec)
        s["meta"] = {
            "scenario": a.scenario,
            "proto": a.proto,
            "seed": a.seed + 3,
            "home": str(home),
        }
        name = a.scenario + ("-proto" if a.proto else "")
        (HERE / "results").mkdir(exist_ok=True)
        (HERE / "results" / f"{name}.json").write_text(json.dumps(s, indent=1, default=str))
        print_md(s)
    finally:
        kill_tree(srv.pid)
        srv.wait()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "scenario", choices=["normal", "peak", "stress", "soak", "chatstuck", "sseidle"]
    )
    ap.add_argument("--port", type=int, default=8731)
    ap.add_argument("--proto", action="store_true")
    ap.add_argument("--seed", type=int, default=30)
    ap.add_argument("--stage-s", type=int, default=30)
    ap.add_argument("--soak-min", type=int, default=10)
    ap.add_argument("--no-browser", action="store_true")
    asyncio.run(amain(ap.parse_args()))
