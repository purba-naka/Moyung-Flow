"""Deterministic work-count budgets (PR gate). No timing: they count DuckDB connections and
source-file loads, the root causes found in 01 §2 / 04 / 05. Two kinds of test:

- CEILING: today's measured count (+ small slack). Passes now; fails if work grows.
- TARGET (xfail strict): the count after the planned fix. XPASS -> strict failure, which tells
  the author to drop the xfail and lower the ceiling (ratchet). See 11-regression-testing.md §4.
"""

from __future__ import annotations

import pytest

from .conftest import make_project, wait_idle, wide_spec

pytestmark = pytest.mark.perf

N_PROJECTS = 6


@pytest.fixture
def projects(client):
    for i in range(N_PROJECTS):
        make_project(client, f"p{i:02d}")
        # a first run records the binds; from then on gates rebinds (re-ingests) the source
        assert client.post(f"/api/jobs/p{i:02d}/runs").status_code == 202
        wait_idle(client, f"p{i:02d}")
    return client


# --------------------------------------------------------------------------- /api/jobs (01 #1)


def test_jobs_list_source_loads_ceiling(projects, counts, budgets):
    per = budgets["backendCounts"]["jobsList.sourceLoadsPerProject"]["ceiling"]
    with counts.window() as w:
        assert projects.get("/api/jobs").status_code == 200
    # today: one rebind (full CSV ingest) per project
    assert w["source_load"] <= per * N_PROJECTS, dict(w)


def test_jobs_list_loads_no_sources(projects, counts):
    projects.get("/api/jobs")  # warm any cache
    with counts.window() as w:
        projects.get("/api/jobs")
    assert w["source_load"] == 0, dict(w)


def test_jobs_list_connections_ceiling(projects, counts, budgets):
    b = budgets["backendCounts"]["jobsList.connectsPerProject"]
    with counts.window() as w:
        projects.get("/api/jobs")
    # today: 1 connect per project (measured 6 for 6)
    assert w["duckdb_connect"] <= b["ceiling"] * N_PROJECTS + b["slack"], dict(w)


# --------------------------------------------------------------------------- /gates (01 #3, 04)


def test_gates_ceiling(projects, counts, budgets):
    loads = budgets["backendCounts"]["gates.repeat.sourceLoads"]["ceiling"]
    conns = budgets["backendCounts"]["gates.repeat.connects"]["ceiling"]
    with counts.window() as w:
        projects.get("/api/jobs/p00/gates")
    # today: 1 load, 1 connect per call
    assert w["source_load"] <= loads and w["duckdb_connect"] <= conns, dict(w)


def test_gates_repeat_is_cached(projects, counts):
    projects.get("/api/jobs/p00/gates")
    with counts.window() as w:
        projects.get("/api/jobs/p00/gates")
    assert w["source_load"] == 0 and w["duckdb_connect"] == 0, dict(w)


# --------------------------------------------------------------------------- run (01 #4)


def test_run_source_loads_ceiling(client, counts, budgets):
    loads = budgets["backendCounts"]["run.sourceLoads"]["ceiling"]
    conns = budgets["backendCounts"]["run.connects.2step"]["ceiling"]
    make_project(client, "r")
    with counts.window() as w:
        assert client.post("/api/jobs/r/runs").status_code == 202
        wait_idle(client, "r")
    # today: 2 loads (rebind + engine), 10 connects for a 2-step spec
    assert w["source_load"] <= loads and w["duckdb_connect"] <= conns, dict(w)


@pytest.mark.xfail(
    strict=True,
    reason="W2-4 (plan P2, 01 #4): run loads its source once (rebind result reused by engine)",
)
def test_run_loads_source_once(client, counts):
    make_project(client, "r")
    with counts.window() as w:
        client.post("/api/jobs/r/runs")
        wait_idle(client, "r")
    assert w["source_load"] == 1, dict(w)


# --------------------------------------------------------------------------- per-step connections (01 #2)


def _validate_connects(client, counts, job: str, steps: int) -> int:
    make_project(client, job, rows=50, spec=wide_spec(steps), approve=False)
    with counts.window() as w:
        r = client.post(f"/api/jobs/{job}/spec/validate")  # no body: validate the saved spec
        assert r.status_code == 200, r.text
    return w["duckdb_connect"]


def test_validate_connections_per_step_ceiling(client, counts, budgets):
    c2, c12 = (
        _validate_connects(client, counts, "v2", 2),
        _validate_connects(client, counts, "v12", 12),
    )
    per_step = (c12 - c2) / 10
    # today: 7 connects at 2 steps, 37 at 12 -> 3.0 per step
    assert per_step <= budgets["backendCounts"]["validate.connectsPerStep"]["ceiling"], (c2, c12)


@pytest.mark.xfail(
    strict=True,
    reason=(
        "W2-1 (plan P3, 01 #2, upstream moyung): reuse parser connection; "
        "connects independent of step count"
    ),
)
def test_validate_connections_constant_in_steps(client, counts):
    c2, c12 = (
        _validate_connects(client, counts, "v2", 2),
        _validate_connects(client, counts, "v12", 12),
    )
    assert c12 <= c2 + 2, (c2, c12)


# --------------------------------------------------------------------------- /profile (01 #5)


def test_profile_repeat_loads_nothing(projects, monkeypatch, budgets):
    from moyung_flow import host

    loads = []
    real = host.read_table_file
    monkeypatch.setattr(
        host, "read_table_file", lambda *a, **k: (loads.append(1), real(*a, **k))[1]
    )
    b = budgets["backendCounts"]["profile.repeat.sourceLoads"]
    first = projects.get("/api/jobs/p00/profile?file=F1")
    assert first.status_code == 200, first.text
    assert len(loads) <= b["ceiling"]
    loads.clear()
    again = projects.get("/api/jobs/p00/profile?file=F1")
    assert again.json() == first.json()
    assert len(loads) == b["target"] == 0
