import threading
from types import SimpleNamespace

import pytest

from moyung_flow.runner import Runner
from moyung_flow.workspace import Workspace


def test_shared_job_refuses_overlap_and_recovers_after_abort(tmp_path, monkeypatch):
    left = Workspace(tmp_path)
    left.create("shared")
    right = Workspace(tmp_path)
    entered = threading.Event()
    release = threading.Event()
    finished = threading.Event()
    calls = []

    def abort():
        entered.set()
        if not release.wait(5):
            raise TimeoutError
        raise RuntimeError("aborted")

    def run():
        calls.append(entered.is_set() and not release.is_set())
        return {"ok": True}

    monkeypatch.setattr(left, "tools", lambda job: SimpleNamespace(run_pipeline=abort))
    monkeypatch.setattr(right, "tools", lambda job: SimpleNamespace(run_pipeline=run))
    first, second = Runner(left), Runner(right)
    assert first.start("shared", "one", on_done=lambda result: finished.set())
    try:
        assert entered.wait(5)
        accepted = second.start("shared", "two", wait=True)
        assert calls == []
        assert not accepted
        assert not second.busy("shared")
    finally:
        release.set()
        assert finished.wait(5)
    from test_runner import until

    until(lambda: not first.busy("shared"))
    assert second.start("shared", "retry", wait=True)
    assert calls == [False]


def test_thread_start_failure_releases_job(tmp_path, monkeypatch):
    ws = Workspace(tmp_path)
    ws.create("shared")
    runner = Runner(ws)
    monkeypatch.setattr(ws, "tools", lambda job: SimpleNamespace(run_pipeline=lambda: {"ok": True}))

    def fail(thread):
        raise RuntimeError("cannot start")

    with monkeypatch.context() as patch:
        patch.setattr(threading.Thread, "start", fail)
        with pytest.raises(RuntimeError, match="cannot start"):
            runner.start("shared", "one")
    assert not runner.busy("shared")
    assert runner.start("shared", "retry", wait=True)


def _hold_run(root, entered, release):
    with Workspace(root).exclusive("shared", "run"):
        entered.set()
        release.wait(15)


def test_cross_process_reservation_refused_before_queue(tmp_path, monkeypatch):
    import multiprocessing

    ws = Workspace(tmp_path)
    ws.create("shared")
    ctx = multiprocessing.get_context("spawn")
    entered, release = ctx.Event(), ctx.Event()
    worker = ctx.Process(target=_hold_run, args=(tmp_path, entered, release))
    calls = []
    monkeypatch.setattr(
        ws,
        "tools",
        lambda job: SimpleNamespace(run_pipeline=lambda: calls.append(job) or {"ok": True}),
    )
    runner = Runner(ws)
    worker.start()
    try:
        assert entered.wait(10)
        assert not runner.start("shared", "watch")
    finally:
        release.set()
        worker.join(20)
    assert worker.exitcode == 0 and not calls
    assert runner.start("shared", "manual", wait=True)
    assert calls == ["shared"]


def _exit_during_run(root):
    import os

    ws = Workspace(root)
    ws.tools = lambda job: SimpleNamespace(run_pipeline=lambda: os._exit(73))
    assert Runner(ws).start("shared", "interrupted", wait=True)


def test_worker_restart_allows_same_job_after_interrupted_run(tmp_path, monkeypatch):
    import multiprocessing

    Workspace(tmp_path).create("shared")
    worker = multiprocessing.get_context("spawn").Process(target=_exit_during_run, args=(tmp_path,))
    worker.start()
    try:
        worker.join(20)
        assert worker.exitcode == 73
    finally:
        if worker.is_alive():
            worker.terminate()
            worker.join(5)

    ws = Workspace(tmp_path)
    monkeypatch.setattr(ws, "tools", lambda job: SimpleNamespace(run_pipeline=lambda: {"ok": True}))
    runner = Runner(ws)
    assert runner.start("shared", "retry", wait=True)
    events, _ = runner.snapshot_after("shared", -1)
    assert [event["kind"] for event in events] == ["run_started", "run_finished"]
    assert events[-1]["ok"] and not runner.busy("shared")


def test_provider_timeout_returns_error_and_next_chat_succeeds(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from httpx import ReadTimeout
    from test_api import job, reply

    from moyung_flow.api import create_app

    monkeypatch.setenv("MOYUNG_FLOW_LLM_TIMEOUT", "0.25")
    timeouts = []

    def completion(**kwargs):
        timeouts.append(kwargs["timeout"])
        # The first turn tries streaming, then falls back to non-streaming.
        if len(timeouts) <= 2:
            raise ReadTimeout("provider timed out")
        return reply("Recovered")

    with TestClient(create_app(tmp_path, completion=completion)) as client:
        job(client)
        path = "/api/jobs/j1/chat"
        failure = client.post(path, json={"message": "first"})
        assert failure.status_code == 200
        assert failure.json()["stopped"] == "error"
        assert "provider timed out" in failure.json()["reply"]
        retry = client.post(path, json={"message": "retry"})
        assert retry.status_code == 200
        assert retry.json()["stopped"] == "answer"
        assert retry.json()["reply"] == "Recovered"
    assert timeouts == [0.25, 0.25, 0.25]


def test_reservation_covers_metadata_callback(tmp_path, monkeypatch):
    ws = Workspace(tmp_path)
    ws.create("shared")
    monkeypatch.setattr(ws, "tools", lambda job: SimpleNamespace(run_pipeline=lambda: {"ok": True}))
    runner = Runner(ws)
    seen = []

    def finish(result):
        seen.append((runner.busy("shared"), Runner(ws).start("shared", "watch", wait=True)))

    runner.start("shared", "manual", on_done=finish, wait=True)
    assert seen == [(True, False)] and not runner.busy("shared")


def test_metadata_replacement_retries_only_sharing_errors(tmp_path, monkeypatch):
    from pathlib import Path

    ws = Workspace(tmp_path)
    ws.create("shared")
    original = Path.replace
    tries = []

    def replace(path, target):
        tries.append(path)
        if len(tries) == 1:
            raise PermissionError("sharing violation")
        return original(path, target)

    monkeypatch.setattr(Path, "replace", replace)
    ws.update_meta("shared", lambda m: {**m, "title": "updated"})
    assert ws.read_meta("shared")["title"] == "updated" and len(tries) == 2
