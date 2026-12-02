"""What the canvas relies on from the engine: validation gates outputs, unpivot null handling.

These pin moyung's behaviour (the library is a git dependency), so a change there that would make
the canvas lie fails here first.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from moyung.engine import run
from moyung.pipeline import parse_spec

CSV = "id,a,b\n1,10,\n2,,20\n3,30,31\n4,,\n"


def _spec(**over: object) -> str:
    spec: dict = {
        "sources": {"t": {"kind": "csv", "file_role": "t"}},
        "steps": [
            {
                "id": "long",
                "node": "unpivot",
                "inputs": ["t"],
                "config": {
                    "keep": ["id"],
                    "columns": ["a", "b"],
                    "name_column": "bulan",
                    "value_column": "nilai",
                },
            }
        ],
        "outputs": {"long_out": {"input": "long", "format": "parquet"}},
        "checks": {
            "ada_baris": {"kind": "row_count", "table": "long", "min": 1, "severity": "error"}
        },
    }
    spec.update(over)
    return json.dumps(spec)


def _run(tmp_path: Path, text: str):
    src = tmp_path / "t.csv"
    src.write_text(CSV, encoding="utf-8")
    out = tmp_path / "out"
    return run(parse_spec(text), {"t": str(src)}, out), out


def _unpivot(drop_nulls: bool | None) -> str:
    spec = json.loads(_spec())
    if drop_nulls is not None:
        spec["steps"][0]["config"]["drop_nulls"] = drop_nulls
    return json.dumps(spec)


@pytest.mark.parametrize(
    ("drop_nulls", "rows"),
    [(None, 4), (True, 4), (False, 8)],
    ids=["default-drops-nulls", "explicit-drop", "keep-nulls"],
)
def test_unpivot_row_count_follows_drop_nulls(tmp_path: Path, drop_nulls: bool | None, rows: int):
    report, _ = _run(tmp_path, _unpivot(drop_nulls))
    long = next(n for n in report.nodes if n.id == "long")
    assert (long.rows_in, long.rows_out) == (4, rows)
    assert report.outputs[0].rows == rows


def test_unpivot_result_column_names_are_configurable(tmp_path: Path):
    report, _ = _run(tmp_path, _spec())
    long = next(n for n in report.nodes if n.id == "long")
    assert [c.split(" ")[0] for c in long.schema_out] == ["id", "bulan", "nilai"]


def test_a_passing_check_lets_the_output_be_written(tmp_path: Path):
    report, out = _run(tmp_path, _spec())
    assert report.status == "ok"
    assert (out / "long_out.parquet").exists()


def test_a_failing_check_skips_the_output_and_writes_no_file(tmp_path: Path):
    spec = json.loads(_spec())
    spec["checks"]["ada_baris"]["min"] = 1000
    report, out = _run(tmp_path, json.dumps(spec))
    assert report.status == "failed"
    assert report.outputs == ()
    assert not (out / "long_out.parquet").exists()
    assert any(i.where == "checks.ada_baris" for i in report.issues)


def test_only_the_outputs_behind_the_failed_check_are_skipped(tmp_path: Path):
    spec = json.loads(_spec())
    spec["checks"]["ada_baris"]["min"] = 1000
    spec["outputs"]["raw_out"] = {"input": "t", "format": "csv"}
    report, out = _run(tmp_path, json.dumps(spec))
    assert report.status == "partial"
    assert report.blocked == {"long_out": ("ada_baris",)}
    assert not (out / "long_out.parquet").exists()
    assert (out / "raw_out.csv").exists()


def test_a_file_from_an_earlier_good_run_is_removed_when_its_check_now_fails(tmp_path: Path):
    src = tmp_path / "t.csv"
    src.write_text(CSV, encoding="utf-8")
    out = tmp_path / "out"
    good = run(parse_spec(_spec()), {"t": str(src)}, out)
    assert good.status == "ok" and (out / "long_out.parquet").exists()
    bad = json.loads(_spec())
    bad["checks"]["ada_baris"]["min"] = 1000
    bad["outputs"]["raw_out"] = {"input": "t", "format": "csv"}
    report = run(parse_spec(json.dumps(bad)), {"t": str(src)}, out)
    assert report.status == "partial"
    assert not (out / "long_out.parquet").exists()
