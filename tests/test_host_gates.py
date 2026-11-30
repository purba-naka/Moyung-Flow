from __future__ import annotations

import io
import json

import duckdb
import openpyxl
import pytest
from moyung.state import StateError
from pydantic import ValidationError
from test_api import CSV

from moyung_flow import host
from moyung_flow.workspace import Workspace

BASE = {
    "sources": {"sales": {"kind": "csv", "file_role": "sales"}},
    "outputs": {"o": {"input": "sales"}},
}
LOADED = {"sources": BASE["sources"], "outputs": {"o": {"input": "sales", "load": {"table": "T"}}}}
EXCLUDED = {**BASE, "excluded": {"sales": {"Item": "free text label"}}}
FAILING = {**BASE, "checks": {"many": {"kind": "row_count", "table": "sales", "min": 100}}}


@pytest.fixture
def ws(tmp_path):
    w = Workspace(tmp_path / "home")
    w.create("j1")
    return w


@pytest.fixture
def t(ws):
    return add(ws, "sales.csv", CSV, "sales")


def add(ws, name, data, role):
    tools = ws.tools("j1")
    fid = ws.save_upload("j1", name, data)
    res = tools.add_file(fid, name, role)
    assert "error" not in res, res
    return ws.tools("j1")


def save(t, spec):
    res = t.save_spec(json.dumps(spec), "n")
    assert res.get("saved") is True, res
    return res["version"]


def approve_run(t, version=1):
    for cp in ("after_propose_datasets", "after_spec"):
        t.approve(cp, "me", f"v{version}")
    return t.run_pipeline()


def gmap(t):
    out = host.gates(t)
    return {g["checkpoint"]: g for g in out["gates"]}, out["errors"]


def test_no_spec_no_gates(t):
    assert host.gates(t) == {"gates": [], "errors": []}


def test_plain_spec_has_only_the_run_gates(t):
    save(t, BASE)
    g, errors = gmap(t)
    assert list(g) == ["after_propose_datasets", "after_spec"] and errors == []
    for gate in g.values():
        assert gate["blocks"] == "run" and gate["ref"] == "v1" and gate["approval"] is None
        assert set(gate) == {
            "checkpoint",
            "mode",
            "blocking",
            "reason",
            "ref",
            "blocks",
            "approval",
        }
    assert g["after_propose_datasets"]["blocking"] and g["after_propose_datasets"]["reason"]


def test_approval_is_reported_and_unblocks(t):
    save(t, BASE)
    t.approve("after_propose_datasets", "me", "v1")
    g, _ = gmap(t)
    gate = g["after_propose_datasets"]
    assert not gate["blocking"] and gate["reason"] == ""
    assert gate["approval"]["ref"] == "v1" and gate["approval"]["by"] == "me"


def test_a_load_adds_before_load(t):
    save(t, LOADED)
    g, _ = gmap(t)
    assert g["before_load"]["outputs"] == ["o"] and g["before_load"]["blocks"] == "load"
    assert "accept_exclusions" not in g


def test_exclusions_add_accept_exclusions(t):
    save(t, EXCLUDED)
    g, _ = gmap(t)
    ex = g["accept_exclusions"]
    assert ex["excluded"] == {"sales": {"Item": "free text label"}} and ex["blocks"] == "load"
    assert "before_load" not in g


def test_a_failed_run_adds_after_run(t):
    save(t, FAILING)
    approve_run(t)
    g, _ = gmap(t)
    assert g["after_run"]["status"] == "failed" and g["after_run"]["blocks"] == "load"
    assert g["after_run"]["ref"] == "v1"


def test_an_ok_run_has_no_after_run(t):
    save(t, BASE)
    approve_run(t)
    g, _ = gmap(t)
    assert "after_run" not in g and "on_rebind_drift" not in g


def test_a_drifted_file_without_earlier_binds_shows_no_drift_gate(t, ws):
    save(t, BASE)
    t = add(ws, "s2.csv", b"Item,Amount\npen,2\n", "sales")
    assert not t.job.state.binds
    g, errors = gmap(t)
    assert "on_rebind_drift" not in g and errors == []


def test_a_drifted_file_after_a_run_shows_the_drift_gate_with_moyungs_ref(t, ws):
    save(t, BASE)
    approve_run(t)
    t = add(ws, "s2.csv", b"Item,Amount\npen,2\n", "sales")
    g, _ = gmap(t)
    d = g["on_rebind_drift"]
    assert d["blocking"] and d["ref"].startswith("drift:") and d["blocks"] == "run"
    assert set(d["drift"]["sales"]) == {"status", "diff", "message"}
    assert t.approve("on_rebind_drift", "me", d["ref"]).get("text")
    assert not gmap(t)[0]["on_rebind_drift"]["blocking"]


def test_a_clean_new_file_after_a_run_shows_no_drift_gate(t, ws):
    save(t, BASE)
    approve_run(t)
    t = add(ws, "s2.csv", b"Item,Qty\npen,7\n", "sales")
    assert "on_rebind_drift" not in gmap(t)[0]


def test_an_unopenable_file_is_reported_in_errors(t, ws):
    save(t, BASE)
    approve_run(t)
    for f in (ws.root / "jobs" / "j1" / "files").iterdir():
        f.unlink()
    g, errors = gmap(t)
    assert errors and "on_rebind_drift" not in g and "after_propose_datasets" in g


def xlsx_bytes():
    wb = openpyxl.Workbook()
    sh = wb.active
    sh.title = "Data"
    sh.append(["Title"])
    sh.append([])
    for row in (["Item", "Qty"], ["pen", 2], ["ink", 1], ["pad", 5]):
        sh.append(row)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def parquet_bytes(tmp_path):
    path = tmp_path / "p.parquet"
    duckdb.sql(
        f"COPY (SELECT * FROM (VALUES ('pen', 2), ('ink', 1)) v(Item, Qty)) TO '{path.as_posix()}'"
    )
    return path.read_bytes()


@pytest.mark.parametrize(
    ("name", "kind", "rows"),
    [("s.csv", "csv", 3), ("p.parquet", "parquet", 2), ("j.json", "json", 2)],
)
def test_profile_of_flat_files(ws, tmp_path, name, kind, rows):
    data = {
        "csv": CSV,
        "parquet": parquet_bytes(tmp_path),
        "json": b'[{"Item": "pen", "Qty": 2}, {"Item": "ink", "Qty": 1}]',
    }[kind]
    t = add(ws, name, data, "r")
    for key in ("F1", "f1", name):
        p = host.profile(t, key)
        assert p["rows"] == rows and p["file"] == "F1" and p["label"] == f"F1 ({kind})"
        assert p["ref"] == "F1" and len(p["sha256"]) == 64
    assert host.profile(t, "F1", "f1")["rows"] == rows
    assert {c["name"] for c in p["columns"]} == {"Item", "Qty"}


def test_profile_of_a_workbook_region(ws):
    t = add(ws, "b.xlsx", xlsx_bytes(), "book")
    p = host.profile(t, "F1", "F1.S1.R1")
    assert p["rows"] == 3 and p["label"] == "F1.S1.R1" and p["ref"] == "F1.S1.R1"
    qty = next(c for c in p["columns"] if c["name"] == "Qty")
    assert qty["max"] == 5


@pytest.mark.parametrize(
    ("file", "ref", "fragment"), [("F1", "", "is a workbook"), ("F1", "F1", "is a workbook")]
)
def test_profile_of_a_whole_workbook_is_refused(ws, file, ref, fragment):
    t = add(ws, "b.xlsx", xlsx_bytes(), "book")
    with pytest.raises(StateError, match=fragment):
        host.profile(t, file, ref)


def test_profile_region_on_a_csv_and_unknown_file_are_refused(t):
    with pytest.raises(StateError, match="no regions"):
        host.profile(t, "F1", "F1.S1.R1")
    with pytest.raises(StateError, match="no file 'F9'"):
        host.profile(t, "F9")


def test_node_catalog_lists_19_nodes_with_schema():
    cat = host.node_catalog()
    assert len(cat) == 19 and len({n["name"] for n in cat}) == 19
    for n in cat:
        assert set(n) == {"name", "doc", "min_inputs", "max_inputs", "schema"}
        assert n["schema"]["type"] == "object" and isinstance(n["min_inputs"], int)
        assert n["doc"] == n["doc"].strip()


def test_update_knowledge_refuses_other_keys(t):
    with pytest.raises(StateError, match="cannot edit examples, qa_log"):
        host.update_knowledge(t, {"qa_log": [], "examples": [], "brief": "b"})
    assert t.job.state.knowledge.brief != "b"


@pytest.mark.parametrize(
    "patch", [{"rules": "not a list"}, {"glossary": ["x"]}, {"target_schema": 3}]
)
def test_update_knowledge_validates_types(t, patch):
    with pytest.raises(ValidationError):
        host.update_knowledge(t, patch)


def test_update_knowledge_persists_and_merges(t, tmp_path):
    host.update_knowledge(t, {"brief": "monthly sales"})
    out = host.update_knowledge(t, {"rules": ["Qty >= 0"]})
    assert out["brief"] == "monthly sales" and out["rules"] == ["Qty >= 0"]
    fresh = Workspace(tmp_path / "home").tools("j1").job.state.knowledge
    assert fresh.brief == "monthly sales" and fresh.rules == ["Qty >= 0"]
