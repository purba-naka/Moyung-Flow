import json
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import wraps

import pytest
from test_api import CSV, SPEC, Script, call, reply
from test_audit_agent import completed, decision

from moyung_flow.agent import Agent
from moyung_flow.proposals import Staged
from moyung_flow.workspace import Workspace


@pytest.fixture
def project(tmp_path):
    ws = Workspace(tmp_path)
    ws.create("job")
    tools = ws.tools("job")
    tools.add_file(ws.save_upload("job", "sales.csv", CSV), "sales.csv", "sales")
    assert tools.save_spec(json.dumps(SPEC))["version"] == 1
    return ws, tools


def test_skip_discarded_brief(project, monkeypatch):
    _, tools = project
    monkeypatch.setenv("MOYUNG_FLOW_BRIEF", "1")
    agent = Agent(tools, "m", Script(completed(decision())), optimized=True, plan_first=False)
    monkeypatch.setattr(agent, "_brief", lambda: pytest.fail("unused brief"))
    assert agent.turn([], "Buat cek semua tabel").proposal


def test_shared_across_roles_not_turns(project, monkeypatch):
    _, tools = project
    calls = []
    original = tools.workbook_map

    @wraps(original)
    def count(*args, **kwargs):
        calls.append(1)
        return original(*args, **kwargs)

    monkeypatch.setattr(tools, "workbook_map", count)
    lookup = reply(calls=[call("workbook_map", {"file": "F1"})])
    script = Script(
        lookup,
        reply(calls=[call("spawn_subagent", {"role": "explorer", "task": "map"})]),
        lookup,
        reply("ok"),
        reply("done"),
        lookup,
        reply("done"),
    )
    agent = Agent(tools, "m", script, shared_reads=True)
    first = agent.turn([], "inspect")
    assert first.read_stats == {"executed": 1, "reused": 1, "joined": 0}
    assert len(calls) == 1 and len([t for t in first.trace if t["tool"] == "workbook_map"]) == 2
    assert agent.turn([], "inspect").read_stats["executed"] == 1 and len(calls) == 2


def test_changed_content_same_size(project):
    from moyung_flow.turn_reads import TurnReads

    _, tools = project
    reads = TurnReads(Staged(tools), lambda: False)
    fetch = reads.wrap("workbook_map", tools.workbook_map)
    assert "text" in fetch("F1")
    tools.provider.open(tools.job.state.files[0].id).write_bytes(CSV.replace(b"pen", b"pin"))
    assert "error" in fetch(file="F1")


def test_draft_version_and_external_change(project):
    from moyung_flow.turn_reads import TurnReads

    ws, tools = project
    staged = Staged(tools)
    reads = TurnReads(staged, lambda: False)
    fetch = reads.wrap("get_spec", staged.wrap("get_spec", tools.get_spec))
    before = fetch()
    assert fetch(version=0) == before and reads.stats["reused"] == 1
    assert staged.propose_missing_checks(1)["proposed"]
    assert fetch()["proposed"] and fetch(1) == before
    other = ws.tools("job")
    other.save_spec(json.dumps({**SPEC, "checks": {}}), "manual")
    assert "error" in fetch()


@pytest.mark.parametrize(
    "bad",
    [
        {"error": "oops"},
        {"text": "x", "truncated": True},
        {"text": "x", "next_offset": 2},
        {"text": "x", "ok": False},
        {},
    ],
)
def test_partial_and_argument_isolation(project, bad):
    from moyung_flow.turn_reads import TurnReads

    _, tools = project
    reads = TurnReads(Staged(tools), lambda: False)
    calls = []

    def profile(file, ref, depth="quick", offset=0):
        calls.append(1)
        return bad if len(calls) == 1 else {"text": depth, "nested": [offset]}

    fn = reads.wrap("profile_region", profile)
    assert fn("F1", "F1") == bad
    fn("F1", "F1")["nested"].clear()
    assert fn(file="F1", ref="F1", offset=0)["nested"] == [0]
    assert fn("F1", "F1", depth="full")["text"] == "full"
    assert fn("F1", "F1", offset=2)["nested"] == [2]
    assert len(calls) == 4
    for name in (
        "edit_spec",
        "request_run",
        "ask_human",
        "validate_spec",
        "spawn_subagent",
        "save_spec",
    ):
        assert reads.wrap(name, profile) is profile


def test_single_flight_and_cancel(project):
    from moyung_flow.turn_reads import TurnReads

    _, tools = project
    start = threading.Event()
    release = threading.Event()
    cancel = threading.Event()
    reads = TurnReads(Staged(tools), cancel.is_set)

    def slow():
        start.set()
        assert release.wait(3)
        return {"text": "result"}

    fn = reads.wrap("list_files", slow)
    with ThreadPoolExecutor(2) as pool:
        owner = pool.submit(fn)
        assert start.wait(1)
        waiter = pool.submit(fn)
        try:
            for _ in range(100):
                if reads.stats["joined"]:
                    break
                cancel.wait(0.01)
            assert reads.stats["joined"] == 1
            cancel.set()
            assert "error" in waiter.result(1)
        finally:
            release.set()
        assert "error" in owner.result(1)


@pytest.mark.parametrize("mode", ["success", "raise", "change"])
def test_waiter_rechecks_after_owner(project, mode):
    from moyung_flow.turn_reads import TurnReads

    _, tools = project
    staged = Staged(tools)
    reads = TurnReads(staged, lambda: False)
    calls = []
    start = threading.Event()
    release = threading.Event()

    def slow():
        calls.append(1)
        if len(calls) == 1:
            start.set()
            assert release.wait(3)
            if mode == "raise":
                raise ValueError("retry")
            if mode == "change":
                staged.working = "changed"
        return {"text": "ready"}

    fn = reads.wrap("get_spec", slow)
    with ThreadPoolExecutor(2) as pool:
        owner = pool.submit(fn)
        assert start.wait(1)
        waiter = pool.submit(fn)
        try:
            for _ in range(100):
                if reads.stats["joined"]:
                    break
                release.wait(0.01)
            assert reads.stats["joined"] == 1
        finally:
            release.set()
        if mode == "change":
            assert "error" in owner.result() and "error" in waiter.result()
        else:
            if mode == "raise":
                with pytest.raises(ValueError):
                    owner.result()
            else:
                assert owner.result() == {"text": "ready"}
            assert waiter.result() == {"text": "ready"}
        assert len(calls) == (2 if mode == "raise" else 1)


def test_brief_reuse_preserves_permissions(project, monkeypatch):
    _, tools = project
    monkeypatch.setenv("MOYUNG_FLOW_BRIEF", "1")
    script = Script(reply(calls=[call("list_files", {})]), reply("ok"))
    agent = Agent(tools, "m", script, shared_reads=True)
    result = agent.turn([], "List files")
    assert result.read_stats["reused"] == 1 and "sales.csv" in result.trace[0]["result"]
    assert agent._reads is None
    script.replies = [reply("none")]
    assert not agent.turn([], "without tools").read_stats
    assert "tools" not in script.sent[-1]


def test_tool_contract_and_unshared_fallback(project):
    from moyung_flow.turn_reads import TurnReads

    _, tools = project
    reads = TurnReads(Staged(tools), lambda: False)
    fetch = reads.wrap("workbook_map", tools.workbook_map)
    assert "error" in fetch() and "error" in fetch("missing")
    assert fetch("F1", limit=True) == tools.workbook_map("F1", limit=True)
    assert reads.stats["executed"] == 0


@pytest.mark.parametrize(
    "task", ["Read-only inspection", "Hanya baca spec", "Inspect without tools"]
)
def test_specialist_can_only_narrow_scope(project, task):
    _, tools = project
    script = Script(
        reply(calls=[call("spawn_subagent", {"role": "builder", "task": task})]),
        reply(calls=[call("get_spec", {}), call("edit_spec", {"patch_json": "{}"}, "edit")]),
        reply("done"),
    )
    turn = Agent(tools, "m", script).turn([], "Periksa proyek")
    assert "edit_spec" not in {s["function"]["name"] for s in script.sent[1].get("tools", [])}
    assert turn.stopped == "error" and not turn.proposal
    assert [entry["tool"] for entry in turn.trace] == ["spawn_subagent"]


@pytest.mark.parametrize(
    "request_text", ["Apa kondisi filter big?", "Susun pemeriksaan semua tabel"]
)
def test_grounded_mixed_batch_rejected(project, request_text):
    _, tools = project
    script = Script(
        reply(calls=[call("get_spec", {}), call("request_run", {"reason": "go"}, "run")]),
        reply("ok"),
    )
    turn = Agent(tools, "m", script).turn([], request_text)
    assert not turn.trace and turn.stopped == "error" and not turn.run_request


@pytest.mark.parametrize(
    "prompt,tool,expected",
    [
        ("Apa kondisi filter big?", "get_spec", "Qty"),
        ("Apa input output?", "get_spec", "big"),
        ("Sebutkan nama CSV dan kolom F1", "workbook_map", "Item"),
    ],
)
def test_minimal_evidence_plan(project, monkeypatch, prompt, tool, expected):
    _, tools = project
    monkeypatch.setenv("MOYUNG_FLOW_BRIEF", "1")
    monkeypatch.setattr(tools, "node_catalog", lambda: pytest.fail("unrelated catalog"))
    if tool == "get_spec":
        monkeypatch.setattr(tools, "workbook_map", lambda *a, **kw: pytest.fail("unrelated map"))
    script = Script(
        reply(calls=[call(tool, {} if tool == "get_spec" else {"file": "F1"})]), reply("answer")
    )
    result = Agent(tools, "m", script, focused_reads=True, plan_first=False).turn([], prompt)
    assert {s["function"]["name"] for s in script.sent[0]["tools"]} == {tool}
    assert expected in result.reply and result.grounded
    if tool == "workbook_map":
        prompt_text = script.sent[0]["messages"][0]["content"]
        assert "F1 is a registered file ID" in prompt_text and "sales.csv" not in prompt_text


def test_explicit_delegation_keeps_orchestrator(project):
    _, tools = project
    script = Script(reply(""))
    Agent(tools, "m", script, focused_reads=True).turn(
        [], "Delegasikan ke Builder: apa kondisi filter big?"
    )
    assert "spawn_subagent" in {s["function"]["name"] for s in script.sent[0]["tools"]}


@pytest.mark.parametrize("mode", ["stale", "partial", "missing"])
def test_focused_rejects_unconfirmed_facts(project, monkeypatch, mode):
    ws, tools = project
    prompt = "Apa kondisi filter big pada spec tersimpan?"
    if mode == "missing":
        prompt = "Apa kondisi filter unknown?"
    if mode == "partial":
        original = tools.get_spec

        @wraps(original)
        def partial(version=0):
            return {**original(version), "truncated": True}

        monkeypatch.setattr(tools, "get_spec", partial)

    def send(**kwargs):
        if len(kwargs["messages"]) == 2:
            return reply(calls=[call("get_spec", {})])
        if mode == "stale":
            ws.tools("job").save_spec(json.dumps({**SPEC, "checks": {}}), "changed")
        return reply("ok")

    turn = Agent(tools, "m", send, focused_reads=True, plan_first=False).turn([], prompt)
    assert turn.stopped == "error" and not turn.grounded


@pytest.mark.parametrize("mode", ["history", "context", "planning", "mixed"])
def test_focused_fallback(project, mode):
    _, tools = project
    script = Script(reply(""))
    prompt = (
        "Apa kondisi filter big?"
        if mode != "mixed"
        else "Apa kondisi filter big dan tampilkan semua kolom?"
    )
    history = [{"role": "user", "content": "previous"}] if mode == "history" else []
    Agent(tools, "m", script, focused_reads=True, plan_first=mode == "planning").turn(
        history, prompt, "selection" if mode == "context" else ""
    )
    assert "spawn_subagent" in {s["function"]["name"] for s in script.sent[0]["tools"]}


def test_focused_file_changed_before_final(project):
    _, tools = project

    def send(**kwargs):
        if len(kwargs["messages"]) == 2:
            return reply(calls=[call("workbook_map", {"file": "F1"})])
        tools.provider.open(tools.job.state.files[0].id).write_bytes(CSV.replace(b"pen", b"pin"))
        return reply("ok")

    result = Agent(tools, "m", send, focused_reads=True, plan_first=False).turn(
        [], "Show CSV filename and columns for F1"
    )
    assert result.stopped == "error" and not result.grounded


@pytest.mark.parametrize(
    "prompt,tool,args",
    [
        ("Apa kondisi filter big?", "get_spec", {"version": 1}),
        ("Sebutkan nama CSV dan kolom F1", "workbook_map", {"file": "F2"}),
        ("Show CSV filename and columns for F1", "workbook_map", {"file": "F1", "offset": 2}),
    ],
)
def test_focused_rejects_mismatched_reference_before_read(project, prompt, tool, args):
    _, tools = project
    script = Script(reply(calls=[call(tool, args)]))
    turn = Agent(tools, "m", script, focused_reads=True, plan_first=False).turn([], prompt)
    assert turn.stopped == "error" and not turn.trace
