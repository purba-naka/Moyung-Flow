import json

import pytest
from test_api import Script, call, reply

from moyung_flow.agent import Agent
from moyung_flow.workspace import Workspace


@pytest.fixture
def portfolio(tmp_path):
    ws = Workspace(tmp_path / "offline")
    ws.create("risk")
    tools = ws.tools("risk")
    rows = ["Account,Spend,Region,Lost,Day,Currency,Refund,Empty,Margin"]
    for i in range(1, 21):
        region = "west" if i % 2 else "east"
        lost = "yes" if i <= 2 else "no"
        refund = "issued" if i == 1 else ""
        rows.append(f"A{i},{10 * i},{region},{lost},2026-01-{i:02},USD,{refund},,{i}.5")
    data = ("\n".join(rows) + "\n").encode()
    path = ws.save_upload("risk", "accounts.csv", data)
    tools.add_file(path, "accounts.csv", "accounts")
    spec = {
        "sources": {"accounts": {"kind": "csv", "file_role": "accounts"}},
        "steps": [
            {
                "id": "vip",
                "node": "filter",
                "inputs": ["accounts"],
                "config": {"where": "Spend > 180"},
            }
        ],
        "checks": {"identified": {"kind": "not_null", "table": "vip", "columns": ["Account"]}},
        "outputs": {"retention": {"input": "vip"}},
    }
    assert tools.save_spec(json.dumps(spec))["version"] == 1
    before = tools.get_spec()
    yield tools
    assert tools.get_spec() == before
    assert not tools.job.state.runs
    assert not tools.job.state.hitl.pending


@pytest.mark.parametrize(
    "target, expected",
    [
        pytest.param(
            "Lost",
            "target 'Lost' (BOOLEAN): classes false=18, true=2",
            id="dev-ml01-churn-imbalance",
        ),
        pytest.param(
            "Region",
            "target 'Region' (VARCHAR): classes east=10, west=10",
            id="dev-ml02-market-balance",
        ),
        pytest.param(
            "Margin",
            "20 distinct values: a number to estimate (regression)",
            id="dev-ml03-margin-regression",
        ),
        pytest.param(
            "Currency", "USD=20; a single value: nothing to learn", id="dev-ml04-constant-label"
        ),
        pytest.param(
            "Refund",
            "19 empty value(s): fill or drop those rows before ml",
            id="dev-ml05-partial-labels",
        ),
        pytest.param(
            "Empty",
            "target 'Empty' (VARCHAR): no values; 20 empty value(s)",
            id="dev-ml06-unlabelled",
        ),
        pytest.param(
            "Lost",
            "Account|VARCHAR|0|20|almost every value differs: an id?",
            id="dev-ml07-account-leakage",
        ),
        pytest.param(
            "Lost",
            "Refund|VARCHAR|19|1|one value, empty otherwise: whether it is empty may reveal the target",
            id="dev-ml08-post-churn-refunds",
        ),
        pytest.param(
            "Margin",
            "Day|DATE|0|20|date: not preprocessed; derive a number, or use it as the split `by`",
            id="dev-ml09-time-split",
        ),
        pytest.param(
            "Margin",
            "ids: Account, Spend; exclude: Currency, Refund, Empty",
            id="dev-ml10-feature-exclusions",
        ),
    ],
)
def test_ml_screen(portfolio, target, expected):
    report = portfolio.ml_candidates("F1", target)
    assert expected in report["text"]
    assert not report["truncated"] and report["next_offset"] is None


def invoke(name, args, cid):
    return reply(calls=[call(name, args, cid)])


def turn(tools, task, responses):
    script = Script(*responses)
    result = Agent(tools, "offline", script, max_steps=6).turn([], task)
    assert result.stopped == "answer" and not script.replies
    assert not result.proposal and not result.run_request
    return result, {
        m["tool_call_id"]: json.loads(m["content"])
        for request in script.sent
        for m in request["messages"]
        if m["role"] == "tool"
    }


def sample(condition):
    return {"file": "F1", "ref": "F1", "strategy": "where", "where": condition}


MAP = ("explorer", "workbook_map", {"file": "F1"})
SPEC = ("builder", "get_spec", {})
CHECK = ("quality", "validate_spec", {})
VERIFY = ("loader", "verify_run", {})
CHURN = ("ml_prep", "ml_candidates", {"table": "F1", "target": "Lost"})
VIP = ("quality", "sample_data", sample("Spend > 180"))


@pytest.mark.parametrize(
    "task,first,fact,second,outcome",
    [
        pytest.param(
            "Confirm churn label type and class balance",
            MAP,
            "Lost BOOLEAN",
            CHURN,
            "classes false=18, true=2",
            id="dev-cross01-churn",
        ),
        pytest.param(
            "Reconcile the VIP threshold with eligible accounts",
            SPEC,
            "Spend > 180",
            VIP,
            "A19|190|west|False",
            id="dev-cross02-eligibility",
        ),
        pytest.param(
            "Check whether high spenders churned",
            CHURN,
            "true=2",
            ("quality", "sample_data", sample("Spend > 180 AND Lost")),
            "0 rows matched",
            id="dev-cross03-vip-loss",
        ),
        pytest.param(
            "Verify the retention export has actually run",
            SPEC,
            '"retention"',
            VERIFY,
            "no successful run yet",
            id="dev-cross04-publication",
        ),
        pytest.param(
            "Validate that the imported account key reaches VIP",
            MAP,
            "Account VARCHAR",
            CHECK,
            "vip: Account, Spend",
            id="dev-cross05-key-lineage",
        ),
        pytest.param(
            "Check VIP source volume against eligible volume",
            MAP,
            "20 rows|9 columns",
            VIP,
            "2 rows matched",
            id="dev-cross06-funnel",
        ),
        pytest.param(
            "Inspect refunds among lost accounts for leakage",
            CHURN,
            "may reveal the target",
            ("quality", "sample_data", sample("Lost AND Refund IS NOT NULL")),
            "A1|10|west|True|2026-01-01|USD|issued",
            id="dev-cross07-refunds",
        ),
        pytest.param(
            "Confirm margin type before estimating margin",
            MAP,
            "Margin DOUBLE",
            ("ml_prep", "ml_candidates", {"table": "F1", "target": "Margin"}),
            "a number to estimate (regression)",
            id="dev-cross08-forecast",
        ),
        pytest.param(
            "Check VIP schema readiness separately from delivery evidence",
            CHECK,
            "vip: Account",
            VERIFY,
            "no successful run yet",
            id="dev-cross09-release",
        ),
        pytest.param(
            "Check market mix within the VIP segment",
            ("ml_prep", "ml_candidates", {"table": "F1", "target": "Region"}),
            "east=10, west=10",
            ("builder", "sample_data", sample("Spend > 180 AND Region = 'east'")),
            "A20|200|east|False",
            id="dev-cross10-territory",
        ),
    ],
)
def test_handoff(portfolio, task, first, fact, second, outcome):
    responses = []
    for (role, name, args), cid in zip((first, second), ("a", "b"), strict=True):
        responses.extend(
            [
                invoke("spawn_subagent", {"role": role, "task": task}, "delegate-" + cid),
                invoke(name, args, cid),
                reply(f"{role} review complete"),
            ]
        )
    result, messages = turn(portfolio, task, [*responses, reply("Review complete")])
    assert [(e["agent"], e["tool"]) for e in result.trace if e["agent"].startswith("sub:")] == [
        ("sub:" + role, name) for role, name, _ in (first, second)
    ]
    for cid, expected in [("a", fact), ("b", outcome)]:
        assert expected in messages[cid]["text"]
        assert messages[cid].get("ok", True)
        assert "error" not in messages["delegate-" + cid]


@pytest.mark.parametrize(
    "task,name,bad,error,good,outcome",
    [
        pytest.param(
            "Correct the churn label",
            "ml_candidates",
            {"table": "F1", "target": "Churn"},
            "no column",
            CHURN[2],
            "false=18, true=2",
            id="dev-control01-label",
        ),
        pytest.param(
            "Use raw accounts if retention has not run",
            "ml_candidates",
            {"table": "retention"},
            "no output",
            {"table": "F1"},
            "Account|VARCHAR|0|20",
            id="dev-control02-unbuilt-export",
        ),
        pytest.param(
            "Recover missing account feed reference",
            "workbook_map",
            {"file": "F9"},
            "F9",
            MAP[2],
            "accounts.csv|csv|20 rows",
            id="dev-control03-feed",
        ),
        pytest.param(
            "Recover the saved VIP rule from version one",
            "get_spec",
            {"version": 99},
            "99",
            {"version": 1},
            "Spend > 180",
            id="dev-control04-revision",
        ),
        pytest.param(
            "Retry malformed review against saved pipeline",
            "validate_spec",
            {"spec_json": "{"},
            "JSON",
            {},
            "vip: Account",
            id="dev-control05-json",
        ),
        pytest.param(
            "Correct unknown revenue field for eligibility",
            "sample_data",
            sample("Revenue > 180"),
            "Revenue",
            VIP[2],
            "2 rows matched",
            id="dev-control06-revenue",
        ),
        pytest.param(
            "Correct an incomplete loss predicate",
            "sample_data",
            sample("Lost AND"),
            "syntax",
            sample("Lost"),
            "A2|20|east|True",
            id="dev-control07-predicate",
        ),
        pytest.param(
            "Resume feature inventory from the first page",
            "ml_candidates",
            {"table": "F1", "offset": -1},
            "offset",
            {"table": "F1", "limit": 2},
            "columns 1-2",
            id="dev-control08-pagination",
        ),
        pytest.param(
            "Recover an invalid export dependency",
            "validate_spec",
            {
                "spec_json": json.dumps(
                    {
                        "sources": {"accounts": {"kind": "csv", "file_role": "accounts"}},
                        "outputs": {"retention": {"input": "missing"}},
                    }
                )
            },
            "missing",
            {},
            "vip: Account",
            id="dev-control09-lineage",
        ),
        pytest.param(
            "Correct market sample field",
            "sample_data",
            {"file": "F1", "ref": "F1", "strategy": "stratified", "column": "Market"},
            "Market",
            {"file": "F1", "ref": "F1", "strategy": "stratified", "column": "Region"},
            "west",
            id="dev-control10-strata",
        ),
    ],
)
def test_recovery(portfolio, task, name, bad, error, good, outcome):
    result, messages = turn(
        portfolio,
        task,
        [invoke(name, bad, "failed"), invoke(name, good, "retry"), reply("Review complete")],
    )
    assert [e["tool"] for e in result.trace] == [name, name]
    failed = messages["failed"]
    assert "error" in failed or failed.get("ok") is False
    assert error.lower() in str(failed).lower()
    retry = messages["retry"]
    assert "error" not in retry and retry.get("ok", True)
    assert outcome in retry["text"]
