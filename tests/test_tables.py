from __future__ import annotations

import hashlib
import json
import time

import pytest
from fastapi.testclient import TestClient
from test_api import CSV, SPEC, wait_idle, xlsx

from moyung_flow import tables
from moyung_flow.agent import NEVER_FOR_MODELS, SUBAGENT_TOOLS
from moyung_flow.api import UI_TOOLS, create_app

STOCK = b"Item,Stock\npen,20\npad,30\n"
FULL = {
    "sources": {
        "sales": {"kind": "csv", "file_role": "sales"},
        "stock": {"kind": "csv", "file_role": "stock"},
        "book": {
            "kind": "excel",
            "file_role": "book",
            "sheet": {"name": "Sales"},
            "region": {"header_anchor": ["Item", "Qty"]},
        },
    },
    "steps": [
        {"id": "big", "node": "filter", "inputs": ["sales"], "config": {"where": '"Qty" > 1'}},
        {"id": "joined", "node": "join", "inputs": ["big", "stock"], "config": {"on": ["Item"]}},
        {"id": "both", "node": "union", "inputs": ["big", "book"], "config": {}},
        {
            "id": "sums",
            "node": "group_by",
            "inputs": ["both"],
            "config": {"by": ["Item"], "aggs": [{"name": "Total", "fn": "sum", "column": "Qty"}]},
        },
    ],
    "checks": {"few": {"kind": "row_count", "table": "joined", "min": 10}},
    "outputs": {"joined_out": {"input": "joined"}, "sums_out": {"input": "sums"}},
}


def make(tmp_path, spec, files):
    c = TestClient(create_app(tmp_path / "home"))
    c.post("/api/jobs", json={"id": "j1", "title": "Sales"})
    for role, (name, body) in files.items():
        r = c.post("/api/jobs/j1/files", params={"role": role}, files={"file": (name, body)})
        assert r.status_code == 201, r.text
    r = c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(spec), "note": "t"})
    assert r.status_code == 200, r.text
    return c


def run(c):
    for cp in ("after_propose_datasets", "after_spec"):
        c.post("/api/jobs/j1/approve", json={"checkpoint": cp})
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    return c.get("/api/jobs/j1/runs/last").json()["report"]


def sample(c, name, **params):
    return c.get(f"/api/jobs/j1/tables/{name}/sample", params=params)


@pytest.fixture
def full(tmp_path):
    c = make(
        tmp_path,
        FULL,
        {"sales": ("s.csv", CSV), "stock": ("k.csv", STOCK), "book": ("b.xlsx", xlsx())},
    )
    return c, run(c)


def test_every_table_of_the_run_has_the_rows_it_reported(full):
    c, report = full
    assert report["status"] == "partial", report
    got = {n["id"]: sample(c, n["id"]).json() for n in report["nodes"]}
    assert set(got) == {"sales", "stock", "book", "big", "joined", "both", "sums"}
    for n in report["nodes"]:
        assert got[n["id"]]["total"] == n["rows_out"] == len(got[n["id"]]["rows"])
        assert got[n["id"]]["ref"] == "v1"
    assert got["book"]["rows"] == [["pen", 2], ["ink", 1]]
    assert got["big"]["rows"] == [["pen", 2], ["pad", 3]]
    assert got["joined"]["rows"] == [["pen", 2, 20], ["pad", 3, 30]]
    assert sorted(got["sums"]["rows"]) == [["ink", 1], ["pad", 3], ["pen", 4]]
    assert [x["name"] for x in got["joined"]["columns"]] == ["Item", "Qty", "Stock"]


def test_a_preview_changes_nothing_in_the_job(full, tmp_path):
    c, _ = full

    def snapshot():
        return {
            str(p): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in (tmp_path / "home").rglob("*")
            if p.is_file() and p.suffix != ".log"
        }

    before = snapshot(), c.get("/api/jobs/j1").json()
    assert sample(c, "joined").status_code == 200
    assert (snapshot(), c.get("/api/jobs/j1").json()) == before


def test_rows_are_bounded_and_the_second_look_is_cached(full, monkeypatch):
    c, _ = full
    assert sample(c, "sales", n=1).json()["rows"] == [["pen", 2]]
    monkeypatch.setattr(tables, "run", lambda *a, **k: pytest.fail("computed twice"))
    assert len(sample(c, "sales", n=200).json()["rows"]) == 3
    assert sample(c, "sales", n=201).status_code == 422


def test_an_unrun_draft_is_never_computed(tmp_path):
    c = make(tmp_path, SPEC, {"sales": ("s.csv", CSV)})
    r = sample(c, "big")
    assert r.status_code == 422 and "belum ada eksekusi" in r.json()["detail"]
    run(c)
    draft = json.loads(json.dumps(SPEC))
    draft["steps"][0]["config"]["where"] = '"Qty" > 2'
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(draft), "note": "draft"})
    got = sample(c, "big").json()
    assert got["ref"] == "v1" and got["rows"] == [["pen", 2], ["pad", 3]]


def test_a_changed_source_file_is_refused(tmp_path):
    c = make(tmp_path, SPEC, {"sales": ("s.csv", CSV)})
    run(c)
    assert sample(c, "big").status_code == 200
    c.post(
        "/api/jobs/j1/files", params={"role": "sales"}, files={"file": ("n.csv", CSV + b"cap,9\n")}
    )
    r = sample(c, "big")
    assert r.status_code == 422 and "file sumber berubah" in r.json()["detail"]


def test_a_count_that_differs_from_the_run_is_refused(tmp_path, monkeypatch):
    c = make(tmp_path, SPEC, {"sales": ("s.csv", CSV)})
    run(c)
    real = tables._plan

    def other(tools, name):
        cut, stat, shas = real(tools, name)
        return cut, stat.model_copy(update={"rows_out": 99}), shas

    monkeypatch.setattr(tables, "_plan", other)
    r = sample(c, "big")
    assert r.status_code == 422 and "99" in r.json()["detail"]


def test_unknown_tables_and_failed_steps_say_so(tmp_path):
    bad = json.loads(json.dumps(SPEC))
    bad["steps"].append(
        {
            "id": "broken",
            "node": "filter",
            "inputs": ["big"],
            "config": {"where": 'CAST("Item" AS INT) > 1'},
        }
    )
    c = make(tmp_path, bad, {"sales": ("s.csv", CSV)})
    assert run(c)["status"] == "failed"
    assert sample(c, "big").json()["rows"] == [["pen", 2], ["pad", 3]]
    for name in ("broken", "nope"):
        r = sample(c, name)
        assert r.status_code == 422 and "tidak punya hasil" in r.json()["detail"]


def test_models_cannot_reach_it():
    names = set(UI_TOOLS) | set(NEVER_FOR_MODELS) | {t for v in SUBAGENT_TOOLS.values() for t in v}
    assert not any("table_sample" in n for n in names)


def test_a_large_file_is_previewed_in_reasonable_time(tmp_path):
    body = b"Item,Qty\n" + b"".join(b"i%d,%d\n" % (i, i % 7) for i in range(200_000))
    c = make(tmp_path, SPEC, {"sales": ("s.csv", body)})
    run(c)
    t0 = time.perf_counter()
    assert len(sample(c, "big", n=200).json()["rows"]) == 200
    assert time.perf_counter() - t0 < 10
