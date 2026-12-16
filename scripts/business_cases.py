import csv
import json
from collections import Counter
from dataclasses import dataclass
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

import duckdb
from moyung.engine import run
from moyung.pipeline import parse_spec
from openpyxl import Workbook


@dataclass(frozen=True)
class Source:
    rows: tuple
    config: dict
    merge: str = ""

    def save(self, root: Path, role: str):
        if self.config.get("kind") == "csv":
            path = root / f"{role}.csv"
            with path.open("w", newline="", encoding="utf-8") as stream:
                csv.writer(stream, delimiter=self.config.get("delimiter", ",")).writerows(self.rows)
        else:
            path = root / f"{role}.xlsx"
            book = Workbook()
            book.remove(book.active)
            for title, rows in self.rows:
                sheet = book.create_sheet(title)
                for row in rows:
                    sheet.append(row)
                if self.merge:
                    sheet.merge_cells(self.merge)
            book.save(path)
        return str(path)


def data(header, *rows, **options):
    return Source((header.split(), *rows), {"kind": "csv", **options})


def excel(anchor, *rows, merge="", headers=1):
    return Source(
        (("Report", rows),),
        {
            "sheet": {"name": "Report"},
            "region": {"header_anchor": anchor.split(), "header_rows": headers},
        },
        merge,
    )


def where(expr):
    return "filter", {"where": expr}


def derive(name, expr):
    return "derive", {"name": name, "expr": expr}


def group(keys, **metrics):
    aggs = []
    for name, metric in metrics.items():
        fn, _, column = metric.partition(" ")
        aggs.append({"fn": fn, "name": name, **({"column": column} if column else {})})
    return "group_by", {"by": keys.split(), "aggs": aggs}


def window(name, fn, partition="", order="", column=None):
    return "window", {
        "name": name,
        "fn": fn,
        "partition_by": partition.split(),
        "order_by": order.split(),
        "column": column,
    }


def join(keys, how="inner"):
    return "join", {"on": keys.split(), "how": how}


@dataclass(frozen=True)
class Case:
    id: str
    sources: tuple[Source, ...]
    columns: list[str]
    expected: list[tuple]
    steps: tuple
    ordered: bool

    @property
    def spec(self):
        sources = {
            f"raw{i}": dict(file_role=f"raw{i}", **source.config)
            for i, source in enumerate(self.sources)
        }
        steps = []
        inputs = list(sources)
        for i, (node, config) in enumerate((*self.steps, ("select", {"columns": self.columns}))):
            steps.append({"id": f"step{i}", "node": node, "config": config, "inputs": inputs})
            inputs = [f"step{i}"]
        return {"sources": sources, "steps": steps, "outputs": {"result": {"input": inputs[0]}}}

    def validate(self):
        with TemporaryDirectory(prefix="business-") as temp:
            root = Path(temp)
            spec = self.spec
            files = {
                name: source.save(root, name)
                for name, source in zip(spec["sources"], self.sources, strict=True)
            }
            report = run(parse_spec(json.dumps(spec)), files, root / "out")
            assert report.status == "ok", (self.id, report.issues)
            (output,) = report.outputs
            assert (output.name, output.rows, output.columns) == (
                "result",
                len(self.expected),
                len(self.columns),
            )
            with duckdb.connect() as db:
                table = db.read_parquet(str(root / "out" / "result.parquet"))
                assert table.columns == self.columns
                actual = table.fetchall()
            if self.ordered:
                assert actual == self.expected, (self.id, actual)
            else:
                assert Counter(actual) == Counter(self.expected), (self.id, actual)


def cases() -> list[Case]:
    result = []

    def add(identifier, source, columns, expected, *steps, ordered=False):
        sources = (source,) if isinstance(source, Source) else source
        result.append(Case(identifier, sources, columns.split(), expected, steps, ordered))

    sales = data(
        "ticket buyer channel sku units price discount state daynum",
        ("A", "Liz", "web", "tea", 2, 10, 2, "paid", 1),
        ("B", "Bo", "shop", "tea", 1, 12, 0, "paid", 2),
        ("C", "Liz", "web", "jam", 3, 5, 0, "paid", 4),
        ("D", "Kai", "shop", "jam", 5, 5, 5, "void", 3),
        ("E", "Bo", "web", "tea", 1, 10, 0, "refund", 5),
        ("F", "Mia", "shop", "tea", 1, 12, 2, "paid", 6),
    )
    paid = where("state='paid'")
    net = derive("net", "units*price-discount")
    add(
        "dev-sales-channel-receipts",
        sales,
        "channel revenue",
        [("web", 33), ("shop", 22)],
        paid,
        net,
        group("channel", revenue="sum net"),
    )
    add(
        "dev-sales-repeat-buyers",
        sales,
        "buyer purchases",
        [("Liz", 2)],
        paid,
        group("buyer", purchases="count_rows"),
        where("purchases>1"),
    )
    add(
        "dev-sales-promo-leakage",
        sales,
        "ticket reduction",
        [("A", 2), ("F", 2)],
        paid,
        where("discount>0"),
        ("rename", {"mapping": {"discount": "reduction"}}),
    )
    add(
        "dev-sales-reversed-demand",
        sales,
        "sku state units",
        [("jam", "void", 5), ("tea", "refund", 1)],
        where("state!='paid'"),
        group("sku state", units="sum units"),
    )
    add(
        "dev-sales-realized-unit-price",
        sales,
        "sku realized",
        [("tea", 10), ("jam", 5)],
        paid,
        net,
        group("sku", amount="sum net", volume="sum units"),
        derive("realized", "amount/volume"),
    )
    add(
        "dev-sales-channel-reach",
        sales,
        "channel customers tickets",
        [("web", 1, 2), ("shop", 2, 2)],
        paid,
        group("channel", customers="count_distinct buyer", tickets="count_rows"),
    )
    add(
        "dev-sales-best-ticket-per-channel",
        sales,
        "channel ticket",
        [("web", "A"), ("shop", "B")],
        paid,
        net,
        window("place", "rank", "channel", "-net"),
        where("place=1"),
    )
    add(
        "dev-sales-first-purchase-sku",
        sales,
        "buyer sku",
        [("Liz", "tea"), ("Bo", "tea"), ("Mia", "tea")],
        paid,
        window("seq", "row_number", "buyer", "daynum"),
        where("seq=1"),
    )
    add(
        "dev-sales-price-spread",
        sales,
        "sku spread",
        [("tea", 2), ("jam", 0)],
        paid,
        group("sku", lo="min price", hi="max price"),
        derive("spread", "hi-lo"),
    )
    add(
        "dev-sales-refund-adjusted-cash",
        sales,
        "cash",
        [(45,)],
        where("state!='void'"),
        net,
        derive("signed_net", "case when state='refund' then -net else net end"),
        group("", cash="sum signed_net"),
    )
    add(
        "dev-sales-bulk-dispatch-queue",
        sales,
        "ticket units",
        [("C", 3), ("A", 2)],
        paid,
        where("units>=2"),
        ("sort", {"by": ["-units"]}),
        ordered=True,
    )
    funnel = data(
        "rep lead stage value daynum",
        ("Jo", "L1", "won", 80, 1),
        ("Jo", "L2", "lost", 40, 2),
        ("Ali", "L3", "open", 100, 3),
        ("Ali", "L4", "won", 20, 4),
        ("Jo", "L5", "open", 50, 6),
    )
    add(
        "holdout-sales-close-rate",
        funnel,
        "rep rate",
        [("Jo", 0.5), ("Ali", 1)],
        where("stage!='open'"),
        derive("win", "case when stage='won' then 1 else 0 end"),
        group("rep", rate="avg win"),
    )
    add(
        "holdout-sales-weighted-forecast",
        funnel,
        "rep forecast",
        [("Jo", 105), ("Ali", 70)],
        derive("weighted", "case stage when 'open' then value/2 when 'won' then value else 0 end"),
        group("rep", forecast="sum weighted"),
    )
    add(
        "holdout-sales-stale-leads",
        funnel,
        "lead age_days",
        [("L3", 5)],
        where("stage='open'"),
        derive("age_days", "8-daynum"),
        where("age_days>=5"),
    )
    add(
        "holdout-sales-quota-crossing",
        funnel,
        "lead booked",
        [("L4", 100)],
        where("stage='won'"),
        window("booked", "sum", "", "daynum", "value"),
        where("booked>=100 and booked-value<100"),
    )

    stock = data(
        "sku site shelf reserved incoming target cost",
        ("A", "N", 10, 4, 0, 8, 5),
        ("A", "S", 3, 5, 6, 4, 5),
        ("B", "N", 0, 0, 0, 5, 2),
        ("B", "S", 14, 2, 0, 6, 2),
        ("C", "S", 6, 0, 1, 6, 4),
    )
    free = derive("free_units", "shelf-reserved")
    add(
        "dev-inventory-backorders",
        stock,
        "sku site shortage",
        [("A", "S", 2)],
        where("reserved>shelf"),
        derive("shortage", "reserved-shelf"),
    )
    add(
        "dev-inventory-replenish-after-transit",
        stock,
        "sku site buy",
        [("A", "N", 2), ("B", "N", 5)],
        free,
        derive("buy", "target-incoming-free_units"),
        where("buy>0"),
    )
    add(
        "dev-inventory-site-valuation",
        stock,
        "site capital",
        [("N", 50), ("S", 67)],
        derive("worth", "shelf*cost"),
        group("site", capital="sum worth"),
    )
    add(
        "dev-inventory-transfer-donors",
        stock,
        "sku site surplus",
        [("B", "S", 6)],
        free,
        where("free_units>target"),
        derive("surplus", "free_units-target"),
    )
    add(
        "dev-inventory-empty-uncovered-bins",
        stock,
        "site sku",
        [("N", "B")],
        where("shelf=0 and incoming=0"),
    )
    add(
        "dev-inventory-reservation-load",
        stock,
        "site load",
        [("N", 0.4), ("S", 7 / 23)],
        group("site", held="sum reserved", stored="sum shelf"),
        derive("load", "held/stored"),
    )
    add(
        "dev-inventory-single-site-risk",
        stock,
        "sku locations",
        [("B", 1), ("C", 1)],
        where("shelf>0"),
        group("sku", locations="count_distinct site"),
        where("locations=1"),
    )
    add(
        "dev-inventory-network-buffer",
        stock,
        "sku buffer",
        [("A", -2), ("B", 1), ("C", 1)],
        free,
        derive("gap", "free_units+incoming-target"),
        group("sku", buffer="sum gap"),
    )
    add(
        "dev-inventory-warehouse-grid",
        stock,
        "sku N S",
        [("A", 10, 3), ("B", 0, 14), ("C", None, 6)],
        ("pivot", {"by": ["sku"], "column": "site", "value": "shelf", "values": ["N", "S"]}),
    )
    add(
        "dev-inventory-pick-site",
        stock,
        "sku site",
        [("A", "N"), ("B", "S"), ("C", "S")],
        free,
        window("priority", "row_number", "sku", "-free_units site"),
        where("priority=1"),
    )
    add(
        "dev-inventory-dock-workload",
        stock,
        "site lines inbound",
        [("S", 2, 7)],
        where("incoming>0"),
        group("site", lines="count_rows", inbound="sum incoming"),
    )
    moves = data(
        "sku daynum delta reason",
        ("A", 1, 6, "receipt"),
        ("A", 3, -8, "sold"),
        ("B", 2, 10, "receipt"),
        ("A", 5, 5, "receipt"),
        ("B", 7, -2, "damage"),
        ("B", 8, -3, "sold"),
    )
    add(
        "holdout-inventory-transient-deficit",
        moves,
        "sku daynum balance",
        [("A", 3, -2)],
        window("balance", "sum", "sku", "daynum", "delta"),
        where("balance<0"),
    )
    add(
        "holdout-inventory-receipt-interval",
        moves,
        "sku days",
        [("A", 4)],
        where("reason='receipt'"),
        window("prev", "lag", "sku", "daynum", "daynum"),
        where("prev is not null"),
        derive("days", "daynum-prev"),
    )
    add(
        "holdout-inventory-loss-mix",
        moves,
        "reason share",
        [("sold", 11 / 13), ("damage", 2 / 13)],
        where("delta<0"),
        group("reason", outgoing="sum delta"),
        window("share", "share", column="outgoing"),
    )
    add(
        "holdout-inventory-static-days",
        moves,
        "sku idle",
        [("A", 5), ("B", 2)],
        group("sku", latest="max daynum"),
        derive("idle", "10-latest"),
    )

    bills = data(
        "invoice client billed settled overdue currency",
        ("I1", "A", 100, 60, 40, "USD"),
        ("I2", "B", 80, 80, 20, "USD"),
        ("I3", "A", 50, 0, -5, "EUR"),
        ("I4", "B", 90, 100, 2, "EUR"),
        ("I5", "C", 60, 0, 30, "USD"),
    )
    due = derive("due", "billed-settled")
    add(
        "dev-finance-credit-memos",
        bills,
        "invoice credit",
        [("I4", 10)],
        where("settled>billed"),
        derive("credit", "settled-billed"),
    )
    add(
        "dev-finance-aging-buckets",
        bills,
        "currency bucket exposure",
        [("USD", "late", 40), ("USD", "recent", 60), ("EUR", "current", 50)],
        due,
        where("due>0"),
        derive(
            "bucket",
            "case when overdue>30 then 'late' when overdue>0 then 'recent' else 'current' end",
        ),
        group("currency bucket", exposure="sum due"),
    )
    add(
        "dev-finance-partial-collection",
        bills,
        "invoice fraction",
        [("I1", 0.6)],
        where("settled>0 and settled<billed"),
        derive("fraction", "settled/billed"),
    )
    add(
        "dev-finance-chase-priority",
        bills,
        "client invoice",
        [("A", "I1"), ("C", "I5")],
        where("overdue>0 and billed>settled"),
        ("sort", {"by": ["-overdue"]}),
        ordered=True,
    )
    add(
        "dev-finance-cross-currency-clients",
        bills,
        "client currencies",
        [("A", 2), ("B", 2)],
        group("client", currencies="count_distinct currency"),
        where("currencies>1"),
    )
    add(
        "dev-finance-doubtful-debt-reserve",
        bills,
        "currency provision",
        [("USD", 13)],
        due,
        where("due>0 and overdue>0"),
        derive("risk", "case when overdue>30 then due/4 else due/20 end"),
        group("currency", provision="sum risk"),
    )
    journal = data(
        "entry acct period amount",
        ("J1", "cash", 1, 100),
        ("J1", "income", 1, -100),
        ("J2", "cash", 1, -30),
        ("J2", "rent", 1, 30),
        ("J3", "cash", 2, -90),
        ("J3", "rent", 2, 85),
        ("J4", "cash", 2, 10),
        ("J4", "income", 2, -10),
    )
    add(
        "dev-finance-unbalanced-postings",
        journal,
        "entry difference",
        [("J3", -5)],
        group("entry", difference="sum amount"),
        where("difference<>0"),
    )
    add(
        "dev-finance-monthly-pnl",
        journal,
        "period profit",
        [(1, 70), (2, -75)],
        where("acct!='cash'"),
        group("period", expenses_net="sum amount"),
        derive("profit", "-expenses_net"),
    )
    add(
        "dev-finance-cash-trough",
        journal,
        "entry balance",
        [("J3", -20)],
        where("acct='cash'"),
        window("balance", "sum", "", "entry", "amount"),
        window("low", "rank", "", "balance"),
        where("low=1"),
    )
    add(
        "dev-finance-rent-escalation",
        journal,
        "period increase",
        [(2, 55)],
        where("acct='rent'"),
        window("prior", "lag", "", "period", "amount"),
        derive("increase", "amount-prior"),
        where("increase>0"),
    )
    add(
        "dev-finance-gross-cash-flows",
        journal,
        "period receipts payments",
        [(1, 100, 30), (2, 10, 90)],
        where("acct='cash'"),
        derive("inflow", "greatest(amount,0)"),
        derive("outflow", "greatest(-amount,0)"),
        group("period", receipts="sum inflow", payments="sum outflow"),
    )
    spend = data(
        "dept vendor receipt amount budget",
        ("Ops", "M", "R1", 40, 100),
        ("Ops", "M", "R1", 40, 100),
        ("Ops", "N", "R2", 70, 100),
        ("HR", "M", "R3", 30, 80),
        ("HR", "M", "R4", 30, 80),
    )
    add(
        "holdout-finance-budget-overrun",
        spend,
        "dept excess",
        [("Ops", 10)],
        ("dedupe", {"keys": ["receipt"]}),
        group("dept", spent="sum amount", cap="max budget"),
        derive("excess", "spent-cap"),
        where("excess>0"),
    )
    add(
        "holdout-finance-duplicate-liability",
        spend,
        "receipt at_risk",
        [("R1", 40)],
        group("receipt", copies="count_rows", cost="max amount"),
        where("copies>1"),
        derive("at_risk", "(copies-1)*cost"),
    )
    add(
        "holdout-finance-split-approval",
        spend,
        "vendor dept total",
        [("M", "HR", 60)],
        ("dedupe", {}),
        group("vendor dept", total="sum amount", largest="max amount"),
        where("largest<50 and total>=50"),
    )
    add(
        "holdout-finance-supplier-dependence",
        spend,
        "dept vendor fraction",
        [("HR", "M", 1), ("Ops", "N", 70 / 110)],
        ("dedupe", {}),
        group("dept vendor", cost="sum amount"),
        window("fraction", "share", "dept", column="cost"),
        where("fraction>0.6"),
    )

    add(
        "dev-dirty-banner-offset",
        excel("sku qty", ["Internal report"], ["as of Monday"], ["sku", "qty"], ["T", 3], ["P", 4]),
        "sku qty",
        [("T", 3), ("P", 4)],
    )
    add(
        "dev-dirty-merged-heading",
        excel(
            "Plan Actual Qty",
            ["Plan", None, "Actual"],
            ["Qty", "Cost", "Qty"],
            [5, 10, 3],
            [7, 20, 8],
            merge="A1:B1",
            headers=2,
        ),
        "Plan|Qty Plan|Cost Actual|Qty",
        [(5, 10, 3), (7, 20, 8)],
    )
    add(
        "dev-dirty-footer-exclusion",
        excel("item units", ["item", "units"], ["tea", 5], ["milk", 3], ["TOTAL", 8]),
        "total",
        [(8,)],
        where("item<>'TOTAL'"),
        group("", total="sum units"),
    )
    add(
        "dev-dirty-repeated-print-header",
        excel("code price", ["code", "price"], ["X", 12], ["code", "price"], ["Y", 8]),
        "code price",
        [("X", 12), ("Y", 8)],
        where("code<>'code'"),
        ("cast", {"types": {"price": "BIGINT"}}),
    )
    add(
        "dev-dirty-zero-padded-accounts",
        data("acct fee", ("001", 2), ("01", 4), ("001", 5), types={"acct": "text"}),
        "acct fees",
        [("001", 7), ("01", 4)],
        group("acct", fees="sum fee"),
    )
    add(
        "dev-dirty-decimal-comma",
        data("sku price", ("X", "12,50"), ("Y", "-3,25"), ("Z", None), delimiter=";", decimal=","),
        "sku price",
        [("X", 12.5), ("Y", -3.25), ("Z", None)],
    )
    add(
        "dev-dirty-quoted-notes",
        data("ref note", ("A", "ACME, Inc."), ("B", 'say "hi"'), ("C", "one\ntwo")),
        "ref note",
        [("A", "ACME, Inc."), ("B", 'say "hi"'), ("C", "one\ntwo")],
    )
    add(
        "dev-dirty-casefold-skus",
        data("code qty", (" tea", 3), ("TEA ", 2), ("Jam", 4)),
        "sku qty",
        [("TEA", 5), ("JAM", 4)],
        derive("sku", "upper(trim(code))"),
        group("sku", qty="sum qty"),
    )
    add(
        "dev-dirty-ambiguous-dmy",
        data("stamp", ("04/03/2025",), ("03/04/2025",), types={"stamp": "text"}),
        "posted",
        [(date(2025, 3, 4),), (date(2025, 4, 3),)],
        derive("posted", "cast(strptime(stamp,'%d/%m/%Y') as date)"),
    )
    add(
        "dev-dirty-invalid-quantity-quarantine",
        data("item qty", ("A", "bad"), ("B", "0"), ("C", "-2"), ("D", None)),
        "item",
        [("A",)],
        where("qty is not null"),
        ("cast", {"types": {"qty": "BIGINT"}}),
        where("qty is null"),
    )
    add(
        "dev-dirty-missing-sales-owner",
        excel("rep sales", ["rep", "sales"], ["Ali", 10], [None, 6], [None, 4]),
        "rep total",
        [("Ali", 10), ("Unassigned", 10)],
        ("fill_missing", {"values": {"rep": "Unassigned"}}),
        group("rep", total="sum sales"),
    )
    periods = Source(
        tuple(
            (title, [["sku", "units"], *rows])
            for title, rows in [
                ("2024 draft", [["A", 99]]),
                ("2024", [["A", 2], ["A", 2]]),
                ("2025", [["A", 3], ["B", 4]]),
            ]
        ),
        {
            "sheet": {"name_regex": "[0-9]{4}", "sheet_column": "year_label"},
            "region": {"header_anchor": ["sku", "units"]},
        },
    )
    add(
        "holdout-dirty-draft-tabs",
        periods,
        "year_label sku units",
        [("2024", "A", 2), ("2024", "A", 2), ("2025", "A", 3), ("2025", "B", 4)],
    )
    add(
        "holdout-dirty-latest-revision",
        excel("id rev fee", ["id", "rev", "fee"], ["A", 1, 9], ["B", 1, 5], ["A", 2, 7]),
        "id fee",
        [("A", 7), ("B", 5)],
        ("sort", {"by": ["-rev"]}),
        ("dedupe", {"keys": ["id"]}),
    )
    add(
        "holdout-dirty-accounting-negatives",
        data("raw_amt", ("(150)",), ("35",), ("(2)",)),
        "amt",
        [(-150,), (35,), (-2,)],
        derive("amt", "cast(replace(replace(raw_amt,'(','-'),')','') as integer)"),
    )
    add(
        "holdout-dirty-sentinel-completeness",
        data("site reading", ("N", -999), ("N", 0), ("S", None), ("S", 12)),
        "site known samples",
        [("N", 1, 2), ("S", 1, 2)],
        derive("clean", "case when reading<>-999 then reading end"),
        group("site", known="count clean", samples="count_rows"),
    )

    orders = data(
        "sale sku site qty",
        ("A", "X", "N", 2),
        ("B", "Y", "S", 4),
        ("C", "X", "S", 3),
        ("D", "Z", "N", 1),
    )
    prices = data("sku site price", ("X", "N", 10), ("X", "S", 12), ("Y", "S", 5), ("W", "S", 8))
    add(
        "dev-multi-regional-pricing",
        (orders, prices),
        "sale value",
        [("A", 20), ("B", 20), ("C", 36)],
        join("sku site"),
        derive("value", "qty*price"),
    )
    catalog = excel(
        "sku category", ["sku", "category"], ["X", "food"], ["Y", "drink"], ["W", "paper"]
    )
    add(
        "dev-multi-orphan-orders",
        (orders, catalog),
        "sale sku",
        [("D", "Z")],
        join("sku", "left"),
        where("category is null"),
    )
    returns = data("sale returned", ("A", 1), ("C", 3), ("Q", 2))
    add(
        "dev-multi-return-reconciliation",
        (orders, returns),
        "sale discrepancy",
        [("C", "full"), ("Q", "unknown")],
        join("sale", "full"),
        where("qty is null or qty=returned"),
        derive("discrepancy", "case when qty is null then 'unknown' else 'full' end"),
    )
    splits = data("sale pack", ("A", "p1"), ("A", "p2"), ("C", "p3"))
    add(
        "dev-multi-split-shipments",
        (orders, splits),
        "site parcels orders",
        [("N", 2, 1), ("S", 1, 1)],
        join("sale"),
        group("site", parcels="count_rows", orders="count_distinct sale"),
    )
    add(
        "dev-multi-branch-consolidation",
        (
            data("sku qty", ("X", 1), ("X", 1)),
            data("qty sku", (3, "X"), (5, "Y")),
            data("sku qty", ("Y", 4)),
        ),
        "sku units",
        [("X", 5), ("Y", 9)],
        ("union", {"by": "name"}),
        group("sku", units="sum qty"),
    )
    add(
        "dev-multi-overlapping-exports",
        (data("ticket fee", ("A", 5), ("B", 7)), data("ticket fee", ("B", 7), ("C", 7))),
        "tickets fees",
        [(3, 19)],
        ("union", {"distinct": True}),
        group("", tickets="count_rows", fees="sum fee"),
    )
    add(
        "dev-multi-vendor-code-map",
        (orders, data("external supplier", ("X", "ABC"), ("Z", "ABC"), ("Y", "DEF"))),
        "supplier units",
        [("ABC", 6), ("DEF", 4)],
        ("join", {"on": [{"left": "sku", "right": "external"}]}),
        group("supplier", units="sum qty"),
    )
    add(
        "holdout-multi-legacy-layout",
        (data("dept cost", ("IT", 4)), data("division spend", ("HR", 7), ("IT", 9))),
        "dept cost",
        [("IT", 4), ("HR", 7), ("IT", 9)],
        ("union", {"by": "position"}),
    )
    add(
        "holdout-multi-default-tariff",
        (data("zone kilos", ("A", 2), (None, 4), ("B", 3)), data("zone rate", ("A", 5), (None, 2))),
        "zone fee",
        [("A", 10), (None, 8), ("B", None)],
        ("join", {"on": ["zone"], "how": "left", "null_equal": True}),
        derive("fee", "kilos*rate"),
    )
    add(
        "holdout-multi-payment-shortfall",
        (
            data("bill face", ("A", 10), ("B", 20), ("C", 6)),
            data("bill paid", ("A", 4), ("A", 6), ("B", 8)),
        ),
        "bill remaining",
        [("B", 12), ("C", 6)],
        join("bill", "left"),
        ("fill_missing", {"values": {"paid": 0}}),
        group("bill", total="max face", received="sum paid"),
        derive("remaining", "total-received"),
        where("remaining>0"),
    )
    return result
