from __future__ import annotations

import threading
import time
from types import SimpleNamespace as NS

from moyung_flow.runner import Runner
from moyung_flow.workspace import Workspace


class FakeWs:
    def __init__(self, run):
        self.run = run

    def tools(self, job_id):
        return NS(run_pipeline=self.run)


def until(pred, timeout=5.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if pred():
            return
        time.sleep(0.01)
    raise AssertionError("condition not reached")


def test_second_start_while_busy_is_refused_and_jobs_are_independent():
    gate = threading.Event()

    def run():
        gate.wait(5)
        return {"ok": True, "text": "done"}

    r = Runner(FakeWs(run))
    assert r.start("a", "me") is True
    assert r.busy("a") and not r.busy("b")
    assert r.start("a", "me") is False
    assert r.start("b", "me") is True
    gate.set()
    until(lambda: not r.busy("a") and not r.busy("b"))
    assert r.start("a", "me", wait=True) is True and not r.busy("a")


def test_events_record_start_and_finish_with_on_done():
    done = []
    r = Runner(FakeWs(lambda: {"ok": True, "text": "t" * 5000}))
    r.start("a", "alice", on_done=done.append, wait=True)
    events = r.events_after("a", -1, timeout=0)
    assert [e["kind"] for e in events] == ["run_started", "run_finished"]
    assert events[0]["by"] == "alice"
    assert events[1]["ok"] is True and len(events[1]["text"]) == 500
    assert done == [{"ok": True, "text": "t" * 5000}]


def test_on_released_runs_after_the_job_is_free_even_when_on_done_raises(monkeypatch):
    monkeypatch.setattr(threading, "excepthook", lambda args: None)
    seen = []
    r = Runner(FakeWs(lambda: {"ok": True}))

    def on_done(_):
        seen.append(("done", r.busy("a")))
        raise RuntimeError("meta gone")

    r.start(
        "a",
        "me",
        on_done=on_done,
        on_released=lambda: seen.append(("free", r.busy("a"))),
        wait=True,
    )
    assert seen == [("done", True), ("free", False)]


def test_a_refused_run_reports_its_error_text():
    r = Runner(FakeWs(lambda: {"error": "needs approval"}))
    r.start("a", "me", wait=True)
    fin = r.events_after("a", 0, timeout=0)[-1]
    assert fin["ok"] is False and fin["text"] == "needs approval"


def test_a_raising_run_becomes_an_internal_error_event_and_frees_the_job():
    def boom():
        raise RuntimeError("disk gone")

    done = []
    r = Runner(FakeWs(boom))
    r.start("a", "me", on_done=done.append, wait=True)
    fin = r.events_after("a", 0, timeout=0)[-1]
    assert fin["kind"] == "run_finished" and fin["ok"] is False
    assert fin["text"] == "internal error: RuntimeError: disk gone"
    assert done == [{"error": "internal error: RuntimeError: disk gone"}]
    assert not r.busy("a")


def test_real_workspace_run_without_spec_is_refused(tmp_path):
    ws = Workspace(tmp_path)
    ws.create("j1")
    r = Runner(ws)
    out = []
    r.start("j1", "me", on_done=out.append, wait=True)
    assert "error" in out[0]


def test_events_after_returns_empty_on_timeout_and_filters_by_seq():
    r = Runner(FakeWs(None))
    t0 = time.monotonic()
    assert r.events_after("a", -1, timeout=0.05) == []
    assert time.monotonic() - t0 >= 0.04
    for i in range(3):
        r.emit("a", "x", i=i)
    assert [e["seq"] for e in r.events_after("a", 0, timeout=0)] == [1, 2]
    assert r.events_after("a", 2, timeout=0) == []
    assert r.events_after("other", -1, timeout=0) == []


def test_events_after_wakes_when_an_event_arrives():
    r = Runner(FakeWs(None))
    threading.Timer(0.05, lambda: r.emit("a", "late")).start()
    got = r.events_after("a", -1, timeout=5)
    assert [e["kind"] for e in got] == ["late"]


def test_events_are_capped_at_500():
    r = Runner(FakeWs(None))
    for _ in range(600):
        r.emit("a", "x")
    assert len(r.events_after("a", -1, timeout=0)) == 500


def test_event_seq_stays_monotonic_past_the_cap():
    r = Runner(FakeWs(None))
    for _ in range(510):
        r.emit("a", "x")
    seqs = [e["seq"] for e in r.events_after("a", -1, timeout=0)]
    assert seqs == sorted(set(seqs)) and seqs[-1] == 509
    r.emit("a", "new")
    assert [e["kind"] for e in r.events_after("a", 509, timeout=0)] == ["new"]


def test_third_run_queued(monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_MAX_RUNS", "2")
    gate = threading.Event()
    r = Runner(FakeWs(lambda: gate.wait(5) and {"ok": True}))
    for j in "abc":
        assert r.start(j, "u")
    until(lambda: any(e["kind"] == "run_queued" for e in r.snapshot_after("c", -1)[0]))
    assert [e["kind"] for e in r.snapshot_after("c", -1)[0]] == ["run_queued"]
    gate.set()
    until(lambda: not r.busy("c"))
    assert [e["kind"] for e in r.snapshot_after("c", -1)[0]][-2:] == ["run_started", "run_finished"]


def test_snapshot_after_bisects_and_flags_a_gap():
    r = Runner(FakeWs(dict))
    for i in range(520):
        r.emit("a", "x", i=i)
    batch, gap = r.snapshot_after("a", 515)
    assert [e["seq"] for e in batch] == [516, 517, 518, 519] and not gap
    batch, gap = r.snapshot_after("a", 10)  # window starts at 20
    assert batch[0]["seq"] == 20 and gap
    assert r.snapshot_after("a", -1)[1] is False  # a fresh consumer is not "behind"
    assert r.snapshot_after("a", 519) == ([], False)


def test_drop_forgets_events_and_wakes_waiters():
    import asyncio

    async def go():
        r = Runner(FakeWs(dict))
        loop, ev = asyncio.get_running_loop(), asyncio.Event()
        r.subscribe("a", loop, ev)
        threading.Thread(target=lambda: r.emit("a", "x")).start()
        await asyncio.wait_for(ev.wait(), 2)
        ev.clear()
        r.drop("a")
        await asyncio.wait_for(ev.wait(), 2)
        assert r.snapshot_after("a", -1) == ([], False)
        assert r._waiters == {} and r._next_seq == {}

    asyncio.run(go())


def test_events_carry_changed_and_vtoken_hints(tmp_path):
    from moyung_flow.runner import Runner
    from moyung_flow.workspace import Workspace

    r = Runner(Workspace(tmp_path / "home"))
    r.hints = lambda job_id: {"vtoken": "t1"}
    r.emit("j", "approved", checkpoint="x")
    r.emit("j", "run_started")
    ev, _ = r.snapshot_after("j", -1)
    assert ev[0]["changed"] == ["job", "gates"] and ev[0]["vtoken"] == "t1"
    assert "changed" not in ev[1]
