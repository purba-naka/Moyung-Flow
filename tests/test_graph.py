from __future__ import annotations

import pytest
from moyung.pipeline import PipelineSpec

from moyung_flow.graph import flow_graph

FULL = {
    "sources": {
        "sales": {"kind": "csv", "file_role": "sales"},
        "items": {"kind": "csv", "file_role": "items"},
    },
    "steps": [
        {"id": "big", "node": "filter", "inputs": ["sales"], "config": {"where": '"Qty" > 1'}},
    ],
    "checks": {
        "nn": {"kind": "not_null", "table": "big", "columns": ["Qty"]},
        "fk": {
            "kind": "foreign_key",
            "table": "sales",
            "column": "Item",
            "ref_table": "items",
            "ref_column": "Item",
        },
        "rc": {
            "kind": "reconcile",
            "left": {"table": "sales", "column": "Qty"},
            "right": {"table": "big", "column": "Qty"},
        },
        "rv": {"kind": "reconcile", "left": {"table": "items", "agg": "count"}, "value": 3},
    },
    "ml": {
        "name": "ds",
        "input": "big",
        "target": "Qty",
        "features": ["Item"],
        "split": {"strategy": "random", "test_size": 0.2, "seed": 1},
    },
    "outputs": {
        "plain": {"input": "big", "format": "csv"},
        "loaded": {"input": "sales", "load": {"table": "SALES", "mode": "append"}},
    },
}


@pytest.fixture
def graph():
    return flow_graph(PipelineSpec.model_validate(FULL))


def nodes(g):
    return {n["id"]: n for n in g["nodes"]}


def pairs(g):
    return {(e["source"], e["target"]) for e in g["edges"]}


def test_no_spec_is_an_empty_canvas():
    assert flow_graph(None) == {"nodes": [], "edges": []}
    assert flow_graph(None, {"status": "ok"}) == {"nodes": [], "edges": []}


def test_every_node_kind_has_its_zone_and_label(graph):
    n = nodes(graph)
    expected = {
        "src:sales": ("ingest", "source", "sales"),
        "src:items": ("ingest", "source", "items"),
        "step:big": ("transform", "filter", "big"),
        "check:nn": ("quality", "check", "nn"),
        "check:fk": ("quality", "check", "fk"),
        "check:rc": ("quality", "check", "rc"),
        "check:rv": ("quality", "check", "rv"),
        "ml": ("ml", "ml", "ml"),
        "out:plain": ("output", "output", "plain"),
        "out:loaded": ("output", "output", "loaded"),
        "load:loaded": ("load", "load", "SALES"),
    }
    assert {k: (v["zone"], v["kind"], v["label"]) for k, v in n.items()} == expected


def test_node_data_is_the_spec_without_defaults(graph):
    n = nodes(graph)
    assert n["src:sales"]["data"] == {"kind": "csv", "file_role": "sales"}
    assert n["step:big"]["data"] == {"where": '"Qty" > 1'}
    assert n["ml"]["data"]["input"] == "big"
    assert n["out:loaded"]["data"] == {"input": "sales"}
    assert n["out:plain"]["data"] == {"input": "big", "format": "csv"}
    assert n["load:loaded"]["data"] == {"table": "SALES", "mode": "append"}


def test_edges_point_from_each_table_to_its_reader(graph):
    assert pairs(graph) == {
        ("src:sales", "step:big"),
        ("step:big", "check:nn"),
        ("src:sales", "check:fk"),
        ("src:items", "check:fk"),
        ("src:sales", "check:rc"),
        ("step:big", "check:rc"),
        ("src:items", "check:rv"),
        ("step:big", "ml"),
        ("step:big", "out:plain"),
        ("src:sales", "out:loaded"),
        ("out:loaded", "load:loaded"),
    }


def test_edge_ids_are_unique_and_carry_the_table(graph):
    ids = [e["id"] for e in graph["edges"]]
    assert ids == [f"e{i}" for i in range(len(ids))]
    load_edge = next(e for e in graph["edges"] if e["target"] == "load:loaded")
    assert load_edge["table"] == "loaded"
    fk_tables = {e["table"] for e in graph["edges"] if e["target"] == "check:fk"}
    assert fk_tables == {"sales", "items"}


def test_output_without_load_has_no_load_node(graph):
    assert "load:plain" not in nodes(graph)


@pytest.mark.parametrize(
    ("run", "plain", "loaded"),
    [
        (None, "not_run", "not_run"),
        ({"status": "ok"}, "ok", "ok"),
        ({"status": "partial", "blocked": ["loaded"]}, "ok", "blocked"),
        ({"status": "failed", "blocked": None}, "failed", "failed"),
        ({"status": "refused"}, "refused", "refused"),
        ({}, "not_run", "not_run"),
    ],
)
def test_output_status_follows_the_last_run(run, plain, loaded):
    n = nodes(flow_graph(PipelineSpec.model_validate(FULL), run))
    assert (n["out:plain"]["status"], n["out:loaded"]["status"]) == (plain, loaded)
    assert "status" not in n["src:sales"]


def test_a_spec_with_only_sources_has_no_edges():
    g = flow_graph(PipelineSpec.model_validate({"sources": FULL["sources"]}))
    assert [n["id"] for n in g["nodes"]] == ["src:sales", "src:items"] and g["edges"] == []
