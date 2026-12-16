from threading import Barrier, Event
from unittest.mock import Mock

import pytest

from moyung_flow.specialist_graph import MAX_WORKERS, GraphError, run_graph


def test_parallel_diamond():
    root = Mock(return_value=2)
    sync = Barrier(2, timeout=3)

    def branch(inputs):
        sync.wait()
        return inputs["root"] + 1

    tasks = {
        "join": (("a", "b"), lambda inputs: sum(inputs.values())),
        "a": (("root",), branch),
        "b": (("root",), branch),
        "root": ((), root),
    }
    assert run_graph(tasks, Event().is_set) == {"root": 2, "a": 3, "b": 3, "join": 6}
    root.assert_called_once_with({})


@pytest.mark.parametrize("deps", [("missing",), ("a",), ("root", "root")])
def test_validate_before_execution(deps):
    read = Mock()
    with pytest.raises(GraphError):
        run_graph({"root": ((), read), "a": (deps, read)}, Event().is_set)
    read.assert_not_called()


def test_retry_once():
    read = Mock(side_effect=[TimeoutError(), 42])
    assert run_graph({"a": ((), read)}, Event().is_set) == {"a": 42}
    assert read.call_count == 2


@pytest.mark.parametrize(
    "failure", [ValueError(), ConnectionError(), {"conflict": True}, {"error": "bad"}]
)
def test_failure_blocks_dependents(failure):
    read = Mock(side_effect=[failure, failure])
    child = Mock()
    with pytest.raises(GraphError) as error:
        run_graph({"a": ((), read), "b": (("a",), child)}, Event().is_set)
    if isinstance(failure, Exception):
        assert error.value.__cause__ is failure
    assert read.call_count == (2 if isinstance(failure, ConnectionError) else 1)
    child.assert_not_called()


def test_bounded_cancellation_stops_queue_and_retry():
    stop = Event()
    sync = Barrier(MAX_WORKERS, action=stop.set, timeout=3)

    def block(inputs):
        sync.wait()
        raise TimeoutError

    read = Mock(side_effect=block)
    tasks = {str(i): ((), read) for i in range(MAX_WORKERS * 2)}
    with pytest.raises(GraphError, match="cancelled"):
        run_graph(tasks, stop.is_set)
    assert read.call_count == MAX_WORKERS
    with pytest.raises(GraphError, match="cancelled"):
        run_graph(tasks, stop.is_set)
    assert read.call_count == MAX_WORKERS


def test_specialist_isolation():
    def alter(data):
        data["schema"]["fields"].append("x")
        return data["schema"]

    result = run_graph(
        {
            "schema": ((), lambda _: {"fields": ["id"]}),
            "explorer": (("schema",), alter),
            "quality": (("schema",), lambda d: d["schema"]),
        },
        lambda: False,
    )
    assert result["quality"] == result["schema"] == {"fields": ["id"]}
    assert result["explorer"]["fields"] == ["id", "x"]


def test_parallel_specialist_handoff(tmp_path, monkeypatch):
    import json

    from test_api import call, reply

    from moyung_flow.agent import Agent
    from moyung_flow.workspace import Workspace

    monkeypatch.setenv("MOYUNG_FLOW_PARALLEL_TOOLS", "1")
    ws = Workspace(tmp_path)
    ws.create("job")
    tools = ws.tools("job")
    barrier = Barrier(2, timeout=4)
    roles = ["explorer", "quality"]

    def send(**kw):
        messages = kw["messages"]
        if "sub-agent" in messages[0]["content"][:35]:
            barrier.wait()
            return reply(messages[1]["content"])
        if messages[-1]["role"] == "tool":
            assert [json.loads(m["content"])["text"] for m in messages[-2:]] == roles
            return reply("complete")
        return reply(calls=[call("spawn_subagent", {"role": r, "task": r}, r) for r in roles])

    turn = Agent(tools, "bench", send, plan_first=False).turn([], "Review")
    assert turn.reply == "complete" and not turn.proposal and not turn.run_request


def test_cancelled_reads_keep_process_capacity_until_done():
    stop, release = Event(), Event()
    started = Barrier(MAX_WORKERS, action=stop.set, timeout=3)

    def block(_):
        started.wait()
        release.wait(5)

    tasks = {str(i): ((), block) for i in range(MAX_WORKERS)}
    extra = Mock()
    try:
        with pytest.raises(GraphError, match="cancelled"):
            run_graph(tasks, stop.is_set)
        with pytest.raises(GraphError, match="busy"):
            run_graph({"extra": ((), extra)}, lambda: False)
        extra.assert_not_called()
    finally:
        release.set()


def test_overload_rejects_concurrent_jobs_without_queueing():
    from concurrent.futures import ThreadPoolExecutor

    saturated, release = Event(), Event()
    all_started = Barrier(MAX_WORKERS, action=saturated.set, timeout=5)

    def hold(_):
        all_started.wait()
        assert release.wait(10)
        return "completed"

    def submit():
        with pytest.raises(GraphError, match="busy"):
            run_graph({"read": ((), unexpected)}, lambda: False)

    unexpected = Mock()
    tasks = {str(i): ((), hold) for i in range(MAX_WORKERS)}
    with ThreadPoolExecutor(max_workers=9) as pool:
        active = pool.submit(run_graph, tasks, lambda: False)
        try:
            assert saturated.wait(5)
            rejected = [pool.submit(submit) for _ in range(8)]
            for job in rejected:
                job.result(timeout=2)
            unexpected.assert_not_called()
            assert not active.done()
        finally:
            release.set()
        assert active.result(timeout=5) == dict.fromkeys(tasks, "completed")
    assert run_graph({"read": ((), lambda _: "admitted")}, lambda: False) == {"read": "admitted"}
