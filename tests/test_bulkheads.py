"""Bulkheads, SSE resume and chat Stop against a real uvicorn (tmp home, free port)."""

from __future__ import annotations

import json
import socket
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from statistics import median
from types import SimpleNamespace

import anyio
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


def test_chat_bulkhead_saturation_and_recovery(serve, monkeypatch):
    slots = 4
    monkeypatch.setattr(pools, "LLM", anyio.CapacityLimiter(slots))
    monkeypatch.setattr(pools, "WAIT_S", 0.2)
    full = threading.Event()
    release = threading.Event()
    lock = threading.Lock()
    entered = 0
    reply = "Synthetic bulkhead reply."

    def completion(**kwargs):
        nonlocal entered
        with lock:
            entered += 1
            if entered == slots:
                full.set()
        if not release.wait(20):
            raise TimeoutError("test did not release synthetic chats")
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=reply, tool_calls=[]))],
            usage=None,
        )

    base, _ = serve(completion)
    with httpx.Client(base_url=base, timeout=2) as reader:
        for i in range(slots + 1):
            reader.post(
                "/api/jobs", json={"id": f"j{i}", "title": f"Synthetic {i}"}
            ).raise_for_status()

        def chat(i):
            return httpx.post(f"{base}/api/jobs/j{i}/chat", json={"message": "hi"}, timeout=25)

        with ThreadPoolExecutor(max_workers=slots) as workers:
            held = [workers.submit(chat, i) for i in range(slots)]
            try:
                assert full.wait(10), "not all synthetic chats reached completion"
                rejected_path = f"/api/jobs/j{slots}/chat"
                start = time.perf_counter()
                busy = reader.post(rejected_path, json={"message": "hi"})
                busy_ms = (time.perf_counter() - start) * 1000
                assert busy.status_code == 503
                assert busy.json() == {"detail": "busy", "retry_after": pools.RETRY_AFTER_S}
                assert busy.headers["retry-after"] == str(pools.RETRY_AFTER_S)

                read_ms = []
                for path in ("/api/health", "/api/jobs", "/api/jobs/j0") * 5:
                    start = time.perf_counter()
                    assert reader.get(path).status_code == 200
                    read_ms.append((time.perf_counter() - start) * 1000)
                assert max(read_ms) < 1000, f"slow reads under saturation: {read_ms} ms"
                assert all(not future.done() for future in held)
                with lock:
                    assert entered == slots
            finally:
                release.set()

            for future in held:
                response = future.result(timeout=5)
                assert response.status_code == 200
                assert response.json()["reply"] == reply

        start = time.perf_counter()
        recovered = reader.post(rejected_path, json={"message": "hi"})
        recovery_ms = (time.perf_counter() - start) * 1000
        assert recovered.status_code == 200
        assert recovered.json()["reply"] == reply
        with lock:
            assert entered == slots + 1
        print(
            f"bulkhead: slots={slots}, busy={busy.status_code} in {busy_ms:.1f} ms, "
            f"Retry-After={busy.headers['retry-after']} s, reads={len(read_ms)} HTTP 200 "
            f"(median={median(read_ms):.1f} ms, max={max(read_ms):.1f} ms), "
            f"recovery={recovered.status_code} in {recovery_ms:.1f} ms"
        )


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
