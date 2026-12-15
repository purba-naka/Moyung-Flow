from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field

from moyung.engine import RunReport


@dataclass
class Evidence:
    request: str
    csv: list[str] = field(default_factory=list)
    answer: str = ""
    spec_version: int | None = None
    current_version: int | None = None
    report: RunReport | None = None

    def __post_init__(self) -> None:
        words = set(re.findall(r"\w+", self.request.casefold()))
        self.quality = (
            bool(words & {"semua", "seluruh", "all", "every"})
            and bool(words & {"tabel", "table", "tables"})
            and bool(words & {"pemeriksaan", "cek", "checks", "check"})
        )
        self.draft_checks = (
            self.quality
            and bool(
                re.match(
                    r"^(?:(?:tolong|mohon|please)\s+)?(?:susun|susunkan|usulkan|buat|buatkan|draft|propose)\b",
                    self.request.strip(),
                    re.IGNORECASE,
                )
            )
            and not words & {"jangan", "tidak", "tanpa", "not", "never", "without", "only", "hanya"}
        )
        self.intent = ""
        if self.quality or words & {
            "ubah",
            "buat",
            "hapus",
            "edit",
            "tambahkan",
            "jalankan",
            "create",
            "change",
            "delete",
            "update",
        }:
            return
        if "csv" in words and words & {"nama", "name", "filename"} and words & {"kolom", "columns"}:
            self.intent = "csv"
        elif words & {"tipe", "type", "types"} and words & {"kolom", "columns", "column"}:
            self.intent = "types"
        elif "filter" in words and words & {"kondisi", "condition", "predicate"}:
            self.intent = "filter"
        elif words & {"output", "outputs"} and words & {"input", "inputs"}:
            self.intent = "outputs"

    @property
    def buffered(self) -> bool:
        return bool(
            self.intent
            or self.quality
            or re.search(r"\b(?:run|jalankan|eksekusi|execute)\b", self.request, re.IGNORECASE)
        )

    def add_file(self, fid: str, name: str, mapping: str) -> None:
        if self.intent not in {"csv", "types"} or not name.lower().endswith(".csv"):
            return
        header, *lines = mapping.splitlines()
        count = re.search(r"\|(\d+) columns$", header)
        refs = re.findall(r"\bF\d+\b", self.request.upper())
        if refs and refs != [fid]:
            return
        columns = []
        for line in lines:
            if line.startswith("first rows:"):
                break
            if line.startswith("  "):
                columns.append(
                    line.strip() if self.intent == "types" else line.strip().rsplit(" ", 1)[0]
                )
        if count and len(columns) == int(count[1]):
            prefix = f"Nama: {name}; ID: {fid}; " if self.intent == "csv" else ""
            self.csv.append(prefix + ", ".join(columns))

    def observe(self, name: str, arguments: str, result: dict) -> None:
        if "error" in result or result.get("proposed") or not result.get("text"):
            return
        if name == "workbook_map" and self.intent in {"csv", "types"}:
            header = result["text"].splitlines()[0].split("|")
            if len(header) >= 3 and header[2] == "csv":
                self.add_file(header[0], header[1], result["text"])
                if len(self.csv) == 1:
                    self.answer = self.csv[0]
        if name == "ml_candidates" and self.intent == "types":
            args = json.loads(arguments)
            refs = re.findall(r"\bF\d+\b", self.request, re.IGNORECASE)
            if refs and [args.get("table")] != [ref.upper() for ref in refs]:
                self.answer = "Referensi tabel berbeda; tipe kolom belum dikonfirmasi."
                return
            lines = result["text"].splitlines()
            if len(lines) < 2 or not lines[1].startswith("column|type|"):
                return
            pairs = [line.split("|") for line in lines[2:] if line.count("|") == 4]
            self.answer = ", ".join(f"{row[0]} {row[1]}" for row in pairs)
            if result.get("truncated") or args.get("offset"):
                self.answer += " (sebagian kolom)"
        if name != "get_spec" or not (self.quality or self.intent in {"filter", "outputs"}):
            return
        try:
            spec = json.loads(result["text"])
        except json.JSONDecodeError:
            self.answer = "Spec belum dapat dibaca."
            return
        self.spec_version = None
        version = re.search(r"\b(?:v|versi\s*|version\s*)(\d+)\b", self.request, re.IGNORECASE)
        requested = int(version[1]) if version else self.current_version
        if requested is not None and requested != result.get("version"):
            self.answer = "Versi yang diminta belum dibaca."
            return
        steps = spec.get("steps", [])
        if self.intent == "outputs":
            self.answer = (
                "\n".join(
                    f"{key} ← {value['input']}" for key, value in spec.get("outputs", {}).items()
                )
                or "Belum ada output."
            )
        elif self.intent == "filter":
            matches = [
                step
                for step in steps
                if step["node"] == "filter"
                and re.search(rf"(?<!\w){re.escape(step['id'])}(?!\w)", self.request, re.IGNORECASE)
            ]
            self.answer = (
                matches[0]["config"]["where"]
                if len(matches) == 1
                else "Langkah filter belum teridentifikasi. Sebutkan ID langkah."
            )
        elif self.quality:
            self.spec_version = result.get("version")
            tables = [*spec.get("sources", {}), *(step["id"] for step in steps)]
            checks = spec.get("checks", {})
            coverage = [
                f"{table}: "
                + (
                    ", ".join(k for k, v in checks.items() if v.get("table") == table)
                    or "belum ada pemeriksaan"
                )
                for table in tables
            ]
            self.answer = "Pemeriksaan di spec: " + "; ".join(coverage) + ". "
            report = self.report
            if (
                not report
                or report.ref != f"v{self.spec_version}"
                or report.spec_sha256 != hashlib.sha256(result["text"].encode()).hexdigest()
            ):
                self.answer += "Hasil run belum dikonfirmasi untuk versi ini."
                return
            findings = {
                check.name: (
                    "lulus"
                    if check.passed
                    else "peringatan"
                    if check.severity == "warn"
                    else "gagal"
                )
                for check in report.checks
            }
            self.answer += f"Run {report.ref} ({report.status}): " + "; ".join(
                f"{name}: {findings.get(name, 'belum diperiksa')}" for name in checks
            )
