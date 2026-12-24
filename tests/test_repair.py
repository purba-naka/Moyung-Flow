from __future__ import annotations

import io
import json

import openpyxl
import pytest
from fastapi.testclient import TestClient
from test_api import CSV, wait_idle, xlsx

from moyung_flow import repair
from moyung_flow.api import create_app

RKAP = """LAPORAN RKAP 2026,,,
Unit: Divisi Operasional,,,
,,,
Keterangan,Jan,Feb,Mar
Pendapatan Jasa,"1.250.000","1.310.500","1.402.000"
Pendapatan Lain,"85.000",-,"92.300"
Beban Pegawai,"(640.000)","(655.000)","(661.200)"
Beban Umum,"(210.400)","(198.000)",n/a
Total,"484.600","457.500","833.100"
,,,
Catatan: angka dalam ribuan rupiah,,,
"""


@pytest.fixture
def client(tmp_path):
    c = TestClient(create_app(tmp_path / "home"))
    c.post("/api/jobs", json={"id": "j1", "title": "T"})
    return c


def up(c, body, role="rkap", name="rkap.csv"):
    data = body if isinstance(body, bytes) else body.encode()
    r = c.post("/api/jobs/j1/files", params={"role": role}, files={"file": (name, data)})
    assert r.status_code == 201, r.text


def found(c, file="F1"):
    r = c.get(f"/api/jobs/j1/files/{file}/repair")
    assert r.status_code == 200, r.text
    return r.json()["found"]


def spec(c):
    return json.loads(c.get("/api/jobs/j1/spec").json()["text"])


def test_a_title_above_the_table_is_found_and_brackets_stay_negative(client):
    up(client, RKAP)
    f = found(client)
    assert f["read_as"][0] == "LAPORAN RKAP 2026"
    assert f["header"] == ["Keterangan", "Jan", "Feb", "Mar"]
    assert f["dropped"] == [
        "LAPORAN RKAP 2026",
        "Unit: Divisi Operasional",
        "Catatan: angka dalam ribuan rupiah",
    ]
    assert [c["type"] for c in f["columns"]] == ["VARCHAR", "DOUBLE", "DOUBLE", "DOUBLE"]
    assert f["rows"] == [
        ["Pendapatan Jasa", 1250000, 1310500, 1402000],
        ["Pendapatan Lain", 85000, None, 92300],
        ["Beban Pegawai", -640000, -655000, -661200],
        ["Beban Umum", -210400, -198000, None],
        ["Total", 484600, 457500, 833100],
    ]
    assert f["numbers"] == [
        {"name": "Jan", "lost": [], "lost_total": 0},
        {"name": "Feb", "lost": [["-", 1]], "lost_total": 1},
        {"name": "Mar", "lost": [["n/a", 1]], "lost_total": 1},
    ]


def test_looking_changes_nothing_and_applying_makes_a_version_that_waits(client):
    up(client, RKAP)
    found(client)
    assert client.get("/api/jobs/j1/spec").json()["version"] == 0
    r = client.post("/api/jobs/j1/files/F1/repair")
    assert r.status_code == 200, r.text
    s = spec(client)
    assert s["sources"]["rkap"]["header"] is False
    assert [x["id"] for x in s["steps"]][:2] == ["rkap_baris", "rkap_judul"]
    assert s["outputs"] == {"rkap_rapi": {"input": "rkap_angka", "format": "parquet"}}
    gates = client.get("/api/jobs/j1/gates").json()["gates"]
    assert any(g["blocking"] and g["blocks"] == "run" for g in gates)
    assert found(client) is None
    assert client.post("/api/jobs/j1/files/F1/repair").status_code == 422
    for g in gates:
        if g["blocking"]:
            client.post("/api/jobs/j1/approve", json={"checkpoint": g["checkpoint"]})
    client.post("/api/jobs/j1/runs")
    wait_idle(client)
    report = client.get("/api/jobs/j1/runs/last").json()["report"]
    assert report["status"] == "ok" and report["outputs"][0]["rows"] == 5


def test_an_existing_pipeline_reads_the_fixed_table(client):
    up(client, 'Item,Harga\npen,"1.250.000"\npad,"2.000.500"\n', role="jual")
    before = {
        "sources": {"jual": {"kind": "csv", "file_role": "jual"}},
        "steps": [{"id": "a", "node": "sort", "inputs": ["jual"], "config": {"by": ["Item"]}}],
        "checks": {"c": {"kind": "row_count", "table": "jual", "min": 1}},
        "outputs": {"o": {"input": "a"}, "mentah": {"input": "jual"}},
    }
    r = client.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(before), "note": "t"})
    assert r.status_code == 200, r.text
    f = found(client)
    assert f["header"] is None and f["decimal"] == ","
    assert client.post("/api/jobs/j1/files/F1/repair").status_code == 200
    s = spec(client)
    assert next(x for x in s["steps"] if x["id"] == "a")["inputs"] == ["jual_angka"]
    assert s["checks"]["c"]["table"] == "jual_angka"
    assert s["outputs"]["mentah"]["input"] == "jual_angka" and set(s["outputs"]) == {"o", "mentah"}
    assert found(client) is None


def test_a_fix_that_would_break_the_pipeline_is_refused_with_the_reason(client):
    up(client, RKAP)
    s = {
        "sources": {"rkap": {"kind": "csv", "file_role": "rkap"}},
        "steps": [
            {"id": "a", "node": "sort", "inputs": ["rkap"], "config": {"by": ["LAPORAN RKAP 2026"]}}
        ],
        "outputs": {"o": {"input": "a"}},
    }
    assert client.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(s)}).status_code == 200
    r = client.post("/api/jobs/j1/files/F1/repair")
    assert r.status_code == 422 and "LAPORAN RKAP 2026" in r.json()["detail"]
    assert client.get("/api/jobs/j1/spec").json()["version"] == 1


@pytest.mark.parametrize(
    ("body", "why"),
    [
        (CSV, "clean file"),
        ('Item,Harga\npen,"85.000"\npad,"92.300"\n', "85.000 may be 85 or 85000"),
        ('Item,A,B\npen,"1.250.000","1,250,000"\n', "both ways of writing numbers"),
        ("Kode,Nama\n007,a\n0123,b\nx1,c\n", "codes with leading zeros"),
        ('Item,Catatan\npen,"1.250.000"\npad,rusak\nink,hilang\n', "mostly text"),
        ("A,B,C\nx,,\ny,1,2\nz,3,4\n", "a full header above a sparse row"),
    ],
)
def test_no_proposal_when_the_file_does_not_settle_it(client, body, why):
    up(client, body)
    assert found(client) is None, why


def test_english_numbers_lose_their_commas(client):
    up(client, 'Item,Price\npen,"1,250.50"\npad,"(2,000.75)"\n')
    f = found(client)
    assert f["decimal"] == "." and f["rows"] == [["pen", 1250.5], ["pad", -2000.75]]


def test_section_headings_between_records_are_kept(client):
    up(client, RKAP.replace("Beban Pegawai", "BEBAN,,,\nBeban Pegawai", 1))
    f = found(client)
    assert ["BEBAN", None, None, None] in f["rows"]
    assert "BEBAN" not in f["dropped"]
    assert not any(str(r[0]).startswith(("LAPORAN", "Unit", "Catatan")) for r in f["rows"])


def test_many_columns_keep_their_names(client):
    months = [f"B{i}" for i in range(1, 13)]
    line = ",".join(['"1.000.000"'] * 12)
    body = "JUDUL" + "," * 12 + "\nNama," + ",".join(months) + f"\na,{line}\nb,{line}\n"
    up(client, body)
    f = found(client)
    assert f["header"] == ["Nama", *months] and f["total"] == 2


def test_a_proposal_that_loses_values_is_withdrawn(client, monkeypatch):
    up(client, RKAP)
    real = repair._steps

    def careless(*a):
        return [s for s in real(*a) if s["node"] != "derive"]

    def rewired(name, *a):
        steps, last = careless(name, *a), name
        for s in steps:
            s["inputs"], last = [last], s["id"]
        return steps

    monkeypatch.setattr(repair, "_steps", rewired)
    assert found(client) is None


def test_only_csv_files_are_looked_at(client):
    up(client, xlsx(), role="buku", name="b.xlsx")
    assert found(client) is None
    assert client.get("/api/jobs/j1/files/F9/repair").status_code == 422


def test_rows_tables_and_bins(client):
    up(client, "Tgl,Qty,Unit\n2026-01-01,1,a\n2026-01-31,13,\n,7,b\n", role="s", name="s.csv")
    r = client.get("/api/jobs/j1/files/F1/rows", params={"strategy": "where", "where": '"Qty" > 5'})
    got = r.json()
    assert got["positions"] == [2, 3] and got["matched"] == 2 and got["total"] == 3
    assert got["rows"] == [["2026-01-31", 13, None], [None, 7, "b"]]
    assert client.get("/api/jobs/j1/files/F1/tables").json()["sheets"] == []
    cols = {
        c["name"]: c
        for c in client.get("/api/jobs/j1/profile", params={"file": "F1", "ref": "F1"}).json()[
            "columns"
        ]
    }
    assert cols["Qty"]["bins"] == [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
    assert cols["Tgl"]["bins"][0] == cols["Tgl"]["bins"][-1] == 1
    assert "bins" not in cols["Unit"]
    up(client, "N\n3\n1\n3\n", role="n", name="n.csv")
    n = client.get("/api/jobs/j1/profile", params={"file": "F2", "ref": "F2"}).json()
    assert n["columns"][0]["bins"] == [1, 0, 2]
    bad = client.get(
        "/api/jobs/j1/files/F1/rows", params={"strategy": "where", "where": "Nope > 1"}
    )
    assert bad.status_code == 422


def test_workbook_tables_can_be_picked_and_read(client):
    up(client, xlsx(), role="buku", name="b.xlsx")
    t = client.get("/api/jobs/j1/files/F1/tables").json()
    assert t["sheet"] == t["sheets"][0]["id"] and t["tables"]
    ref = t["tables"][0]["ref"]
    rows = client.get("/api/jobs/j1/files/F1/rows", params={"ref": ref}).json()
    assert rows["total"] == t["tables"][0]["rows"]
    assert client.get("/api/jobs/j1/files/F1/rows").status_code == 422
    assert client.get("/api/jobs/j1/files/F1/tables", params={"sheet": "F1.S99"}).status_code == 422
    result = client.post("/api/jobs/j1/tools/source_for_region", json={"region_id": ref}).json()
    assert json.loads(result["text"])["sheet"] == {"name": "Sales"}
    assert "combined" not in result


@pytest.fixture
def repeated_book(client):
    wb = openpyxl.Workbook()
    wb.active.title = "Catatan"
    wb.active.append(["Keterangan"])
    for name, tons in [("Unit A", 40), ("Produksi", 100), ("Unit B", 60)]:
        ws = wb.create_sheet(name)
        ws.append(["Periode", "Indikator", "Ton"])
        for month in ["Jan", "Feb"]:
            ws.append([month, "Urea", tons])
    buf = io.BytesIO()
    wb.save(buf)
    up(client, buf.getvalue(), role="rkap", name="produksi.xlsx")
    return client


def test_repeated_sheet_exploration_and_profile_stay_on_selected_sheet(repeated_book):
    c = repeated_book
    for sheet, tons in [(3, 100), (2, 40), (4, 60), (3, 100)]:
        path = "/api/jobs/j1/files/F1"
        tables = c.get(f"{path}/tables", params={"sheet": f"F1.S{sheet}"}).json()["tables"]
        ref = tables[0]["ref"]
        rows = c.get(f"{path}/rows", params={"ref": ref}).json()
        assert rows["total"] == tables[0]["rows"] == 2
        assert rows["rows"] == [["Jan", "Urea", tons], ["Feb", "Urea", tons]]
        prof = c.get("/api/jobs/j1/profile", params={"file": "F1", "ref": ref}).json()
        assert prof["rows"] == 2
        assert [col["name"] for col in prof["columns"]] == ["Periode", "Indikator", "Ton"]
        assert prof["columns"][2]["max"] == tons


def test_repeated_sheet_source_is_single_unless_combined_explicitly(repeated_book):
    c = repeated_book
    result = c.post("/api/jobs/j1/tools/source_for_region", json={"region_id": "F1.S3.R1"}).json()
    single = json.loads(result["text"])
    assert single["sheet"] == {"name": "Produksi"}
    assert result["combined"]["sheets"] == ["Unit A", "Produksi", "Unit B"]
    combined = result["combined"]["source"]
    assert combined["sheet"]["sheet_column"] == "source_sheet"
    assert combined["region"] == single["region"]
    assert combined["file_role"] == single["file_role"] == "rkap"
    pipeline = {
        "sources": {"produksi": single, "gabungan": combined},
        "outputs": {"satu": {"input": "produksi"}, "semua": {"input": "gabungan"}},
    }
    r = c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(pipeline), "note": "uji"})
    assert r.status_code == 200, r.text
    for gate in c.get("/api/jobs/j1/gates").json()["gates"]:
        if gate["blocking"]:
            c.post(
                "/api/jobs/j1/approve", json={"checkpoint": gate["checkpoint"], "ref": gate["ref"]}
            )
    assert c.post("/api/jobs/j1/runs").status_code == 202
    wait_idle(c)
    one = c.get("/api/jobs/j1/outputs/satu/sample").json()
    both = c.get("/api/jobs/j1/outputs/semua/sample").json()
    assert sum(row[-1] for row in one["rows"]) == 200
    assert sum(row[-1] for row in both["rows"]) == 400
    assert {row[0] for row in both["rows"]} == {"Unit A", "Produksi", "Unit B"}
