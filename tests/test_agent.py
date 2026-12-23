from __future__ import annotations

import json
from types import SimpleNamespace as NS

import pytest
from test_api import CSV, SPEC, Script, call, reply

from moyung_flow.agent import NEVER_FOR_MODELS, SUBAGENT_TOOLS, Agent
from moyung_flow.workspace import Workspace

ROLES = sorted(SUBAGENT_TOOLS)


@pytest.fixture
def tools(tmp_path):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    t = ws.tools("j1")
    fid = ws.save_upload("j1", "sales.csv", CSV)
    t.add_file(fid, "sales.csv", "sales")
    return t


def names(sent):
    return {s["function"]["name"] for s in sent["tools"]}


def raw(name, arguments, cid="c1"):
    return NS(id=cid, function=NS(name=name, arguments=arguments))


def test_orchestrator_gets_every_moyung_tool_but_run_pipeline(tools):
    script = Script(reply("hi"))
    Agent(tools, "m", script).turn([], "x")
    expected = {f.__name__ for f in tools.agent_tools()} - NEVER_FOR_MODELS
    assert names(script.sent[0]) == expected | {"request_run", "spawn_subagent"}
    assert "run_pipeline" not in names(script.sent[0])


@pytest.mark.parametrize("role", ROLES)
def test_each_subagent_gets_exactly_its_tools_and_never_run_spawn_or_ask(tools, role):
    script = Script(
        reply(calls=[call("spawn_subagent", {"role": role, "task": "t"})]),
        reply(
            calls=[
                call("run_pipeline", {}, "s1"),
                call("spawn_subagent", {"role": "explorer", "task": "x"}, "s2"),
                call("ask_human", {"kind": "clarify", "question": "q"}, "s3"),
                call("request_run", {"reason": "r"}, "s4"),
            ]
        ),
        reply("summary"),
        reply("done"),
    )
    turn = Agent(tools, "m", script).turn([], "go")
    sub = names(script.sent[1])
    assert sub == set(SUBAGENT_TOOLS[role])
    assert not sub & {"run_pipeline", "spawn_subagent", "ask_human", "request_run"}
    sub_trace = [t for t in turn.trace if t["agent"] == f"sub:{role}"]
    assert len(sub_trace) == 4 and all("unknown tool" in t["result"] for t in sub_trace)
    assert tools.job.state.hitl.pending == [] and tools.job.state.runs == []
    assert script.sent[1]["messages"][0]["content"].startswith(f"You are a {role} sub-agent")
    assert script.sent[1]["messages"][1] == {"role": "user", "content": "t"}
    assert turn.stopped == "answer" and turn.reply == "done" and turn.run_request is None


def test_subagent_tool_names_all_exist_in_moyung(tools):
    available = {f.__name__ for f in tools.agent_tools()}
    for role in ROLES:
        assert set(SUBAGENT_TOOLS[role]) <= available
        assert not set(SUBAGENT_TOOLS[role]) & NEVER_FOR_MODELS


def test_subagent_summary_and_tokens_flow_back(tools):
    script = Script(
        reply(calls=[call("spawn_subagent", {"role": "loader", "task": "plan"})]),
        reply("loader summary"),
        reply("ok"),
    )
    turn = Agent(tools, "m", script).turn([], "go")
    tool_msg = script.sent[2]["messages"][-1]
    assert tool_msg["role"] == "tool"
    assert json.loads(tool_msg["content"]) == {"text": "loader summary", "stopped": "answer"}
    assert turn.tokens == 30


def test_empty_subagent_reply_is_reported_as_no_summary(tools):
    script = Script(
        reply(calls=[call("spawn_subagent", {"role": "loader", "task": "plan"})]),
        reply(""),
        reply("ok"),
    )
    Agent(tools, "m", script).turn([], "go")
    assert "(no summary)" in script.sent[2]["messages"][-1]["content"]


def test_max_parallel_limits_spawns_per_turn(tools):
    spawns = [
        call("spawn_subagent", {"role": "loader", "task": f"t{i}"}, f"c{i}") for i in range(3)
    ]
    script = Script(reply(calls=spawns), reply("a"), reply("b"), reply("end"))
    turn = Agent(tools, "m", script, max_parallel=2).turn([], "go")
    results = [t["result"] for t in turn.trace if t["tool"] == "spawn_subagent"]
    assert results[:2] == ["a", "b"] and "at most 2 sub-agents" in results[2]
    assert len(script.sent) == 4


def test_spawn_counter_resets_on_each_turn(tools):
    agent = Agent(
        tools,
        "m",
        Script(
            reply(calls=[call("spawn_subagent", {"role": "loader", "task": "t"})]),
            reply("s1"),
            reply("e1"),
            reply(calls=[call("spawn_subagent", {"role": "loader", "task": "t"})]),
            reply("s2"),
            reply("e2"),
        ),
        max_parallel=1,
    )
    agent.turn([], "a")
    second = agent.turn([], "b")
    assert [t["result"] for t in second.trace if t["tool"] == "spawn_subagent"] == ["s2"]


def test_spawn_with_an_unknown_role_is_a_tool_error_not_a_crash(tools):
    script = Script(
        reply(calls=[call("spawn_subagent", {"role": "admin", "task": "t"})]),
        reply("end"),
    )
    turn = Agent(tools, "m", script).turn([], "go")
    assert "error" in json.loads(script.sent[1]["messages"][-1]["content"])
    assert turn.stopped == "answer"


def test_token_budget_stops_the_turn(tools):
    loop = Script(*[reply(calls=[call("list_files", {}, f"c{i}")]) for i in range(5)])
    turn = Agent(tools, "m", loop, token_budget=15).turn([], "x")
    assert turn.stopped == "max_steps" and "token budget" in turn.reply
    assert len(loop.sent) == 2 and turn.tokens == 20


def test_missing_usage_counts_zero_tokens(tools):
    resp = NS(choices=[NS(message=NS(content="hi", tool_calls=None))])
    turn = Agent(tools, "m", Script(resp)).turn([], "x")
    assert turn.tokens == 0 and turn.reply == "hi" and turn.stopped == "answer"


def test_none_content_becomes_empty_reply(tools):
    resp = NS(choices=[NS(message=NS(content=None, tool_calls=[]))], usage=None)
    assert Agent(tools, "m", Script(resp)).turn([], "x").reply == ""


@pytest.mark.parametrize(
    ("arguments", "fragment"),
    [
        ("{not json", "arguments are not JSON"),
        ("[1, 2]", "arguments must be a JSON object"),
        ('"text"', "arguments must be a JSON object"),
        ("null", "arguments must be a JSON object"),
        ('{"nope": 1}', "unexpected keyword argument 'nope'"),
        ("", None),
    ],
)
def test_bad_arguments_become_tool_errors(tools, arguments, fragment):
    script = Script(reply(calls=[raw("list_files", arguments)]), reply("end"))
    turn = Agent(tools, "m", script).turn([], "x")
    content = json.loads(script.sent[1]["messages"][-1]["content"])
    if fragment is None:
        assert "error" not in content
    else:
        assert fragment in content["error"] and fragment in turn.trace[0]["result"]
    assert turn.stopped == "answer"


def test_none_arguments_are_treated_as_empty(tools):
    script = Script(reply(calls=[raw("list_files", None)]), reply("end"))
    assert Agent(tools, "m", script).turn([], "x").stopped == "answer"


def test_unknown_tool_is_an_error_result(tools):
    script = Script(reply(calls=[call("rm_rf", {})]), reply("end"))
    turn = Agent(tools, "m", script).turn([], "x")
    assert turn.trace[0]["result"] == "unknown tool 'rm_rf'"


def test_a_raising_llm_stops_with_error(tools):
    def boom(**_):
        raise ConnectionError("down")

    turn = Agent(tools, "m", boom).turn([], "x")
    assert turn.stopped == "error" and turn.reply == "LLM call failed: ConnectionError: down"


def test_llm_failure_after_a_tool_keeps_the_trace(tools):
    replies = iter([reply(calls=[call("list_files", {})])])

    def flaky(**_):
        return next(replies)

    turn = Agent(tools, "m", flaky).turn([], "x")
    assert turn.stopped == "error" and "StopIteration" in turn.reply
    assert [t["tool"] for t in turn.trace] == ["list_files"]


def test_trace_truncates_args_result_and_tool_message(tools):
    long_name = "x" * 30000
    long_args = json.dumps({"pad": "y" * 5000})
    script = Script(
        reply(calls=[raw(long_name, "{}", "a"), raw("list_files", long_args, "b")]),
        reply("end"),
    )
    turn = Agent(tools, "m", script).turn([], "x")
    first, second = turn.trace
    assert first["agent"] == "orchestrator" and len(first["result"]) == 400
    assert len(second["args"]) == 2000 and second["args"] == long_args[:2000]
    tool_msgs = [m for m in script.sent[1]["messages"] if m["role"] == "tool"]
    assert len(tool_msgs[0]["content"]) == 24000
    assert [m["tool_call_id"] for m in tool_msgs] == ["a", "b"]
    assert {"at", "tool", "args", "result", "agent"} == set(first)


def test_assistant_tool_calls_are_echoed_back(tools):
    script = Script(reply("thinking", [call("list_files", {}, "id9")]), reply("end"))
    Agent(tools, "m", script).turn([], "x")
    assistant = script.sent[1]["messages"][2]
    assert assistant["role"] == "assistant" and assistant["content"] == "thinking"
    assert assistant["tool_calls"] == [
        {"id": "id9", "type": "function", "function": {"name": "list_files", "arguments": "{}"}}
    ]


def test_request_run_records_spec_version_and_stops(tools):
    tools.save_spec(json.dumps(SPEC), "v1")
    tools.save_spec(json.dumps({**SPEC, "checks": {}}), "v2")
    script = Script(reply("asking", [call("request_run", {"reason": "check"})]))
    turn = Agent(tools, "m", script).turn([], "x")
    assert turn.stopped == "request_run" and turn.reply == "asking"
    assert turn.run_request["spec_version"] == 2 and turn.run_request["reason"] == "check"
    assert "at" in turn.run_request


def test_request_run_without_a_spec_has_no_version(tools):
    script = Script(reply(calls=[call("request_run", {"reason": "r"})]))
    assert Agent(tools, "m", script).turn([], "x").run_request["spec_version"] is None


def test_last_of_several_run_requests_wins(tools):
    script = Script(
        reply(
            calls=[
                call("request_run", {"reason": "a"}, "1"),
                call("request_run", {"reason": "b"}, "2"),
            ]
        )
    )
    assert Agent(tools, "m", script).turn([], "x").run_request["reason"] == "b"


def test_a_failed_stop_tool_does_not_stop(tools):
    script = Script(reply(calls=[call("ask_human", {"kind": "bogus", "question": ""})]), reply("e"))
    turn = Agent(tools, "m", script).turn([], "x")
    assert turn.stopped == "answer" and len(script.sent) == 2


def test_history_and_system_prompt_are_passed_through(tools):
    history = [{"role": "user", "content": "earlier"}, {"role": "assistant", "content": "reply"}]
    script = Script(reply("now"))
    Agent(tools, "model-x", script).turn(history, "new")
    sent = script.sent[0]
    assert sent["model"] == "model-x"
    assert sent["messages"][0]["role"] == "system"
    assert sent["messages"][1:] == [*history, {"role": "user", "content": "new"}]


def test_brief_puts_files_columns_and_step_types_up_front(tools, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_BRIEF", "1")
    script = Script(reply("now"))
    Agent(tools, "m", script).turn([], "new")
    user = script.sent[0]["messages"][-1]["content"]
    assert user.startswith("[Job brief]") and user.endswith("[/Job brief]\n\nnew")
    assert "Qty" in user and "step types:" in user and "filter" in user


def test_a_failing_lookup_is_left_out_of_the_brief(tools, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_BRIEF", "1")

    def boom(*a, **k):
        raise RuntimeError("x")

    monkeypatch.setattr(tools, "workbook_map", boom)
    script = Script(reply("now"))
    assert Agent(tools, "m", script).turn([], "new").reply == "now"
    assert "step types:" in script.sent[0]["messages"][-1]["content"]


def test_near_the_step_limit_the_model_is_told_to_wrap_up_once(tools):
    loop = Script(*[reply(calls=[call("list_files", {}, f"c{i}")]) for i in range(5)])
    Agent(tools, "m", loop, max_steps=5).turn([], "x")
    msgs = loop.sent[-1]["messages"]
    wraps = [i for i, m in enumerate(msgs) if "close to its" in str(m.get("content"))]
    assert len(wraps) == 1
    assert sum(m["role"] == "assistant" for m in msgs[: wraps[0]]) == 2


def test_a_valid_proposal_survives_the_step_limit_with_a_useful_reply(tools):
    save = call("save_spec", {"spec_json": json.dumps(SPEC), "note": "n"}, "s")
    loop = Script(
        reply(calls=[save]), *[reply(calls=[call("list_files", {}, f"c{i}")]) for i in range(3)]
    )
    turn = Agent(tools, "m", loop, max_steps=3).turn([], "x")
    assert turn.stopped == "max_steps" and turn.proposal
    assert "lolos validasi" in turn.reply and "Terapkan atau Tolak" in turn.reply


def test_max_steps_reports_no_reply(tools):
    loop = Script(*[reply(calls=[call("list_files", {}, f"c{i}")]) for i in range(2)])
    turn = Agent(tools, "m", loop, max_steps=2).turn([], "x")
    assert turn.stopped == "max_steps" and turn.reply == ""


def test_default_completion_is_litellm(tools, monkeypatch):
    import litellm

    seen = {}

    def fake(**kw):
        seen.update(kw)
        return reply("from litellm")

    monkeypatch.setattr(litellm, "completion", fake)
    assert Agent(tools, "m").turn([], "x").reply == "from litellm"
    assert seen["model"] == "m"


def test_a_host_tool_called_with_wrong_args_is_a_tool_error(tools):
    script = Script(reply(calls=[call("request_run", {"why": "x"})]), reply("end"))
    turn = Agent(tools, "m", script).turn([], "x")
    assert turn.trace[0]["result"].startswith("request_run: ")
    assert turn.stopped == "answer" and turn.run_request is None


def test_llm_failure_hints_at_config_and_never_echoes_the_key(tools, monkeypatch):
    """BUG-CFG-3: a rejected model or key said only 'NotFoundError'; and an error body can echo the key."""
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-0123456789")

    class NotFoundError(Exception):
        pass

    def boom(**kw):
        raise NotFoundError("model 'x' not found; key sk-test-0123456789 rejected")

    turn = Agent(tools, "openai/x", completion=boom).turn([], "hai")
    assert turn.stopped == "error"
    assert "sk-test-0123456789" not in turn.reply and "<key>" in turn.reply
    assert "MOYUNG_FLOW_MODEL" in turn.reply and "Pengaturan" in turn.reply


# ---- W4-5: parallel sub-agents and read-only tools -------------------------------------
import threading
import time


class Probe:
    """Counts concurrent entries into a tool body; `fn` is the plain function to register."""

    def __init__(self, delay):
        self.delay, self.active, self.peak, self.lock = delay, 0, 0, threading.Lock()

        def probe(x: str = "") -> dict:
            """probe"""
            with self.lock:
                self.active += 1
                self.peak = max(self.peak, self.active)
            time.sleep(self.delay)
            with self.lock:
                self.active -= 1
            return {"text": "done"}

        self.fn = probe


class Fake(Agent):
    def _moyung_tools(self, names=None):
        if names is None:
            return super()._moyung_tools(names)
        return {"save_spec": self.mut.fn, "list_files": self.read.fn}


def fake_llm(sub_calls):
    def completion(**kw):
        system = str(kw["messages"][0]["content"])
        n = len(kw["messages"])
        if "sub-agent of Moyung Flow" in system:
            return reply(calls=sub_calls()) if n == 2 else reply("sub done")
        if n == 2:
            return reply(
                calls=[
                    call("spawn_subagent", {"role": "loader", "task": f"t{i}"}, f"c{i}")
                    for i in range(2)
                ]
            )
        return reply("all done")

    return completion


def test_two_subagents_run_concurrently(tools):
    agent = Fake(tools, "m", fake_llm(lambda: [call("list_files", {}, "s1")]))
    agent.read, agent.mut = Probe(0.8), Probe(0)
    t0 = time.perf_counter()
    turn = agent.turn([], "go")
    wall = time.perf_counter() - t0
    assert agent.read.peak == 2
    assert wall < 1.5  # sequential would be >= 1.6 s of tool time alone
    assert turn.reply == "all done"
    spawned = [t for t in turn.trace if t["agent"] == "orchestrator"]
    assert [t["tool"] for t in spawned] == ["spawn_subagent", "spawn_subagent"]


def test_mutating_tools_never_overlap_across_subagents(tools):
    agent = Fake(tools, "m", fake_llm(lambda: [call("save_spec", {}, "s1")]))
    agent.read, agent.mut = Probe(0), Probe(0.2)
    agent.turn([], "go")
    assert agent.mut.peak == 1


def test_parallel_flag_off_runs_sequentially(tools, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_PARALLEL_TOOLS", "0")
    agent = Fake(tools, "m", fake_llm(lambda: [call("list_files", {}, "s1")]))
    agent.read, agent.mut = Probe(0.3), Probe(0)
    agent.turn([], "go")
    assert agent.read.peak == 1


def test_results_keep_tool_call_order(tools):
    seen = []

    def completion(**kw):
        seen.append(kw["messages"])
        if len(seen) == 1:
            return reply(
                calls=[
                    call("list_files", {"x": "slow"}, "a"),
                    call("list_files", {"x": "fast"}, "b"),
                ]
            )
        return reply("ok")

    def read(x: str = "") -> dict:
        """r"""
        time.sleep(0.4 if x == "slow" else 0)
        return {"text": x}

    class A(Fake):
        def _orchestrator_tools(self, rr):
            return {"list_files": read}

    A(tools, "m", completion).turn([], "go")
    tool_msgs = [m for m in seen[1] if m["role"] == "tool"]
    assert [m["tool_call_id"] for m in tool_msgs] == ["a", "b"]
    assert "slow" in tool_msgs[0]["content"]


def test_cancel_during_parallel_calls_stops_turn(tools):
    cancel = threading.Event()
    agent = Fake(tools, "m", fake_llm(lambda: [call("list_files", {}, "s1")]), cancel=cancel)
    agent.read, agent.mut = Probe(0.5), Probe(0)
    threading.Timer(0.2, cancel.set).start()
    turn = agent.turn([], "go")
    assert turn.stopped == "cancelled"


def test_subagent_events_stay_tagged(tools):
    events = []
    agent = Fake(
        tools,
        "m",
        fake_llm(lambda: [call("list_files", {}, "s1")]),
        on_event=lambda k, d: events.append((k, d.get("agent"))),
    )
    agent.read, agent.mut = Probe(0), Probe(0)
    agent.turn([], "go")
    assert ("agent_step", "sub:loader") in events
    assert ("agent_step", "orchestrator") in events


def test_main_sheets_put_the_same_shape_group_first():
    from moyung_flow.agent import _main_sheets

    m = (
        "F1 5 sheets. id|name|used|cells|regions|formula%|role\n"
        "F1.S1|Notes|A1:C4|68|1|0|source\n"
        "F1.S2|Big|A1:Z900|20.5k|1|0|source\n"
        "F1.S3|2026-01-02|A1:AA555|13.2k|1|0|source|+2 same shape: F1.S3..F1.S5, name_regex x\n"
    )
    assert _main_sheets(m, "F1") == ["2026-01-02", "Big", "Notes"]
