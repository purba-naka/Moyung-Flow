from __future__ import annotations

import io
import json

import duckdb
import openpyxl
import pytest
from fastapi.testclient import TestClient
from test_api import CSV, SPEC, wait_idle

from moyung_flow.api import create_app


@pytest.fixture
def ran(tmp_path):
    """A job whose last run wrote big_out (pen 2, pad 3)."""
    c = TestClient(create_app(tmp_path / "home"))
    c.post("/api/jobs", json={"id": "j1", "title": "Sales"})
    c.post("/api/jobs/j1/files", params={"role": "sales"}, files={"file": ("s.csv", CSV)})
    assert (
        c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC), "note": "t"}).status_code
        == 200
    )
    for cp in ("after_propose_datasets", "after_spec"):
        c.post("/api/jobs/j1/approve", json={"checkpoint": cp})
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    assert c.get("/api/jobs/j1/runs/last").json()["report"]["status"] == "ok"
    return c


def test_sample_returns_the_written_rows_with_types_and_scope(ran):
    s = ran.get("/api/jobs/j1/outputs/big_out/sample", params={"n": 10}).json()
    assert [c["name"] for c in s["columns"]] == ["Item", "Qty"]
    assert "BIGINT" in s["columns"][1]["type"] or "INT" in s["columns"][1]["type"]
    assert s["rows"] == [["pen", 2], ["pad", 3]]
    assert s["total"] == 2 and s["matched"] == 2


def test_sample_where_and_bounds(ran):
    s = ran.get(
        "/api/jobs/j1/outputs/big_out/sample", params={"strategy": "where", "where": '"Qty" > 2'}
    ).json()
    assert s["rows"] == [["pad", 3]] and s["matched"] == 1
    assert ran.get("/api/jobs/j1/outputs/big_out/sample", params={"n": 201}).status_code == 422


def test_profile_of_an_output(ran):
    p = ran.get("/api/jobs/j1/outputs/big_out/profile").json()
    assert sum(next(c for c in p["columns"] if c["name"] == "Qty")["bins"]) == p["rows"]
    assert p["rows"] == 2 and [c["name"] for c in p["columns"]] == ["Item", "Qty"]


def test_totals_compare_output_with_its_source_and_carry_moyungs_verification(ran):
    t = ran.get("/api/jobs/j1/outputs/big_out/totals").json()
    assert t["totals"] == {"Qty": 5.0}
    assert t["sources"][0]["source"] == "sales" and t["sources"][0]["totals"] == {"Qty": 6.0}
    assert t["steps"] == ["big"]
    assert t["verify"]["status"] in ("ok", "explained")


def test_downloads_original_csv_and_xlsx(ran, tmp_path):
    orig = ran.get("/api/jobs/j1/outputs/big_out/download")
    assert (
        orig.status_code == 200
        and 'filename="big_out.parquet"' in orig.headers["content-disposition"]
    )
    p = tmp_path / "o.parquet"
    p.write_bytes(orig.content)
    assert duckdb.sql(f"SELECT count(*) FROM read_parquet('{p.as_posix()}')").fetchall()[0][0] == 2
    csv = ran.get("/api/jobs/j1/outputs/big_out/download", params={"format": "csv"})
    assert csv.text.replace("\r\n", "\n").splitlines() == ["Item,Qty", "pen,2", "pad,3"]
    x = ran.get("/api/jobs/j1/outputs/big_out/download", params={"format": "xlsx"})
    ws = openpyxl.load_workbook(io.BytesIO(x.content)).active
    assert [list(r) for r in ws.iter_rows(values_only=True)] == [
        ["Item", "Qty"],
        ["pen", 2],
        ["pad", 3],
    ]
    assert (
        ran.get("/api/jobs/j1/outputs/big_out/download", params={"format": "exe"}).status_code
        == 422
    )


@pytest.mark.parametrize("name", ["nope", "..", "../../etc/passwd", "big_out/../x"])
def test_only_outputs_of_the_last_run_are_served(ran, name):
    r = ran.get(f"/api/jobs/j1/outputs/{name}/sample")
    assert r.status_code in (404, 422)


def test_a_report_path_outside_the_output_folder_is_refused(ran, tmp_path):
    from types import SimpleNamespace

    from moyung_flow import outputs

    real = ran.app.state.ws.tools("j1")
    report = real.job.state.last_run
    outside = [
        o.model_copy(update={"path": str(tmp_path / "elsewhere.parquet")}) for o in report.outputs
    ]
    (tmp_path / "elsewhere.parquet").write_bytes(b"x")
    fake = SimpleNamespace(
        job=SimpleNamespace(
            state=SimpleNamespace(last_run=report.model_copy(update={"outputs": tuple(outside)}))
        ),
        out_dir=real.out_dir,
    )
    with pytest.raises(Exception, match="di luar folder proyek"):
        outputs.output_file(fake, "big_out")


def test_without_a_run_the_output_routes_say_so(tmp_path):
    c = TestClient(create_app(tmp_path / "home"))
    c.post("/api/jobs", json={"id": "j1", "title": "Sales"})
    r = c.get("/api/jobs/j1/outputs/big_out/sample")
    assert r.status_code == 422 and "belum ada eksekusi" in r.json()["detail"]
