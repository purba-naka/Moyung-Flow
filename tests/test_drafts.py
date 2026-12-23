from __future__ import annotations

import copy
import json

import pytest
from test_api import CSV, SPEC, xlsx
from test_tables import FULL, STOCK, make


@pytest.fixture
def c(tmp_path):
    files = {
        "sales": ("sales.csv", CSV),
        "stock": ("stock.csv", STOCK),
        "book": ("book.xlsx", xlsx()),
    }
    return make(tmp_path, FULL, files)


def post(c, path, spec):
    return c.post(f"/api/jobs/j1/draft/{path}", json={"spec_json": json.dumps(spec)})


def state(c):
    job = c.get("/api/jobs/j1/view").json()["job"]
    return job["spec_version"], job["runs"], job["approvals"]


def test_check_gives_columns_and_the_step_that_is_not_filled_in(c):
    draft = copy.deepcopy(FULL)
    draft["steps"].append({"id": "empty", "node": "group_by", "inputs": ["big"], "config": {}})
    got = post(c, "check", draft).json()
    assert got["ok"] is False
    assert [i["where"] for i in got["issues"]] == ["steps.empty"]
    assert [x["name"] for x in got["columns"]["sums"]] == ["Item", "Total"]
    assert "empty" not in got["columns"]


def test_check_reports_a_spec_that_does_not_hold_together(c):
    draft = copy.deepcopy(FULL)
    draft["steps"][0]["inputs"] = ["nowhere"]
    got = post(c, "check", draft).json()
    assert got["ok"] is False and got["columns"] == {}
    assert got["issues"][0]["where"] == "spec" and "nowhere" in got["issues"][0]["message"]


def test_table_shows_rows_of_an_unsaved_step_and_changes_nothing(c, tmp_path):
    before = state(c)
    draft = copy.deepcopy(FULL)
    draft["steps"].append(
        {"id": "top", "node": "sort", "inputs": ["sums"], "config": {"by": ["-Total"]}}
    )
    # Another part that is broken does not stand in the way of this table.
    draft["steps"].append({"id": "broken", "node": "filter", "inputs": ["big"], "config": {}})
    r = post(c, "tables/top", draft)
    assert r.status_code == 200, r.text
    got = r.json()
    totals = [row[1] for row in got["rows"]]
    assert totals == sorted(totals, reverse=True) and got["total"] == len(totals)
    assert {n["id"] for n in got["nodes"]} == {"sales", "book", "big", "both", "sums", "top"}
    assert [p["name"] for p in got["profile"]] == ["Item", "Total"]
    assert state(c) == before
    assert not list((tmp_path / "home").rglob("draft.parquet"))


def test_table_says_which_step_fails(c):
    draft = copy.deepcopy(FULL)
    draft["steps"][0]["config"] = {"where": '"Nope" > 1'}
    r = post(c, "tables/sums", draft)
    assert r.status_code == 422 and r.json()["detail"].startswith("steps.big")
    assert post(c, "tables/nowhere", FULL).status_code == 422


def test_a_save_based_on_an_older_version_is_refused(c):
    def save(spec, base):
        return c.put(
            "/api/jobs/j1/spec", json={"spec_json": json.dumps(spec), "note": "n", "base": base}
        )

    assert save(SPEC, 1).status_code == 200
    late = save(FULL, 1)
    assert late.status_code == 409 and "v2" in late.json()["detail"]
    assert save(FULL, 2).status_code == 200
