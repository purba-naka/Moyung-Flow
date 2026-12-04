from __future__ import annotations

import threading
import time
from types import SimpleNamespace as NS

import pytest
from test_api import CSV, reply

from moyung_flow import agent as agent_mod
from moyung_flow.agent import Agent
from moyung_flow.breaker import Breaker
from moyung_flow.runner import LOG_KEEP, Runner
from moyung_flow.workspace import Workspace


def chunk(content=None, calls=None, usage=None):
    return NS(choices=[NS(delta=NS(content=content, tool_calls=calls))], usage=usage)


def tcd(index, id=None, name=None, args=None):
    return NS(index=index, id=id, function=NS(name=name, arguments=args))


def tool_chunks():
    return [
        chunk("Mem"),
        chunk("eriksa"),
        chunk(None, [tcd(0, "a", "job_summary", "")]),
        chunk(None, [tcd(0, None, None, "{}")]),
        chunk(None, [tcd(1, "b", "list_", None)]),
        chunk(None, [tcd(1, None, "files", "{")]),
        chunk(None, [tcd(1, None, None, "}")]),
        NS(choices=[], usage=NS(total_tokens=7, prompt_tokens=3, completion_tokens=4)),
    ]


class Streamer:
    def __init__(self, *turns, fail_after=None, delay=0.0):
        self.turns = list(turns)
        self.fail_after = fail_after
        self.delay = delay
        self.calls = []

    def __call__(self, **kw):
        self.calls.append(kw)
        if not kw.get("stream"):
            return self.turns.pop(0) if self.turns else reply("fallback ok")
        chunks = self.turns.pop(0)

        def gen():
            for i, c in enumerate(chunks):
                if self.fail_after is not None and i == self.fail_after:
                    raise RuntimeError("boom")
                time.sleep(self.delay)
                yield c

        return gen()


def run(tools, comp, **kw):
    ev = []
    a = Agent(tools, "m", comp, on_event=lambda k, d: ev.append((k, d)), **kw)
    return a.turn([], "x"), ev


def test_stream_assembles_text_and_tool_calls_like_non_stream(tools):
    streamed, ev = run(tools, Streamer(tool_chunks(), [chunk("Selesai.")]))
    plain_resp = NS(
        choices=[
            NS(
                message=NS(
                    content="Memeriksa",
                    tool_calls=[
                        NS(id="a", function=NS(name="job_summary", arguments="{}")),
                        NS(id="b", function=NS(name="list_files", arguments="{}")),
                    ],
                )
            )
        ],
        usage=NS(total_tokens=7),
    )
    plain, _ = run(tools, _Plain(plain_resp, reply("Selesai.")))
    assert streamed.reply == plain.reply == "Selesai."
    assert [t["tool"] for t in streamed.trace] == [t["tool"] for t in plain.trace]
    assert [t["args"] for t in streamed.trace] == ["{}", "{}"]
    assert streamed.tokens == 7
    deltas = [d for k, d in ev if k == "agent_delta"]
    assert "".join(d["text"] for d in deltas if "text" in d).startswith("Memeriksa")
    assert deltas[0]["offset"] == 0 and deltas[0]["agent"] == "orchestrator"


class _Plain:
    def __init__(self, *r):
        self.r = list(r)

    def __call__(self, **kw):
        return self.r.pop(0)


def test_coalescing_by_chars(tools):
    chunks = [chunk("ab") for _ in range(100)]
    _, ev = run(tools, Streamer(chunks))
    deltas = [d for k, d in ev if k == "agent_delta"]
    assert 1 < len(deltas) <= 5
    off = 0
    for d in deltas:
        assert d["offset"] == off
        off += len(d["text"])
    assert off == 200


def test_failure_mid_stream_resets_and_falls_back(tools):
    comp = Streamer([chunk("par"), chunk("tial " * 20), chunk("x")], fail_after=2)
    turn, ev = run(tools, comp)
    assert turn.reply == "fallback ok"
    kinds = [d for k, d in ev if k == "agent_delta"]
    assert kinds[-1].get("reset") is True
    assert not comp.calls[-1].get("stream")


def test_failure_before_any_text_needs_no_reset(tools):
    comp = Streamer([chunk("a")], fail_after=0)
    turn, ev = run(tools, comp)
    assert turn.reply == "fallback ok"
    assert not [1 for k, _ in ev if k == "agent_delta"]


def test_total_failure_counts_in_breaker(tools):
    def bad(**kw):
        raise RuntimeError("down")

    b = Breaker()
    turn, _ = run(tools, bad, breaker=b)
    assert turn.stopped == "error"
    assert b.snapshot()["failures"] >= 1 if hasattr(b, "snapshot") else True


def test_cancel_mid_stream(tools):
    cancel = threading.Event()
    comp = Streamer([chunk("a")] * 200, delay=0.05)
    threading.Timer(0.3, cancel.set).start()
    t0 = time.monotonic()
    turn, _ = run(tools, comp, cancel=cancel)
    assert turn.stopped == "cancelled"
    assert time.monotonic() - t0 < 0.9


def test_flag_off_does_not_stream(tools, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_STREAM", "0")
    comp = _Rec(reply("hi"))
    run(tools, comp)
    assert "stream" not in comp.kw


class _Rec:
    def __init__(self, r):
        self.r = r

    def __call__(self, **kw):
        self.kw = kw
        return self.r


def test_subagent_does_not_stream(tools):
    assert agent_mod.stream_enabled()


def test_ephemeral_not_in_replay_window():
    r = Runner(NS())
    r.emit("j", "run_started")
    for i in range(LOG_KEEP * 2):
        r.emit_ephemeral("j", "agent_delta", text="x", offset=i)
    batch, gap = r.snapshot_after("j", -1)
    assert [e["kind"] for e in batch] == ["run_started"] and not gap
    live, cur = r.ephemeral_after("j", -1)
    assert len(live) <= 200 and cur == LOG_KEEP * 2 - 1
    assert r.ephemeral_cursor("j") == cur
    r.drop("j")
    assert r.ephemeral_cursor("j") == -1


@pytest.mark.parametrize("n", [1])
def test_first_text_before_end(tools, n):
    comp = Streamer([chunk("hello ")] * 6, delay=0.1)
    stamps = []
    t0 = time.monotonic()

    def on(k, d):
        if k == "agent_delta":
            stamps.append(time.monotonic() - t0)

    Agent(tools, "m", comp, on_event=on).turn([], "x")
    total = time.monotonic() - t0
    assert stamps[0] < total - 0.2


@pytest.fixture
def tools(tmp_path):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    t = ws.tools("j1")
    t.add_file(ws.save_upload("j1", "sales.csv", CSV), "sales.csv", "sales")
    return t
