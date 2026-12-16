import json
from collections import Counter
from datetime import date
from io import BytesIO

import duckdb
import pytest
from moyung.engine import run
from moyung.pipeline import parse_spec
from openpyxl import Workbook

from moyung_flow.workspace import Workspace


def _assert_table(root, filename, data, source, columns, expected, steps=()):
    workspace = Workspace(root)
    workspace.create("golden")
    file_id = workspace.save_upload("golden", filename, data)
    tools = workspace.tools("golden")
    spec = {
        "sources": {"raw": {"file_role": "input", **source}},
        "steps": steps,
        "outputs": {"result": {"input": steps[-1]["id"] if steps else "raw"}},
    }
    for response in (
        tools.add_file(file_id, filename, "input"),
        tools.save_spec(json.dumps(spec)),
        tools.approve("after_propose_datasets", "tester", "v1"),
        tools.approve("after_spec", "tester", "v1"),
    ):
        assert "error" not in response, response
    result = tools.run_pipeline()
    assert result.get("ok"), result
    with duckdb.connect() as db:
        table = db.read_parquet(str(workspace.job_dir("golden") / "out" / "result.parquet"))
        assert table.columns == columns
        assert Counter(table.fetchall()) == Counter(expected)


def _xlsx(book):
    buffer = BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def test_matching_sheets_preserve_provenance_and_duplicates(tmp_path):
    book = Workbook()
    book.remove(book.active)
    for name, values in [("2024 draft", [999]), ("2024", [7, 7]), ("2025", [7, 12])]:
        sheet = book.create_sheet(name)
        sheet.append(["item", "units"])
        for value in values:
            sheet.append(["rice", value])
    _assert_table(
        tmp_path,
        "sales.xlsx",
        _xlsx(book),
        {
            "sheet": {"name_regex": "[0-9]{4}", "sheet_column": "period"},
            "region": {"header_anchor": ["item", "units"]},
        },
        ["period", "item", "units"],
        [("2024", "rice", 7), ("2024", "rice", 7), ("2025", "rice", 7), ("2025", "rice", 12)],
    )


def test_merged_two_row_header_disambiguates_repeated_labels(tmp_path):
    book = Workbook()
    sheet = book.active
    sheet.append(["East", None, "West", None])
    sheet.append(["Sold", "Returned", "Sold", "Returned"])
    sheet.merge_cells("A1:B1")
    sheet.merge_cells("C1:D1")
    sheet.append([10, 2, 19, 4])
    sheet.append([15, 0, 12, 1])
    _assert_table(
        tmp_path,
        "regions.xlsx",
        _xlsx(book),
        {
            "sheet": {"name": sheet.title},
            "region": {"header_anchor": ["East", "West", "Sold"], "header_rows": 2},
        },
        ["East|Sold", "East|Returned", "West|Sold", "West|Returned"],
        [(10, 2, 19, 4), (15, 0, 12, 1)],
    )


def test_indonesian_decimal_comma_with_explicit_csv_settings(tmp_path):
    _assert_table(
        tmp_path,
        "harga.csv",
        b"kode;harga\nA;1234,50\nB;-10,25\nC;0,00\nD;\n",
        {"kind": "csv", "delimiter": ";", "decimal": ","},
        ["kode", "harga"],
        [("A", 1234.5), ("B", -10.25), ("C", 0), ("D", None)],
    )


@pytest.mark.parametrize(
    ("fmt", "first", "second"),
    [
        ("%d/%m/%Y", date(2025, 4, 3), date(2025, 3, 4)),
        ("%m/%d/%Y", date(2025, 3, 4), date(2025, 4, 3)),
    ],
)
def test_ambiguous_dates_follow_explicit_format(tmp_path, fmt, first, second):
    _assert_table(
        tmp_path,
        "dates.csv",
        b"stamp\n03/04/2025\n04/03/2025\n",
        {"kind": "csv", "types": {"stamp": "text"}},
        ["stamp", "parsed"],
        [("03/04/2025", first), ("04/03/2025", second)],
        steps=[
            {
                "id": "dated",
                "node": "derive",
                "inputs": ["raw"],
                "config": {"name": "parsed", "expr": f"CAST(strptime(stamp, '{fmt}') AS DATE)"},
            }
        ],
    )


@pytest.mark.parametrize("copy_target", [True, False])
def test_ml_warns_for_target_copy_but_not_balanced_feature(tmp_path, copy_target):
    path = tmp_path / "training.csv"
    rows = [(i % 2, i % 2 if copy_target else (i // 2) % 2) for i in range(80)]
    path.write_text("label,signal\n" + "".join(f"{y},{x}\n" for y, x in rows), encoding="utf-8")
    spec = {
        "sources": {"raw": {"kind": "csv", "file_role": "input"}},
        "ml": {
            "name": "sample",
            "input": "raw",
            "target": "label",
            "features": ["signal"],
            "split": {"strategy": "random", "test_size": 0.25, "seed": 42},
        },
    }
    report = run(parse_spec(json.dumps(spec)), {"input": str(path)}, tmp_path / "out")
    assert report.status == "ok", report.issues
    warnings = [w for w in report.warnings if "fully determine" in w]
    assert len(warnings) == int(copy_target), report.warnings
    if copy_target:
        assert "'signal'" in warnings[0] and "'label'" in warnings[0]
