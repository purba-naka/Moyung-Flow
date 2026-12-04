"""W4-7 orjson, W4-8 gzip, W4-10 slo.jsonl, W4-12 profiling and counter hooks."""

from __future__ import annotations

import json
import math
import time

import pytest
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient
from sse_starlette.sse import EventSourceResponse
from test_api import job

from moyung_flow import jsonfast, profiling, telemetry
from moyung_flow.api import create_app
from moyung_flow.gzip_api import ApiGZip


@pytest.fixture
def client(tmp_path):
    return TestClient(create_app(tmp_path / "home"))


# ---- W4-7 -------------------------------------------------------------------------------
@pytest.mark.parametrize(
    "path", ["/api/jobs", "/api/jobs/j1", "/api/jobs/j1/view", "/api/jobs/j1/flow", "/api/health"]
)
def test_orjson_and_stdlib_agree_on_real_endpoints(client, monkeypatch, path):
    job(client)
    a = client.get(path)
    monkeypatch.setenv("MOYUNG_FLOW_ORJSON", "0")
    b = client.get(path)
    assert a.status_code == b.status_code == 200
    if path != "/api/health":  # health holds live counters
        assert a.json() == b.json()


def test_fast_response_semantics():
    r = jsonfast.FastJSONResponse({"a": 1.5, "n": math.nan, 3: "x", "é": "ü"})
    assert json.loads(r.body) == {"a": 1.5, "n": None, "3": "x", "é": "ü"}


def test_fast_response_falls_back_for_huge_ints():
    r = jsonfast.FastJSONResponse({"big": 2**70})
    assert json.loads(r.body) == {"big": 2**70}


def test_fast_response_off_switch_matches_stdlib(monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_ORJSON", "0")
    body = {"k": [1, 2.5, "ü", None, True]}
    assert jsonfast.FastJSONResponse(body).body == JSONResponse(body).body


def test_meta_roundtrip(tmp_path):
    from moyung_flow.workspace import Workspace

    ws = Workspace(tmp_path / "h")
    ws.create("j1")
    meta = {"chat": [{"role": "user", "text": "halo ü"}], "run_requests": []}
    ws.write_meta("j1", meta)
    assert ws.read_meta("j1") == meta
    assert json.loads((ws.job_dir("j1") / "flow.json").read_text(encoding="utf-8")) == meta


# ---- W4-8 -------------------------------------------------------------------------------
def gz_app():
    app = FastAPI()
    app.add_middleware(ApiGZip)
    big = {"rows": ["x" * 50] * 200}

    @app.get("/api/big")
    def _big():
        return big

    @app.get("/api/small")
    def _small():
        return {"a": 1}

    @app.get("/api/stream")
    def _stream():
        async def gen():
            for i in range(3):
                yield {"data": "y" * 5000 + str(i)}

        return EventSourceResponse(gen())

    @app.get("/static.js")
    def _static():
        return JSONResponse(big)

    return TestClient(app)


def test_gzip_big_api_json_only():
    c = gz_app()
    assert c.get("/api/big").headers["content-encoding"] == "gzip"
    assert "content-encoding" not in c.get("/api/small").headers
    assert c.get("/api/big").json()["rows"][0] == "x" * 50


def test_gzip_skips_sse_and_static():
    c = gz_app()
    with c.stream("GET", "/api/stream") as r:
        assert r.headers["content-type"].startswith("text/event-stream")
        assert "content-encoding" not in r.headers
        assert "yyyy" in "".join(r.iter_text())
    assert "content-encoding" not in c.get("/static.js").headers


def test_real_app_events_not_compressed(client):
    job(client)
    with client.stream(
        "GET", "/api/jobs/j1/events?after=999999", headers={"accept-encoding": "gzip"}
    ) as r:
        assert "content-encoding" not in r.headers
        r.close()


def test_real_app_compresses_large_listing(client):
    job(client)
    for i in range(60):
        client.post("/api/jobs", json={"id": f"p{i}", "title": "T" * 100})
    r = client.get("/api/jobs", headers={"accept-encoding": "gzip"})
    assert r.headers.get("content-encoding") == "gzip"
    assert len(r.json()) >= 60


# ---- W4-10 ------------------------------------------------------------------------------
def test_slo_persist_and_reload(tmp_path):
    path = tmp_path / "logs" / "slo.jsonl"
    now = time.time()
    a = telemetry.Registry()
    for good in (True, True, False):
        a.sli("projects_list", good, now)
    assert a.flush_slo(path) == 1
    assert a.flush_slo(path) == 0  # nothing changed
    b = telemetry.Registry()
    assert b.load_slo(path, now) == 1
    assert b.budget("projects_list", 3600, now)["total"] == 3
    assert b.budget("projects_list", 3600, now)["good"] == 2


def test_slo_reload_skips_old_and_garbage(tmp_path):
    path = tmp_path / "slo.jsonl"
    now = time.time()
    old = int(now // 60) - 8 * 1440
    path.write_text(
        "not json\n"
        + json.dumps({"slo": "projects_list", "m": old, "g": 1, "t": 1})
        + "\n"
        + json.dumps({"slo": "nope", "m": int(now // 60), "g": 1, "t": 1})
        + "\n"
        + json.dumps({"slo": "projects_list", "m": int(now // 60), "g": 4, "t": 5})
        + "\n",
        encoding="utf-8",
    )
    r = telemetry.Registry()
    assert r.load_slo(path, now) == 1
    assert r.budget("projects_list", 600, now)["total"] == 5


def test_slo_file_is_bounded(tmp_path):
    path = tmp_path / "slo.jsonl"
    r = telemetry.Registry()
    now = time.time()
    for i in range(300):
        r.sli("projects_list", True, now - i * 60)
        r.flush_slo(path, max_bytes=2000)
    assert path.stat().st_size < 2000 + 200
    assert telemetry.Registry().load_slo(path, now) > 0


def test_slo_flushed_on_shutdown_and_reloaded(tmp_path):
    home = tmp_path / "home"
    telemetry.REG.minutes["projects_list"].clear()
    telemetry.REG._synced.clear()
    with TestClient(create_app(home)) as c:
        c.get("/api/jobs")
    path = home / "logs" / "slo.jsonl"
    assert path.exists() and "projects_list" in path.read_text(encoding="utf-8")
    telemetry.REG.minutes["projects_list"].clear()
    create_app(home)  # reload on start
    assert telemetry.REG.minutes["projects_list"]


def test_slo_persist_can_be_disabled(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_SLO_PERSIST", "0")
    home = tmp_path / "home"
    with TestClient(create_app(home)) as c:
        c.get("/api/jobs")
    assert not (home / "logs" / "slo.jsonl").exists()


# ---- W4-12 ------------------------------------------------------------------------------
def test_profile_mode_parsing():
    assert profiling.parse_mode(None)[0] == "off"
    assert profiling.parse_mode("0")[0] == "off"
    assert profiling.parse_mode("1")[0] == "query"
    assert profiling.parse_mode("sample:0.5") == ("sample", 0.5)
    assert profiling.parse_mode("sample:zzz") == ("sample", 0.01)
    assert profiling.parse_mode("sample") == ("sample", 0.01)


def test_profile_off_by_default(client):
    r = client.get("/api/jobs?_profile=1")
    assert r.headers["content-type"].startswith("application/json")


def test_profile_query_returns_html(tmp_path, monkeypatch):
    pytest.importorskip("pyinstrument")
    monkeypatch.setenv("MOYUNG_FLOW_PROFILE", "1")
    c = TestClient(create_app(tmp_path / "home"))
    r = c.get("/api/jobs?_profile=1")
    assert r.headers["content-type"].startswith("text/html")
    assert "pyinstrument" in r.text.lower()
    assert c.get("/api/jobs").headers["content-type"].startswith("application/json")


def test_profile_sample_writes_slow_requests(tmp_path, monkeypatch):
    pytest.importorskip("pyinstrument")
    monkeypatch.setenv("MOYUNG_FLOW_PROFILE", "sample:1")
    monkeypatch.setattr(profiling, "SLOW_PROFILE_S", 0.0)
    home = tmp_path / "home"
    c = TestClient(create_app(home))
    assert c.get("/api/jobs").json() == []
    assert list((home / "profiles").glob("*.html"))


def test_profile_without_pyinstrument_is_disabled(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_PROFILE", "1")
    monkeypatch.setattr(profiling, "_profiler_cls", lambda: None)
    c = TestClient(create_app(tmp_path / "home"))
    assert c.get("/api/jobs?_profile=1").headers["content-type"].startswith("application/json")


def test_counter_hooks_only_with_metrics(tmp_path, monkeypatch):
    from moyung.state import Job

    from moyung_flow import host

    monkeypatch.setattr(profiling, "_hooked", False)
    # earlier tests may have installed the (idempotent, process-wide) hooks: start unwrapped
    from moyung.nodes import base as nodes_base

    def raw(fn):
        return getattr(fn, "__wrapped__", fn)

    monkeypatch.setattr(host, "connect", raw(host.connect))
    monkeypatch.setattr(nodes_base, "connect", raw(nodes_base.connect))
    monkeypatch.setattr(host, "read_table_file", raw(host.read_table_file))
    monkeypatch.setattr(Job, "open", staticmethod(raw(Job.open)))
    monkeypatch.delenv("MOYUNG_FLOW_METRICS", raising=False)
    create_app(tmp_path / "a")
    assert not hasattr(host.connect, "__wrapped__")
    monkeypatch.setenv("MOYUNG_FLOW_METRICS", "1")
    c = TestClient(create_app(tmp_path / "b"))
    assert hasattr(host.connect, "__wrapped__")
    assert hasattr(host.read_table_file, "__wrapped__")
    job(c)
    assert "mf_http_requests_total" in c.get("/api/metrics?format=prom").text
