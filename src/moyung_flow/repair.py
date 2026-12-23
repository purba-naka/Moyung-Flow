"""Finds two ways a CSV is commonly misread and proposes ordinary pipeline steps that fix them:

* a title above the table became the column names (the real header is a few rows down);
* numbers were read as text, because they are written `1.250.000`, `1,234.56` or `(640.000)`.

Nothing is guessed silently. `1.250` alone can be 1250 or 1.25, so numbers are converted only when
the file itself shows which way it is written. The proposal goes through moyung's own engine, and
is withdrawn when a value would become empty that is not in the list shown to the person. The file
is never touched: the fix is a new spec version, which waits for approval like any other.
"""

from __future__ import annotations

import json
import re
import tempfile
from pathlib import Path
from typing import Any

from moyung.engine import run
from moyung.nodes.base import connect, quote
from moyung.nodes.source import read_table_file
from moyung.pipeline import PipelineSpec, Source
from moyung.sample import sample_table
from moyung.state import StateError
from moyung.tablefile import TableFile
from moyung.tools import JobTools

from moyung_flow import host, outputs
from moyung_flow.cache import LRU, single_flight

HEAD_ROWS = 15
TAIL_ROWS = 10
PREVIEW_ROWS = 8
NUMBER_SHARE = 0.9
MAX_NUMBER_COLUMNS = 60

_NUMBER = r"\(?\s*[-+]?\s*(\d{1,3}([.,]\d{3})+|\d+)([.,]\d+)?\s*\)?"
# What only one way of writing numbers produces.
_COMMA_DECIMAL = (
    r"\(?\s*[-+]?\s*(\d{1,3}(\.\d{3}){2,}|\d{1,3}(\.\d{3})+,\d+|\d+,(\d{1,2}|\d{4,}))\s*\)?"
)
_POINT_DECIMAL = (
    r"\(?\s*[-+]?\s*(\d{1,3}(,\d{3}){2,}|\d{1,3}(,\d{3})+\.\d+|\d+\.(\d{1,2}|\d{4,}))\s*\)?"
)
_NOTHING = ("", "-", "–", "—", "n/a", "na", "#n/a", "null", "none", "nan")


def _lit(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def _full(col: str, pattern: str) -> str:
    return f"regexp_full_match(trim({quote(col)}), {_lit(pattern)})"


def _load(tf: TableFile, header: bool) -> tuple[Any, list[tuple[str, str]]]:
    con = connect(read_paths=[tf.path])
    try:
        read_table_file(tf, Source(kind="csv", file_role="repair", header=header), con, "t")
        cols = con.execute("SELECT column_name, column_type FROM (DESCRIBE t)").fetchall()
    except BaseException:
        con.close()
        raise
    return con, [(str(c), str(t)) for c, t in cols]


def _is_number(v: Any) -> bool:
    return v is not None and re.fullmatch(_NUMBER, str(v).strip()) is not None


def _find_header(head: list[tuple]) -> int | None:
    """Index of the real header when the first row is not one: the first row is mostly empty and a
    later one is filled with distinct names, above a row that also has values."""
    if not head or len(head[0]) < 2:
        return None
    width = len(head[0])
    if sum(v is not None for v in head[0]) * 2 > width:
        return None
    for i, row in enumerate(head[1:], start=1):
        names = [str(v).strip() for v in row if v is not None and str(v).strip()]
        if len(names) != width or len({n.casefold() for n in names}) != width:
            continue
        # A row of data is full too; a header is text all through.
        if any(_is_number(n) and not re.fullmatch(r"(19|20)\d\d", n) for n in names):
            continue
        below = head[i + 1] if i + 1 < len(head) else ()
        if sum(v is not None for v in below) >= 2:
            return i
    return None


def _others_empty(cols: list[str]) -> str:
    return "(" + " AND ".join(f"{quote(c)} IS NULL" for c in cols[1:]) + ")"


def _keep_rule(con: Any, cols: list[str], head: list[tuple], at: int) -> tuple[str, list[str]]:
    """(the filter that leaves only the records, the texts of the rows it drops)."""
    total = con.execute("SELECT count(*) FROM t").fetchone()[0]
    tail = con.execute(
        f"SELECT * FROM (SELECT rowid AS i, * FROM t WHERE rowid > ? ORDER BY rowid DESC LIMIT {TAIL_ROWS}) "
        "ORDER BY i DESC",
        [at],
    ).fetchall()
    notes: list[str] = []
    first_note = total
    for i, label, *rest in tail:
        if any(v is not None for v in rest):
            break
        first_note = i
        if label is not None:
            notes.append(str(label))
    others = _others_empty(cols)
    middle = con.execute(
        f"SELECT count(*) FROM t WHERE rowid > ? AND rowid < ? AND {others} AND {quote(cols[0])} IS NOT NULL",
        [at, first_note],
    ).fetchone()[0]

    def same(row: tuple) -> str:
        parts = [
            f"{quote(c)} = {_lit(str(v))}" if v is not None else f"{quote(c)} IS NULL"
            for c, v in zip(cols, row, strict=True)
        ]
        return "NOT coalesce(" + " AND ".join(parts) + ", false)"

    rules: list[str] = []
    dropped: list[str] = []
    # Rows with only a label are titles and notes, unless such rows also stand between the records
    # (section headings) or the table is two columns wide (then it may be a record without a value).
    general = middle == 0 and len(cols) > 2
    if general:
        rules.append(f"NOT {others}")
    else:
        rules.append("NOT (" + " AND ".join(f"{quote(c)} IS NULL" for c in cols) + ")")
    for row in head[:at]:
        if all(v is None for v in row):
            continue
        dropped.append(" ".join(str(v) for v in row if v is not None))
        if not general or any(v is not None for v in row[1:]):
            rules.append(same(row))
    rules.append(same(head[at]))
    for note in reversed(notes):
        dropped.append(note)
        if not general:
            rules.append(f"NOT coalesce({quote(cols[0])} = {_lit(note)} AND {others}, false)")
    return " AND ".join(rules), dropped


def _number_columns(con: Any, table: str, cols: list[tuple[str, str]]) -> dict[str, Any] | None:
    """Text columns that hold numbers, and how the file writes them."""
    empty = ", ".join(_lit(x) for x in _NOTHING)
    found, comma, point = [], 0, 0
    for name, kind in cols:
        if kind != "VARCHAR":
            continue
        q = quote(name)
        said, numbers, c, p, brackets, commas = con.execute(
            f"SELECT count(*) FILTER (WHERE lower(trim({q})) NOT IN ({empty})), "
            f"count(*) FILTER (WHERE {_full(name, _NUMBER)}), "
            f"count(*) FILTER (WHERE {_full(name, _COMMA_DECIMAL)}), "
            f"count(*) FILTER (WHERE {_full(name, _POINT_DECIMAL)}), "
            f"count(*) FILTER (WHERE trim({q}) LIKE '(%'), "
            f"count(*) FILTER (WHERE {q} LIKE '%,%') FROM {table}"
        ).fetchone()
        if not said or numbers < NUMBER_SHARE * said:
            continue
        # Codes such as 007 are not amounts.
        if con.execute(
            f"SELECT count(*) FROM {table} WHERE regexp_matches(trim({q}), '^0[0-9]')"
        ).fetchone()[0]:
            continue
        comma, point = comma + c, point + p
        lost = con.execute(
            f"SELECT trim({q}), count(*) FROM {table} WHERE {q} IS NOT NULL AND NOT {_full(name, _NUMBER)} "
            "GROUP BY 1 ORDER BY 2 DESC, 1"
        ).fetchall()
        found.append(
            {
                "name": name,
                "brackets": bool(brackets),
                "commas": bool(commas),
                "lost": [[str(v), n] for v, n in lost],
            }
        )
    if not found or len(found) > MAX_NUMBER_COLUMNS or (comma > 0) == (point > 0):
        return None
    return {"decimal": "," if comma else ".", "columns": found}


def _steps(name: str, rule: str | None, names: dict[str, str], numbers: dict | None) -> list[dict]:
    steps: list[dict] = []
    last = name

    def add(suffix: str, node: str, config: dict) -> None:
        nonlocal last
        steps.append({"id": f"{name}_{suffix}", "node": node, "inputs": [last], "config": config})
        last = f"{name}_{suffix}"

    if rule is not None:
        add("baris", "filter", {"where": rule})
        add("judul", "rename", {"mapping": names})
    if numbers:
        point = numbers["decimal"] == "."
        for i, c in enumerate(numbers["columns"], start=1):
            if not c["brackets"] and not (point and c["commas"]):
                continue
            expr = f"trim({quote(c['name'])})"
            if c["brackets"]:
                expr = f"regexp_replace({expr}, '^\\((.*)\\)$', '-\\1')"
            if point and c["commas"]:
                expr = f"replace({expr}, ',', '')"
            add(
                f"minus_{i}" if c["brackets"] else f"ribuan_{i}",
                "derive",
                {"name": c["name"], "expr": expr},
            )
        config: dict = {"types": {c["name"]: "DOUBLE" for c in numbers["columns"]}}
        if not point:
            config["decimal"] = ","
        add("angka", "cast", config)
    return steps


def _analyse(tf: TableFile) -> dict[str, Any] | None:
    con, cols = _load(tf, header=True)
    try:
        read_as = [c for c, _ in cols]
        numbers = _number_columns(con, "t", cols)
    finally:
        con.close()
    header = None
    rule, mapping, dropped = None, {}, []
    con, raw = _load(tf, header=False)
    try:
        head = con.execute(f"SELECT * FROM t ORDER BY rowid LIMIT {HEAD_ROWS}").fetchall()
        at = _find_header(head)
        if at is not None:
            names = [c for c, _ in raw]
            header = [str(v).strip() for v in head[at]]
            mapping = dict(zip(names, header, strict=True))
            rule, dropped = _keep_rule(con, names, head, at)
            select = ", ".join(f"{quote(a)} AS {quote(b)}" for a, b in mapping.items())
            con.execute(f"CREATE TEMP TABLE kept AS SELECT {select} FROM t WHERE {rule}")
            kinds = dict(raw)
            numbers = _number_columns(con, "kept", [(b, kinds[a]) for a, b in mapping.items()])
    finally:
        con.close()
    if header is None and numbers is None:
        return None
    found = {
        "read_as": read_as,
        "header": header,
        "dropped": dropped,
        "decimal": numbers["decimal"] if numbers else None,
        "numbers": [
            {"name": c["name"], "lost": c["lost"][:5], "lost_total": sum(n for _, n in c["lost"])}
            for c in (numbers["columns"] if numbers else [])
        ],
        "steps": _steps("s", rule, mapping, numbers),
    }
    preview = _preview(tf, found)
    return {**found, **preview} if preview else None


def _preview(tf: TableFile, found: dict[str, Any]) -> dict[str, Any] | None:
    """The corrected table from moyung's own engine; None when the result is not what was found."""
    steps = found["steps"]
    before = steps[1]["id"] if found["header"] else "s"
    spec = PipelineSpec.model_validate(
        {
            "sources": {"s": _source("s", found)},
            "steps": steps,
            "outputs": {"before": {"input": before}, "after": {"input": steps[-1]["id"]}},
        }
    )
    with tempfile.TemporaryDirectory(prefix="mf-repair-") as tmp:
        report = run(spec, {"s": tf}, tmp, ref="repair")
        if report.status != "ok":
            return None
        paths = {n: Path(tmp) / f"{n}.parquet" for n in ("before", "after")}
        con = connect(read_paths=list(paths.values()))
        try:
            for n, p in paths.items():
                outputs._read(con, p, "parquet", n)
            for c in found["numbers"]:
                q = quote(c["name"])
                was, now = (con.execute(f"SELECT count({q}) FROM {n}").fetchone()[0] for n in paths)
                if was - now != c["lost_total"]:
                    return None
            cols = con.execute("SELECT column_name, column_type FROM (DESCRIBE after)").fetchall()
            got = sample_table(con, "after", "head", PREVIEW_ROWS)
            total = con.execute("SELECT count(*) FROM after").fetchone()[0]
        finally:
            con.close()
    if not total:
        return None
    return {
        "columns": [{"name": str(c), "type": str(t)} for c, t in cols],
        "rows": [[outputs._cell(v) for v in row] for row in got["rows"]],
        "total": total,
    }


def _source(role: str, found: dict[str, Any]) -> dict[str, Any]:
    return {"kind": "csv", "file_role": role, **({"header": False} if found["header"] else {})}


def _role(tools: JobTools, fid: str) -> str | None:
    file_id = tools.job.state.files[int(fid[1:]) - 1].id
    return next((r for r, f in tools.job.state.roles.items() if f == file_id), None)


def _spec(tools: JobTools) -> dict[str, Any]:
    h = tools.job.state.history
    return json.loads(tools.get_spec()["text"]) if h else {}


def _source_of(spec: dict[str, Any], role: str) -> tuple[str, dict[str, Any]] | None:
    return next(
        ((n, s) for n, s in spec.get("sources", {}).items() if s.get("file_role") == role), None
    )


def _handled(spec: dict[str, Any], role: str) -> bool:
    """The pipeline already reads this file in its own way: leave it alone."""
    hit = _source_of(spec, role)
    if hit is None:
        return False
    name, source = hit
    made = {f"{name}_{s}" for s in ("baris", "angka")}
    return source.get("header") is False or any(s["id"] in made for s in spec.get("steps", []))


def misread(tf: TableFile, cache: LRU | None = None) -> dict[str, Any] | None:
    """What was misread in this CSV, whether or not a pipeline already deals with it."""
    key = ("repair", tf.sha256)
    hit = cache.get(key) if cache is not None else None
    if hit is None:
        hit = {"found": single_flight(key, lambda: _analyse(tf))}
        if cache is not None:
            cache.put(key, hit, len(json.dumps(hit, default=str)) + 200)
    return hit["found"]


def find(tools: JobTools, file: str, cache: LRU | None = None) -> dict[str, Any]:
    """`{"found": null}`, or what was misread and the corrected table."""
    fid, tf = host._file(tools, file)
    role = _role(tools, fid)
    if not isinstance(tf, TableFile) or tf.format != "csv" or role is None:
        return {"found": None}
    if _handled(_spec(tools), role):
        return {"found": None}
    return {"found": misread(tf, cache)}


def _rename_table(value: Any, old: str, new: str) -> Any:
    """`table` and `ref_table` of a check, also inside the sides of a reconcile."""
    if not isinstance(value, dict):
        return value
    return {
        k: new if k in ("table", "ref_table") and v == old else _rename_table(v, old, new)
        for k, v in value.items()
    }


def build(tools: JobTools, file: str, cache: LRU | None = None) -> dict[str, Any]:
    """The whole spec with the fix in it. What read the source before reads the fixed table."""
    found = find(tools, file, cache)["found"]
    if found is None:
        raise StateError("tidak ada yang perlu diperbaiki di file ini, atau sudah diperbaiki")
    fid, _ = host._file(tools, file)
    role = _role(tools, fid)
    assert role is not None
    spec = _spec(tools)
    hit = _source_of(spec, role)
    name = hit[0] if hit else re.sub(r"\W", "_", role)
    steps = json.loads(json.dumps(found["steps"]))
    for s in steps:
        s["id"] = name + s["id"][1:]
        s["inputs"] = [name + i[1:] for i in s["inputs"]]
    taken = {s["id"] for s in spec.get("steps", [])} | set(spec.get("sources", {})) - {name}
    if clash := taken & {s["id"] for s in steps}:
        raise StateError(f"nama langkah sudah dipakai: {', '.join(sorted(clash))}")
    last = steps[-1]["id"]
    source = {**(hit[1] if hit else {}), **_source(role, found)}
    if found["header"]:
        source.pop("types", None)
    spec["sources"] = {**spec.get("sources", {}), name: source}
    spec["steps"] = steps + [
        {**s, "inputs": [last if i == name else i for i in s["inputs"]]}
        for s in spec.get("steps", [])
    ]
    spec["outputs"] = {
        n: {**o, "input": last if o["input"] == name else o["input"]}
        for n, o in spec.get("outputs", {}).items()
    } or {f"{name}_rapi": {"input": last}}
    if spec.get("checks"):
        spec["checks"] = {n: _rename_table(c, name, last) for n, c in spec["checks"].items()}
    return spec


__all__ = ["build", "find", "misread"]
