import json

import pytest
from test_api import CSV, SPEC, Script, reply
from test_audit_agent import completed

from moyung_flow import builder, factual, router
from moyung_flow.agent import Agent
from moyung_flow.workspace import Workspace

CSV_FACT = json.dumps(
    {"kind": "csv", "file_id": "F1", "filename": "sales.csv", "columns": ["Item", "Qty"]}
)
STEP = {"id": "top_rows", "node": "filter", "inputs": ["sales"], "config": {"where": '"Qty" > 2'}}
BUILD = json.dumps({"version": 1, "steps": [STEP], "outputs": {"top": {"input": "top_rows"}}})


@pytest.fixture
def tools(tmp_path):
    ws = Workspace(tmp_path)
    ws.create("job")
    t = ws.tools("job")
    t.add_file(ws.save_upload("job", "sales.csv", CSV), "sales.csv", "sales")
    assert t.save_spec(json.dumps(SPEC))["version"] == 1
    return t


def agent(tools, send, **kw):
    return Agent(
        tools,
        "m",
        send,
        fast_router=True,
        evidence_first_facts=True,
        builder_direct=True,
        plan_first=False,
        **kw,
    )


def route(**decision):
    return completed(json.dumps(decision))


def test_paraphrase_routed_to_fact(tools):
    script = Script(route(route="fact", kind="csv", file_id="F1"), completed(CSV_FACT))
    turn = agent(tools, script).turn([], "Kolom apa saja yang ada di file F1, dan apa namanya?")
    assert turn.decision_accepted and turn.reply == "Nama: sales.csv; ID: F1; Item, Qty"
    assert turn.routed == "fact:csv" and turn.requests == 2 and len(script.sent) == 2
    assert [(t["tool"], t["origin"]) for t in turn.trace] == [
        ("route", "model"),
        ("workbook_map", "host"),
    ]
    assert script.sent[1]["messages"][0]["content"] == factual.PROMPT


def test_paraphrase_routed_to_profile(tools):
    script = Script(
        route(route="fact", kind="profile", file_id="F1", metric="max", column="Qty"),
        completed(
            json.dumps(
                {"kind": "profile", "file_id": "F1", "metric": "max", "column": "Qty", "value": 3}
            )
        ),
    )
    turn = agent(tools, script).turn([], "Nilai Qty paling besar di F1 itu berapa ya")
    assert turn.reply == "3" and turn.routed == "fact:profile"


def test_paraphrase_routed_to_build(tools):
    script = Script(route(route="build"), completed(BUILD))
    turn = agent(tools, script).turn([], "Saya perlu output top: baris dengan Qty di atas 2")
    assert turn.routed == "build" and turn.proposal and turn.proposal["status"] == "pending"
    assert script.sent[1]["messages"][0]["content"] == builder.PROMPT


@pytest.mark.parametrize(
    "decision,prompt",
    [
        ({"route": "fact", "kind": "csv", "file_id": "F2"}, "Kolom apa saja di file pertama?"),
        ({"route": "fact", "kind": "csv", "file_id": "F1", "x": 1}, "Kolom di F1?"),
        (
            {
                "route": "fact",
                "kind": "profile",
                "file_id": "F1",
                "metric": "max",
                "column": "Harga",
            },
            "Nilai terbesar di F1?",
        ),
        ({"route": "build"}, "Saya perlu output top lalu jalankan pipeline-nya"),
        ({"route": "ml"}, "Saya perlu split train test"),
        ({"route": "other"}, "Halo, apa kabar?"),
        ({"route": "nope"}, "Halo"),
    ],
)
def test_ungrounded_or_denied_routes_fall_back(tools, decision, prompt):
    script = Script(route(**decision), reply("jawaban biasa"))
    turn = agent(tools, script).turn([], prompt)
    assert not turn.routed and turn.reply == "jawaban biasa"
    assert len(script.sent) == 2 and script.sent[1]["tools"]


def test_router_skipped_when_pattern_matches_or_not_standalone(tools):
    script = Script(completed(CSV_FACT))
    agent(tools, script, focused_reads=True).turn([], "Sebutkan nama CSV dan kolom F1")
    assert len(script.sent) == 1 and script.sent[0]["messages"][0]["content"] == factual.PROMPT
    script = Script(reply("x"))
    agent(tools, script).turn([{"role": "user", "content": "a"}], "Kolom di F1?")
    assert len(script.sent) == 1 and script.sent[0]["tools"]
    script = Script(reply("x"))
    agent(tools, script).turn([], "Tanpa tool, kolom di F1?")
    assert len(script.sent) == 1


def test_read_only_offers_only_facts(tools):
    script = Script(route(route="build"), reply("x"))
    turn = agent(tools, script).turn([], "Read-only: output apa yang perlu ditambah?")
    assert "build" not in script.sent[0]["messages"][0]["content"].split("{")[0]
    assert '"route":"build"' not in script.sent[0]["messages"][0]["content"]
    assert not turn.routed and not turn.proposal


def test_router_failures_fall_back(tools):
    def boom(**kw):
        if "tools" not in kw:
            raise RuntimeError("down")
        return reply("legacy")

    turn = agent(tools, boom).turn([], "Kolom di F1?")
    assert turn.reply == "legacy" and not turn.routed
    script = Script(completed('{"route":"fact"', "length"), reply("legacy"))
    turn = agent(tools, script).turn([], "Kolom di F1?")
    assert turn.reply == "legacy"


def test_accept_rules():
    assert router.accept({"route": "fact", "kind": "outputs"}, "x", ["fact"]) == {
        "route": "fact",
        "kind": "outputs",
    }
    assert router.accept({"route": "fact", "kind": "rows"}, "x", ["fact"]) is None
    assert router.accept({"route": "build"}, "x", ["fact"]) is None
    assert router.accept(
        {"route": "fact", "kind": "profile", "file_id": "f1", "metric": "rows", "column": None},
        "berapa baris f1",
        ["fact"],
    ) == {"route": "fact", "kind": "profile", "file_id": "F1", "metric": "rows", "column": ""}
    assert router.parse('```json\n{"route":"other"}\n```') == {"route": "other"}
    assert router.parse("[]") is None
