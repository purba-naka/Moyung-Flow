"""Telemetry (W1-9): JSON logs, timing middleware, /api/metrics, hooks, SSE not buffered."""

from __future__ import annotations

import asyncio
import json
import logging
import socket
import threading
import time

import httpx
import pytest
import uvicorn
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sse_starlette.sse import EventSourceResponse

from moyung_flow import telemetry
from moyung_flow.api import create_app


@pytest.fixture(autouse=True)
def fresh_registry(monkeypatch):
    monkeypatch.setattr(telemetry, "REG", telemetry.Registry())


def _flush() -> None:
    for h in logging.getLogger("moyung_flow").handlers:
        h.flush()


def test_metrics_end_to_end(tmp_path, monkeypatch):
    """Port of the monitoring check script (C:\\tmp\\mfmon\\check.py)."""
    monkeypatch.setenv("MOYUNG_FLOW_METRICS", "1")
    home = tmp_path / "home"
    app = create_app(home)
    with TestClient(app) as c:
        r = c.get("/api/health")
        assert r.status_code == 200, r.text
        assert r.headers["server-timing"].startswith("app;dur="), r.headers["server-timing"]
        assert r.headers["x-request-id"]
        assert c.get("/api/health", headers={"x-request-id": "abc"}).headers["x-request-id"] == (
            "abc"
        )
        for _ in range(5):
            c.get("/api/jobs")
        c.get("/api/jobs/nope")
        c.get("/api/does-not-exist")
        telemetry.observe_llm("fake", 1.2, "ok", 100, 20, cost_usd=0.01)
        telemetry.observe_run("j1", 0.8, True, nodes=[{"kind": "source", "seconds": 0.2}])
        telemetry.observe_run("j2", 0.1, False, error="boom")
        telemetry.observe_sse_lag(0.01)
        with telemetry.timer("gates"):
            time.sleep(0.01)
        events = [
            {"kind": "lcp", "route": "flow", "value": 640},
            {"kind": "onerror", "message": "x"},
            {"kind": "duplicate", "route": "/api/jobs"},
            "junk",
        ]
        assert c.post("/api/_client-log", json=events).status_code == 200
        assert c.post("/api/_client-log", json={"kind": "inp", "value": 50}).status_code == 200

        m = c.get("/api/metrics").json()
        eps = {e["endpoint"]: e for e in m["endpoints"]}
        assert eps["GET /api/jobs"]["count"] == 5, eps
        assert "GET /api/jobs/{job_id}" in eps, eps
        assert "GET /api/<unmatched>" in eps, eps
        assert m["slo"]["projects_list"]["windows"]["1h"]["total"] == 5
        assert m["llm"]["prompt_tokens"] == 100 and len(m["runs"]) == 2
        assert "rss_bytes" in m["process"], m["process"]
        assert "/api/metrics" not in json.dumps(m["endpoints"])

        p = c.get("/api/metrics?format=prom").text
        for s in (
            (
                'mf_http_request_duration_seconds_bucket{method="GET",route="/api/jobs",'
                'status="200",le="+Inf"} 5'
            ),
            "mf_llm_tokens_total",
            "mf_run_duration_seconds_count",
            "mf_process_rss_bytes",
            "mf_sse_event_lag_seconds_bucket",
            "web_vitals_lcp_ms_bucket",
            "web_errors_total",
            "web_api_duplicate_calls_total",
        ):
            assert s in p, s
    _flush()
    lines = (home / "logs" / "server.jsonl").read_text(encoding="utf-8").splitlines()
    recs = [json.loads(line) for line in lines]
    assert recs and all("request_id" in r and "level" in r for r in recs)
    assert any(r["msg"] == "run.finished" for r in recs)


def test_metrics_off_by_default(tmp_path, monkeypatch):
    monkeypatch.delenv("MOYUNG_FLOW_METRICS", raising=False)
    with TestClient(create_app(tmp_path / "home")) as c:
        assert c.get("/api/metrics").status_code == 404
        assert "server-timing" in c.get("/api/health").headers


def test_slow_request_and_phases(tmp_path, monkeypatch):
    monkeypatch.setattr(telemetry, "SLOW_MS", 0.0)
    app = FastAPI()

    @app.get("/api/slow")
    def slow() -> dict:
        for _ in range(2):
            with telemetry.timer("gates"):
                time.sleep(0.001)
        return {}

    telemetry.install(app, tmp_path, metrics=False)
    with TestClient(app) as c:
        st = c.get("/api/slow").headers["server-timing"]
    assert st.startswith("gates;dur=") and 'desc="n=2"' in st, st
    slow_req = telemetry.REG.slow[-1]
    assert slow_req["route"] == "/api/slow" and slow_req["phases"]["gates"] > 0


def test_unhandled_error_is_logged_and_counted(tmp_path, caplog):
    app = FastAPI()

    @app.get("/api/boom")
    def boom() -> dict:
        raise RuntimeError("boom")

    telemetry.install(app, tmp_path, metrics=False)
    with TestClient(app, raise_server_exceptions=False) as c, caplog.at_level(logging.ERROR):
        assert c.get("/api/boom").status_code == 500
    assert telemetry.REG.errors[-1]["route"] == "/api/boom"
    assert telemetry.REG.budget("availability", 3600)["total"] == 1


def test_setup_logging_follows_home(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    telemetry.setup_logging(a)
    telemetry.setup_logging(b)
    files = [h for h in logging.getLogger("moyung_flow").handlers if getattr(h, "_mf_file", None)]
    assert len(files) == 1 and files[0]._mf_file.startswith(str(b.resolve()))


def test_slo_report_alert_levels(monkeypatch):
    reg = telemetry.REG
    now = time.time()
    for _ in range(30):
        reg.sli("projects_list", False, now)
    assert reg.slo_report()["projects_list"]["alert"] == "critical"
    assert reg.slo_report()["open_flow"]["windows"]["1h"]["sli"] is None
    assert telemetry.SLOS["availability"]["threshold"] is None
    assert telemetry.SLOS["projects_list"]["threshold"] == 1.0  # from perf_budgets.json
    assert telemetry._pct([], 0.5) is None


def test_route_template_falls_back_to_static():
    assert telemetry._route_template(FastAPI(), {"path": "/x", "type": "http"}) == "<static>"


def test_broad_excepts_now_log(tmp_path, caplog, monkeypatch):
    """The four former silent excepts keep their behaviour but log the traceback."""
    from moyung_flow import runner as runner_mod
    from moyung_flow.watch import Watcher

    app = create_app(tmp_path / "home")
    ws = app.state.ws
    ws.create("j", "j")

    def explode(*a, **kw):
        raise RuntimeError("kaboom")

    with caplog.at_level(logging.ERROR, logger="moyung_flow"):
        monkeypatch.setattr(ws, "tools", lambda job_id: type("T", (), {"run_pipeline": explode}))
        r = runner_mod.Runner(ws)
        got: list[dict] = []
        assert r.start("j", "ui", wait=True, on_done=got.append)
        assert got[0]["error"].startswith("internal error: RuntimeError")

        monkeypatch.setattr("moyung_flow.watch.scan_once", explode)
        w = Watcher(ws, 0.01)
        w.start()
        time.sleep(0.1)
        w.stop()
    msgs = {rec.getMessage() for rec in caplog.records}
    assert {"run.crashed", "watch.scan_failed"} <= msgs, msgs


# ------------------------------------------------------------------ SSE through the middleware


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_sse_streams_through_middleware_unbuffered(tmp_path):
    """A real uvicorn server: the first SSE event must arrive while the generator is still
    blocked, i.e. the middleware forwards chunks instead of buffering the body."""
    release = threading.Event()
    app = FastAPI()

    @app.get("/api/jobs/x/events")
    async def events():
        async def gen():
            yield {"event": "first", "data": "1"}
            while not release.is_set():
                await asyncio.sleep(0.02)
            yield {"event": "second", "data": "2"}

        return EventSourceResponse(gen())

    telemetry.install(app, tmp_path, metrics=False)
    port = _free_port()
    srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    th = threading.Thread(target=srv.run, daemon=True)
    th.start()
    try:
        for _ in range(200):
            if srv.started:
                break
            time.sleep(0.05)
        url = f"http://127.0.0.1:{port}/api/jobs/x/events"
        seen: list[str] = []
        with httpx.stream("GET", url, timeout=10) as r:
            assert r.headers["server-timing"].startswith("app;dur=")
            assert r.headers["x-request-id"]
            for line in r.iter_lines():
                if line.startswith("event:"):
                    seen.append(line.split(":", 1)[1].strip())
                    if seen == ["first"]:
                        # got here while the generator is still parked: not buffered
                        assert not release.is_set()
                        assert telemetry.REG.gauges["mf_sse_streams_open"][()] == 1
                        release.set()
                    else:
                        break
        assert seen == ["first", "second"]
    finally:
        release.set()
        srv.should_exit = True
        th.join(timeout=10)


def test_provider_timeout_and_stream_fallback_are_privacy_safe():
    from moyung_flow.agent import Agent

    def completion(**kwargs):
        if kwargs.get("stream"):

            def chunks():
                raise httpx.ReadTimeout("private provider detail")
                yield

            return chunks()
        raise TimeoutError("private fallback detail")

    agent = Agent(None, "private-model", completion=completion)
    with pytest.raises(TimeoutError, match="private fallback detail"):
        agent._call(_stream=("private-agent", 1), messages=["private prompt"])

    assert telemetry.snapshot()["counters"] == {
        "mf_llm_fallbacks_total": {"kind=stream_to_plain": 1},
        "mf_llm_timeouts_total": {"source=provider": 2},
    }
    assert "private" not in telemetry.prometheus_text()


def test_scheduler_overload_counts_only_capacity_rejections(monkeypatch):
    import anyio

    from moyung_flow import pools, specialist_graph

    async def reject():
        limiter = anyio.CapacityLimiter(1)
        monkeypatch.setattr(pools, "LLM", limiter)
        monkeypatch.setattr(pools, "WAIT_S", 0.01)
        limiter.acquire_on_behalf_of_nowait("holder")
        try:
            with pytest.raises(pools.Busy):
                await pools.offload(limiter, lambda: None)
        finally:
            limiter.release_on_behalf_of("holder")

    asyncio.run(reject())
    monkeypatch.setattr(specialist_graph, "_slots", threading.BoundedSemaphore(0))
    with pytest.raises(specialist_graph.GraphBusy):
        specialist_graph.run_graph({"private-node": ((), lambda _: {})}, lambda: False)
    assert telemetry.snapshot()["counters"]["mf_scheduler_overload_total"] == {
        "action=rejected|scheduler=llm": 1,
        "action=rejected|scheduler=specialist": 1,
    }


def test_run_queue_counts_capacity_pressure(monkeypatch):
    from types import SimpleNamespace

    from moyung_flow.runner import Runner

    ws = SimpleNamespace(tools=lambda _: SimpleNamespace(run_pipeline=lambda: {"ok": True}))
    runner = Runner(ws)
    queued = threading.Event()
    emit = runner.emit

    def mark_queued(job_id, kind, **data):
        emit(job_id, kind, **data)
        if kind == "run_queued":
            queued.set()

    monkeypatch.setattr(runner, "emit", mark_queued)
    slots = threading.BoundedSemaphore(1)
    monkeypatch.setattr(runner, "_run_slots", slots)
    slots.acquire()
    done = threading.Event()
    try:
        assert runner.start("private-job", "private-user", on_done=lambda _: done.set())
        assert queued.wait(5)
        assert telemetry.snapshot()["counters"]["mf_scheduler_overload_total"] == {
            "action=queued|scheduler=run": 1,
        }
    finally:
        slots.release()
    assert done.wait(5)


def test_confirmed_run_counts_recovery_only_after_recorded_error(tmp_path, monkeypatch):
    from types import SimpleNamespace

    monkeypatch.setenv("MOYUNG_FLOW_METRICS", "1")
    app = create_app(tmp_path)
    ws = app.state.ws
    ws.create("private-job")
    results = iter([{"error": "private failure"}, {"ok": True}, {"ok": True}])
    monkeypatch.setattr(ws, "tools", lambda _: SimpleNamespace(run_pipeline=lambda: next(results)))
    runner = app.state.runner
    start = runner.start
    monkeypatch.setattr(runner, "start", lambda *a, **kw: start(*a, **kw, wait=True))

    with TestClient(app) as client:
        for expected in (0, 1, 1):
            assert client.post("/api/jobs/private-job/runs").status_code == 202
            counters = client.get("/api/metrics").json()["counters"]
            assert counters.get("mf_run_recoveries_total", {}).get("_", 0) == expected
        prom = client.get("/api/metrics?format=prom").text
        assert "mf_run_recoveries_total 1\n" in prom
