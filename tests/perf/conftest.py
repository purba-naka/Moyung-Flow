"""Performance regression suite (plan: .performance-optimization/11-regression-testing.md).

Opt-in: these tests are skipped unless `--perf` is given or MF_PERF=1, so the normal
`uv run pytest` (and its 95 % coverage gate) is unaffected.

    uv run pytest tests/perf --perf -m "perf and not slow"   # PR gate: deterministic counts
    uv run pytest tests/perf --perf -m "slow"                # nightly: timing + stress

Every test uses a fresh tmp_path home (never ~/.moyung-flow) and an in-process app.
"""

from __future__ import annotations

import json
import os
import socket
import statistics
import threading
import time
from collections import Counter
from contextlib import contextmanager
from importlib.resources import files

import pytest
from fastapi.testclient import TestClient

from moyung_flow.api import create_app

SALES_SPEC = {
    "sources": {"penjualan": {"kind": "csv", "file_role": "penjualan"}},
    "steps": [
        {
            "id": "terjual",
            "node": "filter",
            "inputs": ["penjualan"],
            "config": {"where": '"Qty" > 0'},
        },
        {"id": "besar", "node": "filter", "inputs": ["terjual"], "config": {"where": '"Qty" >= 8'}},
    ],
    "checks": {"qty_terisi": {"kind": "not_null", "table": "terjual", "columns": ["Qty"]}},
    "outputs": {"penjualan_bersih": {"input": "terjual"}, "pesanan_besar": {"input": "besar"}},
}


def wide_spec(n_steps: int) -> dict:
    """A chain of n filter steps; costs that scale with steps show up as a ratio."""
    steps, prev = [], "penjualan"
    for i in range(n_steps):
        steps.append(
            {
                "id": f"s{i}",
                "node": "filter",
                "inputs": [prev],
                "config": {"where": f'"Qty" >= {i % 3}'},
            }
        )
        prev = f"s{i}"
    return {
        "sources": {"penjualan": {"kind": "csv", "file_role": "penjualan"}},
        "steps": steps,
        "outputs": {"out": {"input": prev}},
    }


def sales_csv(rows: int, seed: int = 1) -> bytes:
    import random

    rnd = random.Random(seed)
    lines = ["Tanggal,Unit,Item,Qty,Harga"]
    for i in range(rows):
        lines.append(
            f"2026-11-{1 + i % 28:02d},{rnd.choice(['Jakarta', 'Bandung'])},"
            f"{rnd.choice(['pena', 'buku', 'map'])},{rnd.choice([0, 1, 2, 5, 8, 12])},{rnd.randint(2, 90) * 1000}"
        )
    return ("\n".join(lines) + "\n").encode()


# ---------------------------------------------------------------- opt-in + markers


def pytest_addoption(parser):
    parser.addoption("--perf", action="store_true", default=False, help="run perf regression tests")


def pytest_configure(config):
    config.addinivalue_line("markers", "perf: performance regression test (opt-in via --perf)")
    config.addinivalue_line("markers", "slow: timing/stress perf test, nightly only")


def pytest_collection_modifyitems(config, items):
    if config.getoption("--perf") or os.environ.get("MF_PERF") == "1":
        return
    skip = pytest.mark.skip(reason="perf suite is opt-in: pass --perf or set MF_PERF=1")
    for item in items:
        if "perf" in item.keywords:
            item.add_marker(skip)


# ---------------------------------------------------------------- budgets


def load_budgets() -> dict:
    """The single budget file (13 §1), read from the installed package."""
    return json.loads((files("moyung_flow") / "perf_budgets.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def budgets() -> dict:
    return load_budgets()


# ---------------------------------------------------------------- app + seeding


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path / "home", completion=lambda **kw: None)
    with TestClient(app) as c:
        yield c


def approve_blocking(c: TestClient, job: str) -> None:
    for g in c.get(f"/api/jobs/{job}/gates").json()["gates"]:
        if g["blocking"] and g["blocks"] == "run":
            r = c.post(
                f"/api/jobs/{job}/approve",
                json={"checkpoint": g["checkpoint"], "ref": g["ref"] or ""},
            )
            assert r.status_code == 200, r.text


def make_project(
    c: TestClient, job: str, rows: int = 400, spec: dict | None = None, approve: bool = True
) -> None:
    assert c.post("/api/jobs", json={"id": job, "title": job}).status_code == 201
    files = {
        "file": ("penjualan.csv", sales_csv(rows, hash(job) % 1000), "application/octet-stream")
    }
    assert c.post(f"/api/jobs/{job}/files?role=penjualan", files=files).status_code == 201
    r = c.put(
        f"/api/jobs/{job}/spec", json={"spec_json": json.dumps(spec or SALES_SPEC), "note": "perf"}
    )
    assert r.status_code == 200, r.text
    if approve:
        approve_blocking(c, job)


def wait_idle(c: TestClient, job: str, timeout: float = 60) -> dict:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        j = c.get(f"/api/jobs/{job}").json()
        if not j.get("running"):
            return j
        time.sleep(0.05)
    raise AssertionError(f"run of {job} did not finish in {timeout}s")


# ---------------------------------------------------------------- deterministic counters


class Counts(Counter):
    """duckdb_connect: every duckdb.connect() in the process (moyung calls it through the
    module attribute, so patching duckdb.connect sees them all).
    source_load: moyung read_table_file calls from rebind (gates/drift) and engine (_load_sources)."""


@pytest.fixture
def counts(monkeypatch):
    import duckdb
    from moyung import engine, rebind

    c = Counts()
    lock = threading.Lock()
    real_connect = duckdb.connect

    def connect(*a, **kw):
        with lock:
            c["duckdb_connect"] += 1
        return real_connect(*a, **kw)

    monkeypatch.setattr(duckdb, "connect", connect)
    for mod, key in ((rebind, "source_load_rebind"), (engine, "source_load_engine")):
        real = mod.read_table_file

        def wrapped(*a, _real=real, _key=key, **kw):
            with lock:
                c[_key] += 1
                c["source_load"] += 1
            return _real(*a, **kw)

        monkeypatch.setattr(mod, "read_table_file", wrapped)

    @contextmanager
    def window():
        """Counts only inside the block: `with counts.window() as w: ...; w['duckdb_connect']`."""
        before = Counter(c)
        delta = Counter()
        yield delta
        delta.update({k: c[k] - before.get(k, 0) for k in c})

    c.window = window
    return c


# ---------------------------------------------------------------- timing helpers (nightly)


def median_ms(fn, n: int = 5, warmup: int = 1) -> float:
    for _ in range(warmup):
        fn()
    samples = []
    for _ in range(n):
        t = time.perf_counter()
        fn()
        samples.append((time.perf_counter() - t) * 1000)
    return statistics.median(samples)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]
