"""Thread-starvation regression (05 §1.1, 10 §4.1). Nightly (`-m slow`).

Opens more idle SSE streams than the default asyncio executor has threads
(min(32, cpu+4)), all at once (reconnect storm), then measures:
- /api/health latency (control; it is a sync route on AnyIO's pool and is not starved today)
- new tab -> run_started latency (starved today: 11-26 s at >=24 streams on 20 cores).
Runs a real uvicorn on a free port with a tmp home.
"""

from __future__ import annotations

import os
import threading
import time

import httpx
import pytest
import uvicorn

from moyung_flow.api import create_app

from .conftest import SALES_SPEC, free_port, sales_csv

pytestmark = [pytest.mark.perf, pytest.mark.slow]

EXECUTOR = min(32, (os.cpu_count() or 1) + 4)
STREAMS = EXECUTOR + 6


@pytest.fixture
def server(tmp_path):
    port = free_port()
    app = create_app(tmp_path / "home", completion=lambda **kw: None)
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    t = threading.Thread(target=srv.run, daemon=True)
    t.start()
    base = f"http://127.0.0.1:{port}"
    for _ in range(200):
        try:
            if httpx.get(base + "/api/health", timeout=1).status_code == 200:
                break
        except httpx.HTTPError:
            time.sleep(0.05)
    with httpx.Client(base_url=base, timeout=30) as c:
        for job in ("idle", "probe"):
            c.post("/api/jobs", json={"id": job, "title": job})
            c.post(
                f"/api/jobs/{job}/files?role=penjualan", files={"file": ("p.csv", sales_csv(50))}
            )
            import json

            c.put(f"/api/jobs/{job}/spec", json={"spec_json": json.dumps(SALES_SPEC), "note": "x"})
            for g in c.get(f"/api/jobs/{job}/gates").json()["gates"]:
                if g["blocking"] and g["blocks"] == "run":
                    c.post(
                        f"/api/jobs/{job}/approve",
                        json={"checkpoint": g["checkpoint"], "ref": g["ref"] or ""},
                    )
    yield base
    srv.should_exit = True
    t.join(timeout=20)


def _open_idle_streams(base: str, n: int, stop: threading.Event) -> list[threading.Thread]:
    def hold():
        try:
            with httpx.stream("GET", f"{base}/api/jobs/idle/events", timeout=None) as r:
                for _ in r.iter_lines():
                    if stop.is_set():
                        return
        except httpx.HTTPError:
            pass

    threads = [threading.Thread(target=hold, daemon=True) for _ in range(n)]
    for th in threads:
        th.start()
    time.sleep(1.0)  # all streams are now parked in to_thread(events_after, timeout=15)
    return threads


def _run_started_ms(base: str) -> float:
    """New tab: open SSE on probe, POST a run, time until run_started arrives."""
    got = threading.Event()
    t0 = [0.0]
    elapsed = [float("inf")]

    def listen():
        with httpx.stream("GET", f"{base}/api/jobs/probe/events", timeout=60) as r:
            for line in r.iter_lines():
                if line.startswith("event: run_started") and t0[0]:
                    elapsed[0] = (time.perf_counter() - t0[0]) * 1000
                    got.set()
                    return

    th = threading.Thread(target=listen, daemon=True)
    th.start()
    # keep-alive client warmed before the clock starts: a fresh loopback connection costs
    # 0.5-2 s on Windows under many open sockets, which is not what this test measures
    with httpx.Client(base_url=base, timeout=30) as c:
        c.get("/api/health")
        time.sleep(0.2)
        t0[0] = time.perf_counter()
        c.post("/api/jobs/probe/runs")
    got.wait(40)
    return elapsed[0]


def test_health_not_starved_by_sse(server, budgets):
    ceiling = budgets["timing"]["api"]["sseStorm.health.ms"]["budget"]
    stop = threading.Event()
    _open_idle_streams(server, STREAMS, stop)
    try:
        lat = []
        # keep-alive client: a fresh loopback connection costs 200-700 ms on Windows (measured),
        # which would swamp the signal
        with httpx.Client(base_url=server, timeout=30) as c:
            c.get("/api/health")
            for _ in range(10):
                t = time.perf_counter()
                assert c.get("/api/health").status_code == 200
                lat.append((time.perf_counter() - t) * 1000)
        lat.sort()
        assert lat[len(lat) // 2] <= ceiling, (
            f"health median {lat[len(lat) // 2]:.0f} ms with {STREAMS} streams"
        )
    finally:
        stop.set()


def test_new_tab_event_not_starved_by_sse(server):
    stop = threading.Event()
    _open_idle_streams(server, STREAMS, stop)
    try:
        ms = _run_started_ms(server)
        assert ms <= 1000, (
            f"run_started after {ms:.0f} ms with {STREAMS} idle streams (executor {EXECUTOR})"
        )
    finally:
        stop.set()


def test_new_tab_event_baseline_without_streams(server):
    """Control: proves the probe itself works, so the xfail above is starvation, not a test bug."""
    ms = _run_started_ms(server)
    assert ms <= 1000, f"run_started after {ms:.0f} ms with no idle streams"
