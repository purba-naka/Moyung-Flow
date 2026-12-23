"""Read-only views of an uploaded file for the Eksplorasi page: its tables, and rows as JSON.
Rows are read the way a pipeline reads them; nothing is stored."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from moyung.inspect.encode import col_letters
from moyung.inspect.regions import detect_regions
from moyung.inspect.tables import region_cursor
from moyung.nodes.base import connect, quote
from moyung.nodes.source import read_table_file
from moyung.pipeline import Source
from moyung.sample import sample_table
from moyung.state import StateError
from moyung.tablefile import TableFile
from moyung.tools import JobTools

from moyung_flow import host, outputs

SHEETS_SEARCHED = 30


@contextmanager
def opened(tools: JobTools, file: str, ref: str = "") -> Iterator[tuple[Any, str]]:
    """(connection, table name) of one table of a file."""
    fid, f = host._file(tools, file)
    if isinstance(f, TableFile):
        con, name = connect(read_paths=[f.path]), "t"
        try:
            read_table_file(f, Source(kind=f.format, file_role="explore"), con, name)
        except BaseException:
            con.close()
            raise
    else:
        if not ref or ref.upper() == fid:
            raise StateError(f"{fid} is a workbook: give a region id such as {fid}.S1.R1")
        con, name = region_cursor(f, fid, ref), "profiled"
    try:
        yield con, name
    finally:
        con.close()


def rows(
    tools: JobTools,
    file: str,
    ref: str = "",
    strategy: str = "head_tail",
    n: int = 50,
    column: str = "",
    where: str = "",
) -> dict[str, Any]:
    """Rows picked by one of moyung's strategies, with their place in the table (from 1)."""
    n = max(1, min(int(n), outputs.SAMPLE_MAX))
    with opened(tools, file, ref) as (con, table):
        described = con.execute(
            f"SELECT column_name, column_type FROM (DESCRIBE {quote(table)})"
        ).fetchall()
        total = con.execute(f"SELECT count(*) FROM {quote(table)}").fetchone()[0]
        got = sample_table(con, table, strategy, n, 0, column or None, where or None)
    return {
        "columns": [{"name": str(c), "type": str(t)} for c, t in described],
        "rows": [[outputs._cell(v) for v in row] for row in got["rows"]],
        "positions": [int(p) for p in got.get("positions") or []],
        "matched": got["matched"],
        "total": total,
    }


def tables(tools: JobTools, file: str, sheet: str = "") -> dict[str, Any]:
    """The sheets of a workbook and the tables of one of them: `sheet`, or else the first visible
    sheet that has a table. A file that already is one table has no sheets."""
    fid, wb = host._file(tools, file)
    if isinstance(wb, TableFile):
        return {"sheets": [], "sheet": None, "tables": []}
    sheets = [
        {"id": f"{fid}.S{i}", "name": s.name, "hidden": s.visible != "visible"}
        for i, s in enumerate(wb.sheets, start=1)
    ]
    if sheet:
        chosen = next((s for s in sheets if s["id"] == sheet), None)
        if chosen is None:
            raise StateError(f"no sheet {sheet!r}")
        return {"sheets": sheets, "sheet": sheet, "tables": _regions(wb, chosen)}
    for s in [s for s in sheets if not s["hidden"]][:SHEETS_SEARCHED]:
        if found := _regions(wb, s):
            return {"sheets": sheets, "sheet": s["id"], "tables": found}
    return {"sheets": sheets, "sheet": sheets[0]["id"] if sheets else None, "tables": []}


def _regions(wb: Any, sheet: dict[str, Any]) -> list[dict[str, Any]]:
    out = []
    for i, r in enumerate(detect_regions(wb, sheet["name"]), start=1):
        if not r.header_rows:
            continue
        r0, c0, r1, c1 = r.box
        out.append(
            {
                "ref": f"{sheet['id']}.R{i}",
                "range": f"{col_letters(c0)}{r0 + 1}:{col_letters(c1)}{r1 + 1}",
                "rows": r1 - r.data_start + 1,
                "columns": c1 - c0 + 1,
            }
        )
    return out


__all__ = ["opened", "rows", "tables"]
