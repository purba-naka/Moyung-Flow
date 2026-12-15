"""Offline audit evidence from real tools and engine runs on disposable inputs."""

import csv
import io
import json

import openpyxl
import pytest
from moyung.engine import run
from moyung.pipeline import parse_spec

from moyung_flow.workspace import Workspace

DATA = b"id,amount,label\n1,0,win\n2,,lost\n3,3.5,win\n3,3.5,win\n4,8,\n"


@pytest.fixture
def register(tmp_path):
    workspace = Workspace(tmp_path / "home")
    workspace.create("audit")
    tools = workspace.tools("audit")

    def add(data, name="data.csv"):
        fid = workspace.save_upload("audit", name, data)
        result = tools.add_file(fid, name, "data")
        assert "error" not in result, result
        return tools

    return add


@pytest.fixture
def tools(register):
    return register(DATA)


def test_full_population_and_duplicate_count(tools):
    result = tools.profile_region("F1", "F1")
    assert not result["truncated"]
    assert "5 data rows, 3 columns, duplicate rows 1, basis all rows" in result["text"]
    assert "key candidates: none" in result["text"]


def test_numeric_profile_includes_zero_excludes_null(tools):
    profile = tools.profile_region("F1", "F1")["text"]
    amount = next(line for line in profile.splitlines() if line.startswith("amount:"))
    assert "min 0 max 8 mean 3.75 median 3.5" in amount
    assert "distinct 3 null 1 (20%)" in amount


def test_duplicate_sample_returns_both_occurrences(tools):
    sample = tools.sample_data("F1", "F1", strategy="duplicates")["text"]
    assert sample.splitlines()[2:] == ["3|3.5|win"] * 2


def test_null_sample_is_column_specific(tools):
    sample = tools.sample_data("F1", "F1", strategy="nulls", column="amount")["text"]
    assert "1 rows matched" in sample
    assert sample.splitlines()[-1].split("|")[::2] == ["2", "lost"]


def test_filter_reports_matches_before_sample_limit(tools):
    result = tools.sample_data("F1", "F1", strategy="where", where="amount > 0", n=1)
    assert "3 rows matched, 1 shown" in result["text"]


def test_column_pages_do_not_repeat_or_omit_columns(tools):
    first = tools.ml_candidates("F1", limit=2)
    assert first["truncated"] and first["next_offset"] == 2
    second = tools.ml_candidates("F1", offset=first["next_offset"], limit=2)
    assert not second["truncated"] and second["next_offset"] is None
    rows = first["text"].splitlines()[2:] + second["text"].splitlines()[2:]
    assert [line.split("|")[0] for line in rows] == ["id", "amount", "label"]


def test_no_implicit_target(tools):
    text = tools.ml_candidates("F1")["text"]
    assert "label|VARCHAR|1|2|" in text
    assert "\ntarget " not in text


def test_class_target_excludes_missing_labels(tools):
    text = tools.ml_candidates("F1", target="LABEL")["text"]
    assert "target 'label' (VARCHAR): classes win=3, lost=1; 1 empty value(s)" in text


def test_numeric_target(tools):
    text = tools.ml_candidates("F1", target="amount")["text"]
    assert "3 distinct values: a number to estimate (regression); 1 empty value(s)" in text


def test_unknown_target_is_not_silently_replaced(tools):
    assert "no column 'missing'" in tools.ml_candidates("F1", target="missing")["error"]


def test_all_null_target(register):
    tools = register(b"key,outcome\na,\nb,\nc,\n")
    text = tools.ml_candidates("F1", target="outcome")["text"]
    assert "|3|0|all empty" in text
    assert "no values; 3 empty value(s)" in text


def test_different_schema_constant_target_and_sparse_feature(register):
    tools = register(b"station,rain_mm,season\nA,,dry\nB,0,dry\nC,,dry\nD,,dry\n")
    text = tools.ml_candidates("F1", target="season")["text"]
    assert "rain_mm|BIGINT|3|1|" in text and "75% empty" in text
    assert "classes dry=4; a single value: nothing to learn" in text
    assert "exclude: rain_mm\n" in text


def test_header_only_has_no_target_observations(register):
    tools = register(b"key,outcome\n")
    text = tools.ml_candidates("F1", target="outcome")["text"]
    assert text.startswith("0 rows|2 columns|")
    assert text.endswith("no values")


def test_multi_sheet_profiles_are_scoped_to_region(register):
    book = openpyxl.Workbook()
    book.remove(book.active)
    for name, base in (("North", 10), ("South", 90)):
        sheet = book.create_sheet(name)
        sheet.append(["store", "units"])
        for i in range(5):
            sheet.append([f"shop{i}", base + i])
    buf = io.BytesIO()
    book.save(buf)
    tools = register(buf.getvalue(), "sales.xlsx")
    assert "workbook" in tools.ml_candidates("F1")["error"]
    for name, expected in (("North", "min 10 max 14"), ("South", "min 90 max 94")):
        regions = tools.sheet_regions("F1", name)["text"].splitlines()
        (region,) = [line.split("|")[0] for line in regions if ".R" in line.split("|")[0]]
        text = tools.profile_region("F1", region, depth="full")["text"]
        assert expected in text


@pytest.mark.parametrize("drop_nulls", [True, False])
def test_engine_output_reconciles_with_recorded_rows(tmp_path, drop_nulls):
    source = tmp_path / "sales.csv"
    source.write_bytes(b"store,jan,feb\nA,0,\nB,,15\nC,,\n")
    spec = {
        "sources": {"sales": {"kind": "csv", "file_role": "sales"}},
        "steps": [
            {
                "id": "months",
                "node": "unpivot",
                "inputs": ["sales"],
                "config": {
                    "keep": ["store"],
                    "columns": ["jan", "feb"],
                    "name_column": "month",
                    "value_column": "units",
                    "drop_nulls": drop_nulls,
                },
            }
        ],
        "outputs": {"facts": {"input": "months", "format": "csv"}},
    }
    out = tmp_path / "out"
    report = run(parse_spec(json.dumps(spec)), {"sales": str(source)}, out)
    assert report.status == "ok"
    expected = [["A", "jan", "0"], ["B", "feb", "15"]]
    if not drop_nulls:
        expected.extend([["A", "feb", ""], ["B", "jan", ""], ["C", "jan", ""], ["C", "feb", ""]])
    with (out / "facts.csv").open(encoding="utf-8-sig", newline="") as stream:
        header, *rows = csv.reader(stream)
    assert header == ["store", "month", "units"]
    assert sorted(rows) == sorted(expected)
    node = next(n for n in report.nodes if n.id == "months")
    assert node.rows_in == 3
    assert node.rows_out == report.outputs[0].rows == len(rows)
