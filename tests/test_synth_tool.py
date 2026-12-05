from __future__ import annotations

import io
import json

import openpyxl
import pytest
from test_api import Script, call, reply

from moyung_flow.agent import Agent
from moyung_flow.proposals import _tail
from moyung_flow.workspace import Workspace


def _daily_xlsx() -> bytes:
    """Two same-shape daily sheets: 2-row header with fertiliser groups, a Total row, '-'."""
    wb = openpyxl.Workbook()
    wb.remove(wb.active)
    for day, ure in (("2026-01-01", 10), ("2026-01-02", 20)):
        ws = wb.create_sheet(day)
        ws.append(["PROVINSI", "KABUPATEN", "UREA", None, "NPK", None])
        ws.append([None, None, "STOK", "SAFETY", "STOK", "SAFETY"])
        ws.merge_cells("A1:A2")
        ws.merge_cells("B1:B2")
        ws.merge_cells("C1:D1")
        ws.merge_cells("E1:F1")
        ws.append(["ACEH", "KAB A", ure, 1, 5, 1])
        ws.append(["ACEH", "KAB B", 3, 1, "-", 1])
        ws.append(["ACEH Total", None, ure + 3, 2, 5, 2])
        ws.append(["BALI", "KAB C", 7, 1, 2, 1])
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


@pytest.fixture
def xtools(tmp_path):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    t = ws.tools("j1")
    fid = ws.save_upload("j1", "stok.xlsx", _daily_xlsx())
    t.add_file(fid, "stok.xlsx", "stok")
    return t


def _region(t) -> str:
    regions = t.sheet_regions(file="F1", sheet="2026-01-01")["text"]
    return next(ln.split("|")[0] for ln in regions.splitlines() if ".R" in ln.split("|")[0])


def test_synthesize_table_is_lite_by_default_and_can_be_switched_off(xtools, monkeypatch):
    from moyung_flow.agent import synth_mode

    monkeypatch.delenv("MOYUNG_FLOW_SYNTH")
    assert synth_mode() == "lite"
    monkeypatch.setenv("MOYUNG_FLOW_SYNTH", "off")
    script = Script(reply("hi"))
    Agent(xtools, "m", script).turn([], "x")
    assert "synthesize_table" not in {s["function"]["name"] for s in script.sent[0]["tools"]}


def test_synthesize_table_proposes_a_clean_long_table(xtools, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_SYNTH", "1")
    rid = _region(xtools)
    script = Script(
        reply(calls=[call("synthesize_table", {"file": "F1", "region": rid, "output": "clean"})]),
        reply("done"),
    )
    turn = Agent(xtools, "m", script).turn([], "x")
    result = turn.trace[0]["result"]
    assert "synth: ok" in result and "proposed" in result
    spec = json.loads(turn.proposal["after"])
    assert all(s["file_role"] == "stok" for s in spec["sources"].values())
    assert "clean" in spec["outputs"]
    assert turn.validation["ok"]


def test_synthesize_table_without_a_role_is_an_error(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_SYNTH", "1")
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    t = ws.tools("j1")
    t.add_file(ws.save_upload("j1", "stok.xlsx", _daily_xlsx()), "stok.xlsx", "")
    rid = _region(t)
    script = Script(
        reply(calls=[call("synthesize_table", {"file": "F1", "region": rid, "output": "c"})]),
        reply("done"),
    )
    turn = Agent(t, "m", script).turn([], "x")
    assert "no role" in turn.trace[0]["result"] and turn.proposal is None


def test_a_bad_target_is_an_error_for_the_model_not_a_crash(xtools, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_SYNTH", "lite")
    bad = json.dumps({"name": "x", "columns": [{"name": "a", "type": "string"}], "grain": ["a"]})
    args = {"file": "F1", "region": _region(xtools), "output": "c", "target_json": bad}
    script = Script(reply(calls=[call("synthesize_table", args)]), reply("fixed"))
    turn = Agent(xtools, "m", script).turn([], "x")
    assert turn.reply == "fixed"
    assert "synthesize_table:" in turn.trace[0]["result"]
    assert "columns.0.type" in turn.trace[0]["result"]


def test_validate_text_keeps_the_head_and_the_last_tables():
    report = "validate: ok, 6 tables known\n" + "\n".join(f"  t{i}: a, b" for i in range(6))
    out = _tail(report)
    assert out.splitlines()[0] == "validate: ok, 6 tables known"
    assert "2 earlier tables not shown" in out and "t5: a, b" in out and "t0:" not in out
    assert _tail("validate: ok, 1 tables known\n  t0: a") == "validate: ok, 1 tables known\n  t0: a"


def test_validate_problems_are_never_cut():
    tables = "\n".join(f"  t{i}: a, b" for i in range(8))
    report = f"validate: 2 problem(s), 8 tables known\n{tables}\n  steps.b: node 'pivot' config:\nvalues: Field required"
    out = _tail(report)
    assert "steps.b: node 'pivot' config:" in out and "values: Field required" in out
    assert "t0:" not in out and "t7: a, b" in out


def test_plan_first_follows_the_message_then_the_server_default(xtools, monkeypatch):
    def system(plan):
        script = Script(reply("hi"))
        Agent(xtools, "m", script, plan_first=plan).turn([], "x")
        return script.sent[0]["messages"][0]["content"]

    monkeypatch.setenv("MOYUNG_FLOW_PLAN_FIRST", "0")
    assert "Plan first" in system(True) and "Plan first" not in system(None)
    monkeypatch.setenv("MOYUNG_FLOW_PLAN_FIRST", "1")
    assert "Plan first" in system(None) and "Plan first" not in system(False)
