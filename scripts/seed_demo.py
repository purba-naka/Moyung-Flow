"""Isi data demo ke server Moyung Flow yang sedang jalan (bawaan http://127.0.0.1:8000).

    uv run python scripts/seed_demo.py [--api http://127.0.0.1:8000]

Membuat beberapa proyek dalam keadaan berbeda: belum ada spec, sudah run (dengan check gagal),
dan tertahan persetujuan. Proyek yang sudah ada dilewati.
"""

from __future__ import annotations

import argparse
import json
import random
import time
import urllib.error
import urllib.request
import uuid

API = "http://127.0.0.1:8000"


def call(method: str, path: str, data: dict | None = None, raw: tuple[str, bytes] | None = None):
    headers: dict[str, str] = {}
    body = None
    if raw:
        name, content = raw
        boundary = uuid.uuid4().hex
        body = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\n'
            "Content-Type: application/octet-stream\r\n\r\n"
        ).encode() + content + f"\r\n--{boundary}--\r\n".encode()
        headers["Content-Type"] = f"multipart/form-data; boundary={boundary}"
    elif data is not None:
        body = json.dumps(data).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(API + path, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            text = r.read().decode()
            return json.loads(text) if text else None
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{method} {path}: {e.code} {e.read().decode()}") from None


def upload(job: str, name: str, content: str, role: str) -> None:
    call("POST", f"/api/jobs/{job}/files?role={role}", raw=(name, content.encode("utf-8")))


def save_spec(job: str, spec: dict, note: str) -> None:
    call("PUT", f"/api/jobs/{job}/spec", {"spec_json": json.dumps(spec), "note": note})


def approve_blocking(job: str, blocks: str = "run") -> None:
    for g in call("GET", f"/api/jobs/{job}/gates")["gates"]:
        if g["blocking"] and (blocks == "any" or g["blocks"] == blocks):
            call("POST", f"/api/jobs/{job}/approve", {"checkpoint": g["checkpoint"], "ref": g["ref"] or ""})


def run(job: str) -> None:
    call("POST", f"/api/jobs/{job}/runs")
    for _ in range(120):
        if not call("GET", f"/api/jobs/{job}")["running"]:
            return
        time.sleep(0.5)
    raise SystemExit(f"run {job} tidak selesai")


def sales_csv(rows: int, seed: int) -> str:
    rnd = random.Random(seed)
    items = ["pena", "tinta", "buku", "map", "stapler", "kertas A4", "spidol", "penggaris"]
    units = ["Jakarta", "Bandung", "Surabaya", "Medan"]
    lines = ["Tanggal,Unit,Item,Qty,Harga"]
    for i in range(rows):
        qty = rnd.choice([0, 1, 2, 3, 5, 8, 12, 20])
        lines.append(f"2026-11-{1 + i % 28:02d},{rnd.choice(units)},{rnd.choice(items)},{qty},{rnd.randint(2, 90) * 1000}")
    return "\n".join(lines) + "\n"


MESSY_CSV = (
    "LAPORAN RKAP 2026,,,\n"
    "Unit: Divisi Operasional,,,\n"
    ",,,\n"
    "Keterangan,Jan,Feb,Mar\n"
    "Pendapatan Jasa,\"1.250.000\",\"1.310.500\",\"1.402.000\"\n"
    "Pendapatan Lain,\"85.000\",-,\"92.300\"\n"
    "Beban Pegawai,\"(640.000)\",\"(655.000)\",\"(661.200)\"\n"
    "Beban Umum,\"(210.400)\",\"(198.000)\",n/a\n"
    "Total,\"484.600\",\"457.500\",\"833.100\"\n"
    ",,,\n"
    "Catatan: angka dalam ribuan rupiah,,,\n"
)

SALES_SPEC = {
    "sources": {"penjualan": {"kind": "csv", "file_role": "penjualan"}},
    "steps": [
        {"id": "terjual", "node": "filter", "inputs": ["penjualan"], "config": {"where": '"Qty" > 0'}},
        {"id": "besar", "node": "filter", "inputs": ["terjual"], "config": {"where": '"Qty" >= 8'}},
    ],
    "checks": {
        "qty_terisi": {"kind": "not_null", "table": "terjual", "columns": ["Qty"]},
        "cukup_banyak": {"kind": "row_count", "table": "besar", "min": 500},
    },
    "outputs": {"penjualan_bersih": {"input": "terjual"}, "pesanan_besar": {"input": "besar"}},
}

LOAD_SPEC = {
    "sources": {"stok": {"kind": "csv", "file_role": "stok"}},
    "steps": [{"id": "ada", "node": "filter", "inputs": ["stok"], "config": {"where": '"Qty" > 0'}}],
    "outputs": {"stok_out": {"input": "ada", "load": {"table": "T_STOK", "mode": "merge", "keys": ["Item"]}}},
}

PROJECTS = ["demo-penjualan", "demo-rkap-berantakan", "demo-gudang"]


def main() -> None:
    global API
    ap = argparse.ArgumentParser()
    ap.add_argument("--api", default=API)
    a = ap.parse_args()
    API = a.api.rstrip("/")

    existing = {j["id"] for j in call("GET", "/api/jobs")}

    if "demo-penjualan" not in existing:
        print("demo-penjualan: 3 run, 1 check gagal, tabel 400 baris")
        call("POST", "/api/jobs", {"id": "demo-penjualan", "title": "Penjualan ATK cabang"})
        upload("demo-penjualan", "penjualan_nov.csv", sales_csv(400, 1), "penjualan")
        save_spec("demo-penjualan", SALES_SPEC, "spec awal: buang qty 0, pisahkan pesanan besar")
        for _ in range(2):
            approve_blocking("demo-penjualan")
            run("demo-penjualan")
        relaxed = json.loads(json.dumps(SALES_SPEC))
        relaxed["checks"]["cukup_banyak"]["min"] = 20
        save_spec("demo-penjualan", relaxed, "longgarkan batas pesanan besar")
        approve_blocking("demo-penjualan")
        run("demo-penjualan")

    if "demo-rkap-berantakan" not in existing:
        print("demo-rkap-berantakan: file berantakan, belum ada spec (untuk Discovery/co-pilot)")
        call("POST", "/api/jobs", {"id": "demo-rkap-berantakan", "title": "RKAP divisi (file berantakan)"})
        upload("demo-rkap-berantakan", "rkap_2026.csv", MESSY_CSV, "rkap")

    if "demo-gudang" not in existing:
        print("demo-gudang: spec dengan load, tertahan persetujuan")
        call("POST", "/api/jobs", {"id": "demo-gudang", "title": "Stok gudang ke database"})
        upload("demo-gudang", "stok.csv", sales_csv(60, 7).replace("Tanggal,Unit,", "Tanggal,Gudang,"), "stok")
        save_spec("demo-gudang", LOAD_SPEC, "spec stok untuk dimuat ke T_STOK")

    print("selesai:", ", ".join(PROJECTS))


if __name__ == "__main__":
    main()
