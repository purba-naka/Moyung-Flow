"""Timing budgets (nightly, `-m slow`). Noise control: median of N after warm-up, ratios
measured inside one process (3 vs 30 projects), and absolute ceilings ~3-5x the 01 baselines
so only real regressions trip them. Budget table: 11-regression-testing.md §3."""

from __future__ import annotations

import pytest

from .conftest import make_project, median_ms, wait_idle

pytestmark = [pytest.mark.perf, pytest.mark.slow]


def _seed(c, n: int, prefix: str) -> None:
    for i in range(n):
        jid = f"{prefix}{i:02d}"
        make_project(c, jid)
        c.post(f"/api/jobs/{jid}/runs")
        wait_idle(c, jid)


@pytest.fixture
def scaled(client):
    """Returns (ms with 3 projects, ms with 30 projects) for GET /api/jobs."""
    _seed(client, 3, "a")
    small = median_ms(lambda: client.get("/api/jobs"), n=5)
    _seed(client, 27, "b")
    big = median_ms(lambda: client.get("/api/jobs"), n=5)
    return small, big


def test_jobs_list_scaling_ceiling(scaled):
    small, big = scaled
    # today: roughly linear in projects (10x projects -> ~8-11x time). Guard against worse.
    msg = f"3 projects {small:.0f} ms, 30 projects {big:.0f} ms"
    assert big / small <= 14, msg
    # every project has run once, so each list entry rebinds its source; measured ~5 s on the
    # 20-core dev box (TestClient). 10's 330-700 ms had no binds (projects never ran).
    assert big <= 10_000, msg


@pytest.mark.xfail(
    strict=False, reason="plan P1 (01 #1): cached list should be ~flat in project count"
)
def test_jobs_list_scaling_target(scaled):
    small, big = scaled
    assert big / small <= 3 and big <= 300, f"3: {small:.0f} ms, 30: {big:.0f} ms"


def test_endpoint_absolute_budgets(client):
    make_project(client, "d")
    client.post("/api/jobs/d/runs")
    wait_idle(client, "d")
    budgets = {  # 01 p50 -> budget (median of 5)
        "GET job": (lambda: client.get("/api/jobs/d"), 100),  # 5.6 ms
        "GET flow": (lambda: client.get("/api/jobs/d/flow"), 100),  # 2.9 ms
        "GET runs/last": (lambda: client.get("/api/jobs/d/runs/last"), 100),  # 4.4 ms
        "GET gates": (lambda: client.get("/api/jobs/d/gates"), 500),  # 103 ms
        "POST validate": (lambda: client.post("/api/jobs/d/spec/validate"), 1200),  # 230 ms
    }
    got = {k: median_ms(fn, n=5) for k, (fn, _) in budgets.items()}
    over = {k: f"{got[k]:.0f}>{b}" for k, (_, b) in budgets.items() if got[k] > b}
    assert not over, f"over budget: {over}; all: { {k: round(v) for k, v in got.items()} }"


def test_run_wall_time_budget(client):
    make_project(client, "r", rows=10_000)
    import time

    t = time.perf_counter()
    client.post("/api/jobs/r/runs")
    wait_idle(client, "r")
    ms = (time.perf_counter() - t) * 1000
    assert ms <= 4000, f"run 10k rows {ms:.0f} ms (01: 812 ms)"
