"""W3-13/14/16/17/18: step events, prompt caching, bounded histories, watcher stat skip, breaker."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from test_api import CSV, Script, call, reply

from moyung_flow import watch
from moyung_flow.agent import Agent, with_cache_control
from moyung_flow.api import create_app
from moyung_flow.breaker import Breaker
from moyung_flow.watch import Watcher, scan_once
from moyung_flow.workspace import Workspace


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_MODEL", "openai/x")

    def build(script=None):
        c = TestClient(create_app(tmp_path / "home", completion=script))
        c.post("/api/jobs", json={"id": "j1", "title": "T"})
        return c

    return build


# W3-13


def _tools(tmp_path):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    return ws.tools("j1")


def test_agent_emits_step_and_text_events(tmp_path):
    events = []

    script = Script(reply("thinking", [call("nope", {})]), reply("done"))
    turn = Agent(
        _tools(tmp_path), "openai/x", script, on_event=lambda k, d: events.append((k, d))
    ).turn([], "hi")
    assert turn.reply == "done"
    kinds = [k for k, _ in events]
    assert kinds[0] == "agent_step" and "agent_text" in kinds
    assert any(d.get("tool") == "nope" for _, d in events)
    assert events[0][1]["step"] == 1


def test_a_broken_event_sink_does_not_break_the_turn(tmp_path):
    def boom(kind, data):
        raise RuntimeError("x")

    turn = Agent(_tools(tmp_path), "openai/x", Script(reply("ok")), on_event=boom).turn([], "hi")
    assert turn.reply == "ok"


def test_chat_publishes_agent_events_on_the_runner_bus(client):
    c = client(Script(reply("ok")))
    c.post("/api/jobs/j1/chat", json={"message": "hi"})
    kinds = [e["kind"] for e in c.app.state.runner.snapshot_after("j1", -1)[0]]
    assert "agent_step" in kinds and kinds[-1] == "agent_turn"


# W3-14

TOOLS = [{"type": "function", "function": {"name": n}} for n in ("a", "b", "c")]


def _count(messages, tools):
    n = sum(
        1
        for m in messages
        if isinstance(m["content"], list)
        for b in m["content"]
        if "cache_control" in b
    )
    return n + sum(1 for t in tools if "cache_control" in t)


def test_cache_control_marks_system_last_tool_and_rolling_messages():
    convo = [{"role": "system", "content": "sys"}]
    for i in range(6):
        convo += [{"role": "user", "content": f"u{i}"}, {"role": "assistant", "content": "a"}]
    before = json.dumps([convo, TOOLS])
    msgs, tools = with_cache_control("anthropic/claude-x", convo, TOOLS)
    assert json.dumps([convo, TOOLS]) == before  # inputs untouched
    assert _count(msgs, tools) <= 4 == _count(msgs, tools)
    assert "cache_control" in tools[-1] and "cache_control" not in tools[0]
    assert [t["function"]["name"] for t in tools] == ["a", "b", "c"]
    assert msgs[0]["content"][0]["cache_control"] == {"type": "ephemeral"}
    assert "cache_control" in msgs[-2]["content"][0]  # last user message


def test_no_cache_control_for_other_models():
    convo = [{"role": "system", "content": "s"}, {"role": "user", "content": "u"}]
    msgs, tools = with_cache_control("openai/gpt", convo, TOOLS)
    assert msgs is convo and tools is TOOLS


def test_agent_tool_order_is_stable_across_steps(tmp_path):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    script = Script(reply("", [call("list_files", {})]), reply("ok"))
    Agent(ws.tools("j1"), "anthropic/claude-x", script).turn([], "hi")
    names = [[t["function"]["name"] for t in kw["tools"]] for kw in script.sent]
    assert names[0] == names[1] and len(names[0]) > 1
    assert all(_count(kw["messages"], kw["tools"]) <= 4 for kw in script.sent)


# W3-17


@pytest.fixture
def drop(tmp_path):
    d = tmp_path / "drop"
    d.mkdir()
    return d


def _watch(ws, folder):
    ws.update_meta(
        "j1",
        lambda m: {**m, "watch": {"folder": str(folder), "role": "sales", "extensions": []}},
    )


def test_unchanged_folder_is_not_rehashed(tmp_path, drop):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    (drop / "a.csv").write_bytes(CSV)
    (drop / "b.txt").write_bytes(b"x")
    _watch(ws, drop)
    events = []
    scan_once(ws, "j1", lambda *a, **k: events.append((a, k)))
    watch.sha_count = 0
    for _ in range(3):
        assert scan_once(ws, "j1", lambda *a, **k: events.append((a, k))) == []
    assert watch.sha_count == 0
    assert events[-1][0][1] == "scan" and events[-1][1]["hashed"] == 0
    assert events[0][1]["new"] == 1 and events[0][1]["changed"] == ["job", "gates"]


def test_changed_file_is_hashed_again(tmp_path, drop):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    (drop / "b.txt").write_bytes(b"x")
    _watch(ws, drop)
    scan_once(ws, "j1")
    watch.sha_count = 0
    (drop / "b.txt").write_bytes(b"xyz")
    scan_once(ws, "j1")
    assert watch.sha_count == 1


def test_watcher_backs_off_a_failing_job_only(tmp_path, monkeypatch):
    ws = Workspace(tmp_path / "home")
    for j in ("a", "b"):
        ws.create(j)
    calls = []

    def fake(w, jid, emit=None):
        calls.append(jid)
        if jid == "a":
            raise RuntimeError("boom")
        return []

    monkeypatch.setattr(watch, "scan_once", fake)
    w = Watcher(ws, interval=10)
    w.tick(now=0)
    w.tick(now=5)  # a is backed off until 20
    w.tick(now=21)
    w.tick(now=30)  # second failure: backed off until 21 + 40
    assert calls.count("a") == 2 and calls.count("b") == 4


# W3-18


def test_breaker_opens_probes_and_closes():
    t = [0.0]
    b = Breaker(threshold=2, cooldown=10, clock=lambda: t[0])
    b.failure()
    assert b.allow() and b.snapshot()["state"] == "closed"
    b.failure()
    assert b.snapshot()["state"] == "open" and not b.allow() and b.blocked()
    assert b.retry_after() == 10
    t[0] = 11
    assert b.snapshot()["state"] == "half_open" and not b.blocked()
    assert b.allow() and not b.allow()  # one probe only
    b.failure()
    assert b.snapshot()["state"] == "open"
    t[0] = 25
    assert b.allow()
    b.success()
    assert b.snapshot() == {"state": "closed", "failures": 0, "threshold": 2, "cooldown_s": 10}


def test_breaker_probe_released_on_cancel():
    t = [0.0]
    b = Breaker(threshold=1, cooldown=1, clock=lambda: t[0])
    b.failure()
    t[0] = 2
    assert b.allow()
    b.release()
    assert b.allow()


def test_chat_fails_fast_with_503_while_open(client, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_LLM_BREAKER_FAILS", "2")

    def down(**kw):
        raise ConnectionError("provider down")

    c = client(down)
    assert c.get("/api/health").json()["llm"]["state"] == "closed"
    for _ in range(2):
        assert c.post("/api/jobs/j1/chat", json={"message": "x"}).json()["stopped"] == "error"
    assert c.get("/api/health").json()["llm"]["state"] == "open"
    r = c.post("/api/jobs/j1/chat", json={"message": "x"})
    assert r.status_code == 503 and "llm_unavailable" in r.json()["detail"]
    assert int(r.headers["retry-after"]) >= 1


# W3-16


def test_old_format_flow_json_still_loads_and_pages(client):
    c = client(Script(reply("a"), reply("b")))
    c.app.state.ws.update_meta(
        "j1",
        lambda m: {
            **m,
            "chat": [{"role": "user", "content": f"m{i}"} for i in range(50)],
            "scan_log": [{"file": f"f{i}"} for i in range(600)],
        },
    )
    assert len(c.get("/api/jobs/j1/chat").json()) == 50
    p = c.get("/api/jobs/j1/chat/page", params={"limit": 20}).json()
    assert [m["content"] for m in p["messages"]] == [f"m{i}" for i in range(30, 50)]
    assert p["total"] == 50 and p["next_before"] == 30
    p2 = c.get("/api/jobs/j1/chat/page", params={"limit": 40, "before": 30}).json()
    assert len(p2["messages"]) == 30 and p2["next_before"] is None
    log = c.get("/api/jobs/j1/scan-log", params={"limit": 5}).json()
    assert [e["file"] for e in log] == ["f599", "f598", "f597", "f596", "f595"]
    assert len(c.get("/api/jobs/j1/scan-log").json()) == 500


def test_runs_endpoint_pages_newest_first(client):
    c = client()
    assert c.get("/api/jobs/j1/runs").json() == {"runs": [], "total": 0, "next_before": None}
    assert c.get("/api/jobs/j1/runs", params={"limit": 0}).status_code == 422
