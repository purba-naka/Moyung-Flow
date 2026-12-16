import json

import pytest

from moyung_flow.multisource import is_request, judge, prepare
from moyung_flow.proposals import Staged
from moyung_flow.workspace import Workspace

JOIN = {
    "op": "join",
    "inputs": ["orders", "customers"],
    "on": ["customer_id"],
    "output": "enriched",
}
UNION = {"op": "union", "inputs": ["orders", "feb"], "output": "sales"}
SUM = {
    "op": "aggregate",
    "inputs": ["orders"],
    "levels": [
        {"by": ["region", "store"], "column": "amount", "name": "subtotal"},
        {"by": ["region"], "column": "subtotal", "name": "total"},
    ],
    "output": "summary",
}


@pytest.fixture
def project(tmp_path):
    return make_project(Workspace(tmp_path), "job")


def make_project(ws, job, rows=1, marker="A"):
    ws.create(job)
    tools = ws.tools(job)
    data = {
        "orders": f"customer_id,region,store,amount,{marker}_column\n".encode()
        + f"1,A,S,10,{marker}\n1,A,T,20,{marker}\n".encode() * rows,
        "feb": b"customer_id,region,store,amount\n2,B,S,30\n",
        "customers": b"customer_id,label\n1,A\n1,B\n",
    }
    for key, body in data.items():
        filename = key + ".csv"
        tools.add_file(ws.save_upload(job, filename, body), filename, key)
    spec = {
        "sources": {k: {"kind": "csv", "file_role": k} for k in data},
        "outputs": {"raw": {"input": "orders"}},
    }
    assert tools.save_spec(json.dumps(spec))["version"] == 1
    return tools, Staged(tools)


@pytest.mark.parametrize(
    "ask,d,nodes",
    [
        ("left join orders dengan customers", JOIN, ["join"]),
        ("union all orders dan feb", UNION, ["union"]),
        (
            "Jumlahkan amount per region dan store lalu total per region",
            SUM,
            ["group_by", "group_by"],
        ),
    ],
)
def test_atomic(project, ask, d, nodes):
    tools, stage = project
    before = tools.get_spec()
    assert is_request(ask)
    prompt, ctx = prepare(*project, ask)
    assert "amount" in ctx["payload"] and "amount" not in prompt
    frozen = json.dumps(ctx)
    status, msg = judge(*project, ctx, json.dumps(d))
    assert status == "done", msg
    assert json.dumps(ctx) == frozen and tools.get_spec() == before
    spec = json.loads(stage.working)
    assert [s["node"] for s in spec["steps"]] == nodes
    assert set(spec["outputs"]) == {"raw", d["output"]}
    checks = list(spec["checks"].values())
    assert len(checks) == 2 and all(c["severity"] == "error" for c in checks)
    if d == JOIN:
        assert checks[0]["kind"] == "unique" and checks[0]["table"] == "customers"
        assert checks[1]["left"] == {"table": "orders", "agg": "count"}
    elif d == UNION:
        assert [c["right"]["where"] for c in checks] == ["ms_origin = 0", "ms_origin = 1"]
    else:
        assert checks[1]["left"]["column"] == "subtotal"
    assert checks[-1]["kind"] == "reconcile"
    assert judge(*project, ctx, d)[0] == "stop"


def test_retry(project):
    _, ctx = prepare(*project, "join orders customers")
    for bad in [
        None,
        {},
        dict(JOIN, on=["missing"]),
        dict(JOIN, output="raw"),
        dict(JOIN, load=True),
        UNION,
    ]:
        assert judge(*project, ctx, bad)[0] == "retry"
        assert project[1].working is None
    assert judge(*project, ctx, JOIN)[0] == "done"


def test_stale(project):
    _, ctx = prepare(*project, "union all")
    assert judge(*project, dict(ctx, op="join"), JOIN)[0] == "stop"
    project[1].base_version += 1
    assert judge(*project, ctx, UNION)[0] == "stop"
    assert not is_request("inner join orders customers")
    assert not is_request("total per region")


@pytest.mark.parametrize(
    "issue",
    ["valid", "retry", "bad", "clarify", "stale", "cancel", "transient", "failed", "catalog"],
)
def test_multi_agent(project, issue, monkeypatch):
    from threading import Event
    from types import SimpleNamespace as NS

    from moyung_flow.agent import Agent

    tools, _ = project
    before = tools.get_spec()
    cancel = Event()
    calls = []
    reads = []
    catalog = tools.node_catalog

    def fetch(*args, **kwargs):
        reads.append(1)
        if issue == "failed" or (issue == "transient" and len(reads) == 1):
            raise TimeoutError
        if issue == "catalog":
            return {"ok": True, "text": ""}
        return catalog(*args, **kwargs)

    fetch.__name__ = catalog.__name__
    monkeypatch.setattr(tools, "node_catalog", fetch)

    def complete(**kw):
        calls.append(kw)
        assert "customer_id" in kw["messages"][1]["content"]
        d = JOIN
        if issue == "bad" or (issue == "retry" and len(calls) == 1):
            d = dict(JOIN, execute=True)
        if issue == "clarify":
            d = {"op": "clarify"}
        if issue == "stale":
            tools.provider.open(tools.job.state.files[0].id).write_bytes(b"changed")
        if issue == "cancel":
            cancel.set()
        return NS(
            choices=[NS(message=NS(content=json.dumps(d), tool_calls=[]), finish_reason="stop")],
            usage=NS(prompt_tokens=1, completion_tokens=1, total_tokens=2),
        )

    turn = Agent(tools, "bench", complete, multi_source=True, plan_first=False, cancel=cancel).turn(
        [], "Buat left join orders dengan customers pada customer_id untuk output enriched"
    )
    assert bool(turn.proposal) == (issue in ("valid", "retry", "transient")), turn.reply
    assert len(calls) == (
        0 if issue in ("failed", "catalog") else 2 if issue in ("retry", "bad") else 1
    )
    assert len(reads) == (2 if issue in ("failed", "transient") else 1)
    if issue == "clarify":
        assert "perjelas" in turn.reply
    if issue == "valid":
        assert turn.grounded and turn.model_decision == JOIN
    state = tools.job.reload()
    assert tools.get_spec() == before and not state.runs and not state.planned and not state.loads


@pytest.mark.parametrize(
    "request_text",
    [
        "Jelaskan left join orders",
        "Buat union all orders dan feb lalu jalankan",
        "Buat left join orders lalu union all feb",
        "Buat left join dan hapus data",
        "inner join orders customers",
    ],
)
def test_outside_scope(request_text):
    assert not is_request(request_text)


@pytest.mark.parametrize(
    "guard",
    ["disabled", "history", "read_only", "no_tools", "edit_spec", "validate_spec", "node_catalog"],
)
def test_multi_route_guard(guard):
    from dataclasses import replace

    from moyung_flow.evidence import Evidence
    from moyung_flow.routing import RequestPlan

    evidence = Evidence("Buat union all orders dan feb untuk output sales")
    if guard in ("read_only", "no_tools"):
        evidence.scope = replace(evidence.scope, **{guard: True})
    tools = dict.fromkeys(["edit_spec", "validate_spec", "node_catalog"])
    tools.pop(guard, None)
    plan = RequestPlan.build(
        evidence,
        tools,
        standalone=guard != "history",
        quality=False,
        focused=False,
        multi_source=guard != "disabled",
    )
    assert plan.route != "multi_source"


def test_conflicting_model_decisions(project):
    _, ctx = prepare(
        *project, "Buat left join orders dengan customers pada customer_id untuk output enriched"
    )
    for d in [dict(JOIN, inputs=["customers", "orders"]), dict(JOIN, output="other")]:
        assert judge(*project, ctx, d)[0] == "retry"
        assert project[1].working is None


def test_concurrent_jobs_keep_large_csv_evidence_isolated(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier, Event
    from types import SimpleNamespace as NS

    from moyung_flow.agent import Agent

    ws = Workspace(tmp_path)
    a, _ = make_project(ws, "first", rows=100_000, marker="alpha")
    b, _ = make_project(ws, "second", rows=100_000, marker="beta")
    cancelled = Event()
    rendezvous = Barrier(2, action=cancelled.set, timeout=20)
    request = "Buat left join orders dengan customers pada customer_id untuk output enriched"

    def run(tools, marker, other, cancel=None):
        before = tools.get_spec()

        def complete(**kw):
            evidence = json.loads(kw["messages"][1]["content"])["tables"]["orders"]
            assert f"{marker}_column" in evidence and f"{other}_column" not in evidence
            rendezvous.wait()
            return NS(
                choices=[
                    NS(message=NS(content=json.dumps(JOIN), tool_calls=[]), finish_reason="stop")
                ],
                usage=None,
            )

        turn = Agent(
            tools, "bench", complete, multi_source=True, plan_first=False, cancel=cancel
        ).turn([], request)
        state = tools.job.reload()
        assert tools.get_spec() == before
        assert not state.runs and not state.loads and not state.planned and not turn.run_request
        return turn

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(run, a, "alpha", "beta", cancelled)
        second = pool.submit(run, b, "beta", "alpha")
        stopped, finished = first.result(), second.result()
    assert stopped.stopped == "cancelled" and not stopped.proposal
    assert finished.proposal and finished.grounded and finished.model_decision == JOIN


def test_multi_source_busy_reports_retry_without_model(project, monkeypatch):
    from unittest.mock import Mock

    from moyung_flow.agent import Agent
    from moyung_flow.specialist_graph import GraphBusy

    tools, _ = project
    before = tools.get_spec()
    monkeypatch.setattr("moyung_flow.agent.run_graph", Mock(side_effect=GraphBusy))
    complete = Mock()
    turn = Agent(tools, "bench", complete, multi_source=True, plan_first=False).turn(
        [], "Buat union all orders dan feb untuk output sales"
    )
    complete.assert_not_called()
    assert turn.stopped == "error" and "Coba lagi" in turn.reply
    assert not turn.proposal and not turn.run_request and tools.get_spec() == before
