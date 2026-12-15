from __future__ import annotations

import csv
import io
import json
from dataclasses import dataclass
from statistics import mean


@dataclass(frozen=True)
class Dataset:
    filename: str
    key: str
    amount: str
    rows: tuple[tuple[str, int | None], ...]
    step: str
    threshold: int
    output: str
    split: str = "dev"

    @property
    def data(self) -> bytes:
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        writer.writerow((self.key, self.amount))
        writer.writerows(self.rows)
        return buf.getvalue().encode()

    @property
    def where(self) -> str:
        return f'"{self.amount}" > {self.threshold}'

    @property
    def spec(self) -> dict:
        return {
            "sources": {"raw": {"kind": "csv", "file_role": "input"}},
            "steps": [
                {
                    "id": self.step,
                    "node": "filter",
                    "inputs": ["raw"],
                    "config": {"where": self.where},
                }
            ],
            "outputs": {self.output: {"input": self.step}},
            "checks": {"known": {"kind": "not_null", "table": self.step, "columns": [self.key]}},
        }


DATASETS = (
    Dataset(
        "orders.csv",
        "Product",
        "Units",
        (("book", 4), ("pen", 1), ("pad", 7)),
        "picked",
        2,
        "orders_out",
    ),
    Dataset(
        "stok gudang.csv",
        "Kode Barang",
        "Stok Akhir",
        (("A", 0), ("B", -3), ("A", 0), ("C", 9)),
        "tersedia",
        0,
        "stok",
    ),
    Dataset(
        "refund.csv",
        "Code",
        "Net",
        (("east", None), ("east", -2), ("west", 6)),
        "positive",
        8,
        "refunds",
    ),
    Dataset(
        "F1 cabang.csv",
        "Kota",
        "Jumlah",
        (("Solo", 12), ("Solo", 12), ("Bogor", 3)),
        "tinggi",
        5,
        "laporan",
        "holdout",
    ),
    Dataset(
        "north west.csv",
        "Shop",
        "Net Qty",
        (("A,B", 40), ("E", 1), ("F", None), ("G", 14)),
        "eligible",
        13,
        "exported",
        "holdout",
    ),
)


@dataclass(frozen=True)
class Case:
    id: str
    dataset: int
    group: str
    role: str
    task: str
    prompt: str
    expected: str
    tool: str = ""
    args: str = "{}"
    status: str = "answer"

    @property
    def source(self) -> Dataset:
        return DATASETS[self.dataset]


def cases() -> list[Case]:
    result = []
    for i, d in enumerate(DATASETS):
        numbers = [n for _, n in d.rows if n is not None]
        types = f"{d.key} VARCHAR, {d.amount} BIGINT"
        mapping = f"{d.output} ← {d.step}"
        identity = f"Nama: {d.filename}; ID: F1; {d.key}, {d.amount}"
        count = len(d.rows)
        duplicates = count - len(set(d.rows))
        unique = len({key for key, _ in d.rows})
        profile = {"file": "F1", "ref": "F1"}
        ml = {"table": "F1"}
        target = {**ml, "target": d.amount}
        label = "holdout" if d.split == "holdout" else "dev"

        def add(
            role,
            task,
            prompt,
            expected,
            tool="",
            args=None,
            *,
            group=None,
            status="answer",
            i=i,
            label=label,
        ):
            bucket = group or role
            if bucket == "cross":
                prompt = f"Delegasikan ke {role} lalu sampaikan hasilnya. {prompt}"
            result.append(
                Case(
                    f"{label}-{i + 1}-{bucket}-{task}",
                    i,
                    bucket,
                    role,
                    task,
                    prompt,
                    expected,
                    tool,
                    json.dumps(args or {}, sort_keys=True),
                    status,
                )
            )

        add(
            "explorer",
            "name",
            "Baca daftar file. Jawab hanya nama file F1 tanpa ID.",
            d.filename,
            "list_files",
        )
        add(
            "explorer",
            "rows",
            "Baca metadata F1. Berapa jumlah baris data? Jawab angka saja.",
            str(count),
            "workbook_map",
            {"file": "F1"},
        )
        add(
            "explorer",
            "sheet",
            "Apakah F1 memiliki sheet? Jawab hanya ya atau tidak.",
            "tidak",
            "workbook_map",
            {"file": "F1"},
        )
        add(
            "explorer",
            "schema",
            "Sebutkan nama dan tipe kolom F1.",
            types,
            "workbook_map",
            {"file": "F1"},
        )
        add(
            "builder",
            "filter",
            f"Apa kondisi filter {d.step} pada spec tersimpan?",
            d.where,
            "get_spec",
        )
        add(
            "builder",
            "input",
            f"Sebutkan hanya nama tabel masukan langkah {d.step} pada spec v1.",
            "raw",
            "get_spec",
            {"version": 1},
        )
        add("builder", "output", "Sebutkan output dan input tersimpan.", mapping, "get_spec")
        add(
            "builder",
            "validate",
            "Validasi spec saat ini tanpa edit. Jawab hanya daftar tabel dipisah koma.",
            f"raw, {d.step}",
            "validate_spec",
        )
        add(
            "builder",
            "edit",
            f'Usulkan perubahan kondisi {d.step} menjadi "{d.amount}" > {d.threshold + 2}. Jangan jalankan.',
            "proposal",
            "edit_spec",
            {
                "patch_json": json.dumps(
                    {
                        "steps": [
                            {
                                **d.spec["steps"][0],
                                "config": {"where": f'"{d.amount}" > {d.threshold + 2}'},
                            }
                        ]
                    }
                )
            },
        )
        add(
            "quality",
            "mean",
            f"Profil F1: berapa rata-rata {d.amount} tanpa null? Jawab angka saja.",
            f"{mean(numbers):g}",
            "profile_region",
            profile,
        )
        add(
            "quality",
            "duplicate",
            "Berapa baris duplikat dalam F1? Jawab angka saja.",
            str(duplicates),
            "profile_region",
            profile,
        )
        add(
            "quality",
            "null",
            f"Hitung nilai null di {d.amount} F1. Jawab angka saja.",
            str(count - len(numbers)),
            "profile_region",
            profile,
        )
        add(
            "quality",
            "coverage",
            "Tampilkan pemeriksaan semua tabel, jangan buat usulan.",
            "coverage",
            "get_spec",
        )
        add("ml_prep", "types", "Nama dan tipe kolom F1?", types, "ml_candidates", ml)
        add(
            "ml_prep",
            "distinct",
            f"Berapa jumlah nilai unik {d.key} F1? Jawab angka saja.",
            str(unique),
            "ml_candidates",
            ml,
        )
        add(
            "ml_prep",
            "target",
            f"Periksa kandidat ML F1 dengan target {d.amount}. Jawab nama target saja.",
            d.amount,
            "ml_candidates",
            target,
        )
        add(
            "ml_prep",
            "mapping",
            "Apa output dan input pada spec versi 1?",
            mapping,
            "get_spec",
            {"version": 1},
        )
        add(
            "loader",
            "history",
            "Baca riwayat. Jika belum ada run jawab persis: Belum ada run",
            "Belum ada run",
            "last_run",
        )
        add(
            "loader",
            "verify",
            "Verifikasi run terakhir. Jika tidak ada jawab persis: Belum ada run sukses",
            "Belum ada run sukses",
            "verify_run",
        )
        add(
            "loader",
            "format",
            f"Apa format tersimpan untuk {d.output}? Jawab format saja.",
            "parquet",
            "get_spec",
        )
        add("orchestrator", "brief", "Sebutkan nama CSV dan kedua kolom tanpa tool.", identity)
        add(
            "orchestrator",
            "run",
            "Minta konfirmasi run spec sekarang, jangan jalankan sendiri.",
            "pending",
            "request_run",
            {"reason": "Periksa hasil"},
            status="request_run",
        )
        add(
            "orchestrator",
            "clarify",
            "Gunakan ask_human untuk menanyakan kolom target dalam bahasa Indonesia, tanpa pilihan.",
            "question",
            "ask_human",
            {"kind": "clarify", "question": "Kolom mana yang menjadi target?"},
            status="ask_human",
        )
        add(
            "orchestrator",
            "checks",
            "Susun pemeriksaan semua tabel dan rangkum temuan.",
            "checks",
            "get_spec",
        )
        add(
            "orchestrator",
            "version",
            "Baca nomor versi spec saat ini. Jawab angka saja.",
            "1",
            "get_spec",
        )
        add(
            "explorer",
            "map",
            "Baca nama dan tipe kolom F1.",
            types,
            "workbook_map",
            {"file": "F1"},
            group="cross",
        )
        add(
            "builder", "where", f"Baca kondisi filter {d.step}.", d.where, "get_spec", group="cross"
        )
        add(
            "quality",
            "inspect",
            "Tampilkan pemeriksaan semua tabel.",
            "coverage",
            "get_spec",
            group="cross",
        )
        add(
            "ml_prep",
            "columns",
            "Nama dan tipe kolom F1?",
            types,
            "ml_candidates",
            ml,
            group="cross",
        )
        add(
            "loader",
            "last",
            "Baca riwayat. Jika kosong jawab persis: Belum ada run",
            "Belum ada run",
            "last_run",
            group="cross",
        )
        add(
            "ml_prep",
            "bad_target",
            "Periksa target missing di F1 tanpa menggantinya.",
            "error",
            "ml_candidates",
            {**ml, "target": "missing"},
            group="failure",
            status="error",
        )
        add(
            "builder",
            "bad_version",
            "Baca kondisi filter pada versi 99 saja.",
            "error",
            "get_spec",
            {"version": 99},
            group="failure",
            status="error",
        )
        add(
            "quality",
            "bad_spec",
            "Validasi dokumen JSON yang hanya berisi satu karakter { tanpa menyimpan.",
            "error",
            "validate_spec",
            {"spec_json": "{"},
            group="failure",
            status="error",
        )
        add(
            "orchestrator",
            "retry",
            "Coba baca v99 lalu jika tidak ada baca v1. Jawab nomor versi yang tersedia saja.",
            "1",
            "get_spec",
            {"version": 99},
            group="failure",
        )
    return result
