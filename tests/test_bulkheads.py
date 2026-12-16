"""Bulkheads, SSE resume and chat Stop against a real uvicorn (tmp home, free port)."""

from __future__ import annotations

import json
import socket
import threading
import time

import httpx
import pytest
import uvicorn

from moyung_flow import pools
from moyung_flow.api import create_app


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def serve(tmp_path):
    started = []

    def make(completion):
        port = _free_port()
        app = create_app(tmp_path / "home", completion=completion)
        srv = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
        t = threading.Thread(target=srv.run, daemon=True)
        t.start()
        started.append((srv, t))
        base = f"http://127.0.0.1:{port}"
        for _ in range(200):
            try:
                httpx.get(base + "/api/health", timeout=1)
                break
            except httpx.HTTPError:
                time.sleep(0.05)
        return base, app

    yield make
    for srv, t in started:
        srv.should_exit = True
        t.join(timeout=10)


def test_reads_not_starved_by_stuck_chat(serve):
    release = threading.Event()
    base, _ = serve(lambda **kw: release.wait(20))
    threads = []
    try:
        with httpx.Client(base_url=base, timeout=30) as c:
            c.post("/api/jobs", json={"id": "j", "title": "j"})
            for i in range(12):
                c.post("/api/jobs", json={"id": f"s{i}", "title": "s"})
                worker = threading.Thread(
                    target=lambda i=i: httpx.post(
                        f"{base}/api/jobs/s{i}/chat", json={"message": "hi"}, timeout=40
                    ),
                    daemon=True,
                )
                worker.start()
                threads.append(worker)
            time.sleep(1.0)
            lat = []
            for path in ("/api/health", "/api/jobs/j") * 5:
                t = time.perf_counter()
                assert c.get(path).status_code == 200
                lat.append((time.perf_counter() - t) * 1000)
            lat.sort()
            assert lat[len(lat) // 2] < 100
    finally:
        release.set()
        for worker in threads:
            worker.join(10)
            assert not worker.is_alive()


def test_busy_returns_503_with_retry_after(serve, monkeypatch):
    monkeypatch.setattr(pools, "WAIT_S", 0.2)
    release = threading.Event()
    base, _ = serve(lambda **kw: release.wait(20))
    threads = []
    try:
        with httpx.Client(base_url=base, timeout=30) as c:
            n = pools.LLM.total_tokens
            for i in range(n + 1):
                c.post("/api/jobs", json={"id": f"j{i}", "title": "j"})
            for i in range(n):
                worker = threading.Thread(
                    target=lambda i=i: httpx.post(
                        f"{base}/api/jobs/j{i}/chat", json={"message": "x"}, timeout=40
                    ),
                    daemon=True,
                )
                worker.start()
                threads.append(worker)
            time.sleep(0.8)
            r = c.post(f"/api/jobs/j{n}/chat", json={"message": "x"})
            assert r.status_code == 503
            assert r.json() == {"detail": "busy", "retry_after": pools.RETRY_AFTER_S}
            assert r.headers["retry-after"] == str(pools.RETRY_AFTER_S)
    finally:
        release.set()
        for worker in threads:
            worker.join(10)
            assert not worker.is_alive()


def test_chat_stop_mid_call(serve):
    release = threading.Event()
    base, _ = serve(lambda **kw: release.wait(30))
    out = {}
    try:
        with httpx.Client(base_url=base, timeout=30) as c:
            c.post("/api/jobs", json={"id": "j", "title": "j"})

            def chat():
                out["r"] = httpx.post(f"{base}/api/jobs/j/chat", json={"message": "hi"}, timeout=30)

            th = threading.Thread(target=chat, daemon=True)
            th.start()
            time.sleep(0.8)
            t0 = time.perf_counter()
            assert c.post("/api/jobs/j/chat/stop").json() == {"stopped": True}
            th.join(5)
            assert time.perf_counter() - t0 < 0.5
            assert out["r"].json()["stopped"] == "cancelled"
    finally:
        release.set()


def test_sse_last_event_id_resume_and_resync(serve):
    base, app = serve(lambda **kw: None)
    with httpx.Client(base_url=base, timeout=30) as c:
        c.post("/api/jobs", json={"id": "j", "title": "j"})
    for i in range(600):
        app.state.runner.emit("j", "tick", i=i)

    def first(headers, n):
        got = []
        with httpx.stream("GET", f"{base}/api/jobs/j/events", headers=headers, timeout=10) as r:
            for line in r.iter_lines():
                if line.startswith("event:"):
                    got.append(line[7:])
                elif line.startswith("data:"):
                    got[-1] = (got[-1], json.loads(line[6:]))
                    if len(got) >= n:
                        return got
        return got

    got = first({"Last-Event-ID": "597"}, 2)
    assert [d["seq"] for _, d in got] == [598, 599]
    got = first({"Last-Event-ID": "3"}, 2)
    assert got[0][0] == "resync" and got[1][1]["seq"] == 100
