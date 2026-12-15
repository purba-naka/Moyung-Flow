"""Compare materialized engine outputs with Python computations on synthetic rows."""

import json
from collections import Counter, defaultdict
from dataclasses import replace
from pathlib import Path

import duckdb
import pytest
from moyung.engine import run
from moyung.pipeline import parse_spec

with pytest.MonkeyPatch.context() as patch:
    patch.syspath_prepend(str(Path(__file__).resolve().parents[1]))
    from scripts.agent_cases import DATASETS, Dataset


def _run(root: Path, spec: dict, *datasets: Dataset):
    files = {}
    for source, dataset in zip(spec["sources"].values(), datasets, strict=True):
        path = root / dataset.filename
        path.write_bytes(dataset.data)
        files[source["file_role"]] = str(path)
    return run(parse_spec(json.dumps(spec)), files, root / "out")


def _assert_output(root, report, name, columns, expected, *, ordered=False):
    assert report.status == "ok", report.issues
    (output,) = report.outputs
    assert (output.name, output.rows, output.columns) == (name, len(expected), len(columns))
    with duckdb.connect() as db:
        table = db.read_parquet(str(root / "out" / f"{name}.parquet"))
        assert table.columns == columns
        actual = table.fetchall()
    if ordered:
        assert actual == expected
    else:
        assert Counter(actual) == Counter(expected)


@pytest.mark.parametrize("dataset", DATASETS, ids=lambda d: d.filename)
def test_filter(tmp_path, dataset):
    expected = [
        (key, value)
        for key, value in dataset.rows
        if value is not None and value > dataset.threshold
    ]
    report = _run(tmp_path, dataset.spec, dataset)
    _assert_output(tmp_path, report, dataset.output, [dataset.key, dataset.amount], expected)
    assert [(c.name, c.passed, c.bad_rows) for c in report.checks] == [("known", True, 0)]


LEFT = Dataset(
    "input.csv",
    "key",
    "amount",
    (("A", 4), ("B", None), ("A", 4), ("A", -1), ("C", 0), ("", 5), ("", None)),
    "result",
    0,
    "golden",
)
RIGHT = replace(
    LEFT, filename="lookup.csv", amount="rate", rows=(("A", 1), ("A", 2), ("D", 3), ("", 4))
)


def _transform(node, **config):
    spec = LEFT.spec
    spec.pop("checks")
    spec["steps"][0].update(node=node, config=config)
    return spec


@pytest.mark.parametrize("how", ["inner", "left", "full"])
@pytest.mark.parametrize("null_equal", [False, True])
def test_join_multiplicity_and_unmatched_keys(tmp_path, how, null_equal):
    spec = _transform("join", on=["key"], how=how, null_equal=null_equal)
    spec["sources"]["rates"] = {"kind": "csv", "file_role": "lookup"}
    spec["steps"][0]["inputs"].append("rates")
    expected = []
    matched = set()
    for key, amount in LEFT.rows:
        found = False
        for i, (other, rate) in enumerate(RIGHT.rows):
            if key == other and (key or null_equal):
                expected.append((key or None, amount, rate))
                matched.add(i)
                found = True
        if not found and how != "inner":
            expected.append((key or None, amount, None))
    if how == "full":
        expected.extend(
            (key or None, None, rate)
            for i, (key, rate) in enumerate(RIGHT.rows)
            if i not in matched
        )
    report = _run(tmp_path, spec, LEFT, RIGHT)
    _assert_output(tmp_path, report, LEFT.output, ["key", "amount", "rate"], expected)


def test_group_counts_and_nullable_sums(tmp_path):
    spec = _transform(
        "group_by",
        by=["key"],
        aggs=[
            {"name": "total", "fn": "sum", "column": "amount"},
            {"name": "known", "fn": "count", "column": "amount"},
            {"name": "size", "fn": "count_rows"},
        ],
    )
    groups = defaultdict(list)
    for key, amount in LEFT.rows:
        groups[key or None].append(amount)
    expected = []
    for key, values in groups.items():
        known = [v for v in values if v is not None]
        expected.append((key, sum(known) if known else None, len(known), len(values)))
    report = _run(tmp_path, spec, LEFT)
    _assert_output(
        tmp_path, report, LEFT.output, ["key", "total", "known", "size"], expected, ordered=True
    )


def test_dedupe_keeps_first_including_null_key(tmp_path):
    first = {}
    for key, amount in LEFT.rows:
        first.setdefault(key or None, amount)
    report = _run(tmp_path, _transform("dedupe", keys=["key"]), LEFT)
    _assert_output(
        tmp_path, report, LEFT.output, ["key", "amount"], list(first.items()), ordered=True
    )


def test_failed_check_blocks_output(tmp_path):
    report = _run(tmp_path, LEFT.spec, LEFT)
    assert report.status == "failed"
    assert [(c.name, c.passed, c.bad_rows) for c in report.checks] == [("known", False, 1)]
    assert any(i.where == "checks.known" for i in report.issues)
    assert not report.outputs
    assert not (tmp_path / "out" / "golden.parquet").exists()


def test_filter_rejects_renamed_column(tmp_path):
    dataset = DATASETS[0]
    changed = replace(dataset, amount="renamed")
    report = _run(tmp_path, dataset.spec, changed)
    assert report.status == "failed"
    assert any(dataset.amount in issue.message for issue in report.issues)
    assert not report.outputs
    assert not (tmp_path / "out" / f"{dataset.output}.parquet").exists()
