import csv
import json
from collections import Counter, defaultdict

import duckdb
from moyung.engine import run
from moyung.pipeline import parse_spec
from test_multisource import JOIN, SUM, UNION

from moyung_flow.multisource import judge, prepare

pytest_plugins = ["test_multisource"]

ORDERS = [(1, "A", "S", 10), (1, "A", "S", 10), (2, "A", "T", -3), (3, "B", "S", 15)]
CUSTOMERS = [(1, "Ada"), (2, "Bob")]
FEB = [(1, "A", "S", 10), (4, "C", "T", 7)]


def _run(project, root, ask, decision, customers=CUSTOMERS):
    _, ctx = prepare(*project, ask)
    status, msg = judge(*project, ctx, json.dumps(decision))
    assert status == "done", msg
    spec = json.loads(project[1].working)
    if decision == SUM:
        spec["outputs"]["detail"] = {"input": spec["steps"][0]["id"]}
    files = {}
    for role, rows in [("orders", ORDERS), ("feb", FEB), ("customers", customers)]:
        path = root / f"{role}.csv"
        with path.open("w", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(
                ["customer_id", "label"]
                if role == "customers"
                else ["customer_id", "region", "store", "amount"]
            )
            writer.writerows(rows)
        files[role] = str(path)
    return run(parse_spec(json.dumps(spec)), files, root / "out")


def _rows(root, name, columns):
    with duckdb.connect() as db:
        return db.read_parquet(str(root / "out" / f"{name}.parquet")).project(columns).fetchall()


def _passed(report, *names):
    assert report.status == "ok", report.issues
    assert {c.name: (c.passed, c.bad_rows) for c in report.checks} == {
        name: (True, 0) for name in names
    }


def test_unique_join(project, tmp_path):
    report = _run(project, tmp_path, "left join orders dengan customers", JOIN)
    _passed(report, "ms_enriched_unique", "ms_enriched_rows")
    rows = _rows(tmp_path, "enriched", "customer_id, region, store, amount, label")
    labels = dict(CUSTOMERS)
    assert Counter(rows) == Counter((*row, labels.get(row[0])) for row in ORDERS)


def test_duplicate_join_blocks_output(project, tmp_path):
    report = _run(
        project, tmp_path, "left join orders dengan customers", JOIN, CUSTOMERS + [(1, "Eve")]
    )
    assert report.status == "failed"
    assert {c.name for c in report.checks if not c.passed and c.bad_rows > 0} == {
        "ms_enriched_unique",
        "ms_enriched_rows",
    }
    assert not report.outputs
    assert not list((tmp_path / "out").glob("*.parquet"))


def test_union_all(project, tmp_path):
    report = _run(project, tmp_path, "union all orders dan feb", UNION)
    _passed(report, "ms_sales_rows0", "ms_sales_rows1")
    rows = _rows(tmp_path, "sales", "customer_id, region, store, amount, ms_origin")
    assert Counter(rows) == Counter(
        (*row, i) for i, source in enumerate((ORDERS, FEB)) for row in source
    )


def test_two_level_totals(project, tmp_path):
    report = _run(
        project, tmp_path, "Jumlahkan amount per region dan store lalu total per region", SUM
    )
    _passed(report, "ms_summary_sum0", "ms_summary_sum1")
    stores = defaultdict(int)
    regions = defaultdict(int)
    for _, region, store, amount in ORDERS:
        stores[region, store] += amount
        regions[region] += amount
    detail = _rows(tmp_path, "detail", "region, store, subtotal")
    summary = _rows(tmp_path, "summary", "region, total")
    assert sorted(detail) == sorted((*key, value) for key, value in stores.items())
    assert sorted(summary) == sorted(regions.items())
