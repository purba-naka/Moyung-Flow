"""Questions about the project's own data that only a person can answer: what an abbreviation
stands for, what a vague column holds, what a zero means. Found by plain rules, without a model.
Few and concrete: a person should be able to answer them in a minute."""

from __future__ import annotations

import logging
import re
from typing import Any

from moyung.tablefile import TableFile
from moyung.tools import JobTools

from moyung_flow import explore, host, repair
from moyung_flow.cache import LRU

log = logging.getLogger("moyung_flow.questions")

MAX_FILES = 4
MAX_QUESTIONS = 8

# Abbreviations anyone who works with these files reads without help.
_PLAIN = frozenset(
    [
        "qty",
        "tgl",
        "no",
        "id",
        "pt",
        "cv",
        "rp",
        "usd",
        "idr",
        "pcs",
        "kg",
        "gr",
        "ton",
        "m2",
        "m3",
        "jan",
        "feb",
        "mar",
        "apr",
        "mei",
        "may",
        "jun",
        "jul",
        "agu",
        "aug",
        "sep",
        "okt",
        "oct",
        "nov",
        "des",
        "dec",
        "thn",
        "bln",
        "hr",
        "hrg",
        "jml",
        "jmlh",
        "ket",
        "nm",
        "kd",
        "almt",
        "telp",
        "hp",
        "ppn",
        "npwp",
        "nik",
        "pic",
        "std",
        "min",
        "max",
        "avg",
        "sum",
        "total",
        "ya",
        "tdk",
        "ok",
        "n/a",
        "na",
        "csv",
        "pdf",
    ]
)
# Everyday words that mean something else in every company.
_VAGUE = frozenset(
    [
        "unit",
        "status",
        "jenis",
        "tipe",
        "type",
        "kategori",
        "category",
        "grup",
        "group",
        "kelas",
        "class",
        "kode",
        "code",
        "level",
        "segmen",
        "segment",
        "area",
        "divisi",
        "flag",
        "nilai",
        "value",
    ]
)
_CODE = re.compile(r"[A-Z]{2,5}|[A-Z]{1,4}[-_. ]?\d{1,4}")
_MADE_UP = re.compile(r"column\d+(_\d+)?")


def _unclear(name: str) -> bool:
    words = re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])", name)
    if not words or any(len(w) > 5 for w in words):
        return False
    odd = [
        w
        for w in words
        if len(w) > 1
        and w.casefold() not in _PLAIN
        and w.casefold() not in _VAGUE
        and (w.isupper() and not name.isupper() or not re.search(r"[aeiou]", w, re.IGNORECASE))
    ]
    return bool(odd)


def _tables(tools: JobTools, cache: LRU | None) -> list[tuple[str, list[dict[str, Any]], int]]:
    """(file name, column profiles, rows) of the first files; a file that cannot be read is skipped."""
    out = []
    for i, ref in list(enumerate(tools.job.state.files, start=1))[-MAX_FILES:]:
        fid = f"F{i}"
        try:
            _, f = host._file(tools, fid)
            if isinstance(f, TableFile):
                fixed = repair.misread(f, cache) if f.format == "csv" else None
                if fixed and fixed["header"]:
                    out.append((ref.filename, fixed["columns"], fixed["total"]))
                    continue
                region = fid
            else:
                found = explore.tables(tools, fid)["tables"]
                if not found:
                    continue
                region = found[0]["ref"]
            p = host.profile(tools, fid, region, cache)
        except Exception as e:  # noqa: BLE001 - a question less, not a broken page
            log.info("questions.file_skipped", extra={"file": fid, "why": type(e).__name__})
            continue
        out.append((ref.filename, p["columns"], p["rows"]))
    return out


def find(tools: JobTools, cache: LRU | None = None) -> list[dict[str, Any]]:
    """Each question has a `key`, the `term` or `rule` its answer is saved as, and what was seen."""
    k = tools.job.state.knowledge
    known = {t.casefold().strip() for t in k.glossary}
    said = " ".join([*k.rules, *k.glossary.values(), k.brief]).casefold()
    codes: list[dict[str, Any]] = []
    names: list[dict[str, Any]] = []
    vague: list[dict[str, Any]] = []
    signs: list[dict[str, Any]] = []
    seen: set[str] = set()

    def add(to: list[dict[str, Any]], key: str, q: dict[str, Any]) -> None:
        if key.casefold() not in seen:
            seen.add(key.casefold())
            to.append({"key": key, **q})

    for filename, columns, rows in _tables(tools, cache):
        for c in columns:
            name = str(c["name"])
            if _MADE_UP.fullmatch(name):
                continue
            top = [(str(v), n) for v, n in c.get("top") or []]
            sample = [v for v, _ in top]
            where = {"file": filename, "column": name}
            told = name.casefold() in known
            short = c.get("distinct", 0) <= 40 and rows > c.get("distinct", 0)
            if short and sample and all(_CODE.fullmatch(v) for v in sample):
                for v, n in top:
                    if v.casefold() not in known and v.casefold() not in _PLAIN:
                        add(codes, f"kode:{v}", {**where, "kind": "code", "term": v, "rows": n})
            if told or re.search(rf"\b{re.escape(name.casefold())}\b", said):
                continue
            if _unclear(name):
                add(names, f"kolom:{name}", {**where, "kind": "name", "term": name, "seen": sample})
            elif name.casefold().strip() in _VAGUE and sample:
                add(
                    vague, f"kolom:{name}", {**where, "kind": "vague", "term": name, "seen": sample}
                )
            low = c.get("min")
            if isinstance(low, (int, float)) and low <= 0:
                word = "0" if low == 0 else "negatif"
                add(
                    signs,
                    f"nilai:{name}:{word}",
                    {**where, "kind": "sign", "rule": f"{name} {word} berarti", "sign": word},
                )
    return [*codes[:4], *names[:3], *vague[:2], *signs[:2]][:MAX_QUESTIONS]


__all__ = ["find"]
