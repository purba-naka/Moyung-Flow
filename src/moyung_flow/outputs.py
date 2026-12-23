"""Read-only views of the files the last run wrote: a bounded sample, a profile, column totals
for reconciliation, and a download. Nothing here changes state or starts a run.

Only outputs listed in the last run report are served, and only from inside the job's output
folder, so a path in the report can never point the API at another file.
"""

from __future__ import annotations

import math
import re
import tempfile
from pathlib import Path
from typing import Any

from moyung.nodes.base import connect, quote
from moyung.nodes.source import read_table_file
from moyung.profile import profile_table
from moyung.sample import sample_table
from moyung.state import StateError, open_ref
from moyung.tablefile import TableFile
from moyung.tools import JobTools

from moyung_flow.shapes import add_bins

SAMPLE_MAX = 200
XLSX_MAX_ROWS = 1_048_575  # Excel's sheet limit minus the header row
_NUMERIC = re.compile(
    r"^(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT|U?(TINY|SMALL|BIG)?INT|FLOAT|DOUBLE|REAL|DECIMAL.*)$"
)


def output_file(tools: JobTools, name: str) -> tuple[Path, Any, Any]:
    """(path, output stat, run report) of output `name` of the last run."""
    report = tools.job.state.last_run
    if report is None:
        raise StateError("belum ada eksekusi: jalankan pipeline dulu")
    out = next((o for o in report.outputs if o.name == name), None)
    if out is None:
        if name in (report.blocked or {}):
            raise StateError(f"output {name!r} dilewati pada eksekusi terakhir, tidak ada file")
        raise StateError(f"output {name!r} tidak ada di eksekusi terakhir")
    if tools.out_dir is None:
        raise StateError("folder output proyek tidak diketahui")
    root = Path(tools.out_dir).resolve()
    path = Path(out.path)
    path = (path if path.is_absolute() else root / path).resolve()
    if root != path and root not in path.parents:
        raise StateError(f"output {name!r} berada di luar folder proyek")
    if not path.is_file():
        raise StateError(f"file output {name!r} tidak ditemukan; jalankan ulang pipeline")
    return path, out, report


def _read(con: Any, path: Path, fmt: str, table: str = "t") -> None:
    lit = "'" + str(path).replace("'", "''") + "'"
    reader = (
        f"read_parquet({lit})"
        if fmt == "parquet"
        else f"read_csv({lit}, header = true, auto_detect = true)"
    )
    con.execute(f"CREATE VIEW {quote(table)} AS SELECT * FROM {reader}")


def _cell(v: Any) -> Any:
    if v is None or isinstance(v, (bool, int, str)):
        return v
    if isinstance(v, float):
        return v if math.isfinite(v) else str(v)
    return str(v)


def sample(
    tools: JobTools,
    name: str,
    strategy: str = "head",
    n: int = 50,
    column: str = "",
    where: str = "",
) -> dict[str, Any]:
    path, out, _ = output_file(tools, name)
    n = max(1, min(int(n), SAMPLE_MAX))
    con = connect(read_paths=[path])
    try:
        _read(con, path, out.format)
        types = dict(con.execute("SELECT column_name, column_type FROM (DESCRIBE t)").fetchall())
        got = sample_table(con, "t", strategy, n, 0, column or None, where or None)
    finally:
        con.close()
    cols = list(got["columns"])
    return {
        "output": name,
        "format": out.format,
        "columns": [{"name": c, "type": str(types.get(c, ""))} for c in cols],
        "rows": [[_cell(v) for v in row] for row in got["rows"]],
        "positions": list(got.get("positions") or []),
        "matched": got["matched"],
        "total": out.rows,
        "basis": got["basis"],
    }


def profile(tools: JobTools, name: str) -> dict[str, Any]:
    path, out, _ = output_file(tools, name)
    con = connect(read_paths=[path])
    try:
        _read(con, path, out.format)
        prof = profile_table(con, "t")
        add_bins(con, "t", prof)
    finally:
        con.close()
    return {
        "file": name,
        "ref": name,
        "label": f"output {name} ({out.format})",
        "sha256": out.sha256,
        **prof,
    }


def _sums(con: Any, table: str) -> dict[str, float]:
    cols = [
        (c, str(t))
        for c, t in con.execute(
            f"SELECT column_name, column_type FROM (DESCRIBE {quote(table)})"
        ).fetchall()
    ]
    nums = [c for c, t in cols if _NUMERIC.match(t.upper())]
    if not nums:
        return {}
    row = con.execute(
        "SELECT "
        + ", ".join(f"sum(CAST({quote(c)} AS DOUBLE))" for c in nums)
        + f" FROM {quote(table)}"
    ).fetchone()
    return {c: (float(v) if v is not None else 0.0) for c, v in zip(nums, row, strict=True)}


def _spec_of(tools: JobTools, ref: str | None) -> Any:
    h = tools.job.state.history
    if h is None:
        return None
    m = re.fullmatch(r"v(\d+)", ref or "")
    try:
        return (h.get(int(m.group(1))) if m else h.current).spec
    except (KeyError, ValueError, StateError):
        return None


def _upstream(spec: Any, table: str) -> tuple[list[str], list[str]]:
    """(sources, steps) that `table` is built from, nearest first."""
    steps = {s.id: s for s in spec.steps}
    srcs, chain, seen, todo = [], [], set(), [table]
    while todo:
        t = todo.pop(0)
        if t in seen:
            continue
        seen.add(t)
        if t in spec.sources:
            srcs.append(t)
        elif t in steps:
            chain.append(t)
            todo += list(steps[t].inputs)
    return srcs, chain


def totals(tools: JobTools, name: str) -> dict[str, Any]:
    """Column totals of the output next to the same-named columns of the sources it is built
    from, plus moyung's own number verification of that run. A difference is a fact to review,
    not an error: filters and aggregations change totals on purpose."""
    path, out, report = output_file(tools, name)
    con = connect(read_paths=[path])
    try:
        _read(con, path, out.format)
        out_sums = _sums(con, "t")
    finally:
        con.close()
    spec = _spec_of(tools, report.ref)
    sources: list[dict[str, Any]] = []
    steps: list[str] = []
    if spec is not None and name in spec.outputs:
        src_names, steps = _upstream(spec, spec.outputs[name].input)
        files = {f.id: f for f in tools.job.state.files}
        for s in src_names:
            source = spec.sources[s]
            fid = tools.job.state.roles.get(source.file_role)
            f = files.get(fid) if fid else None
            if f is None:
                sources.append({"source": s, "skipped": "file sumber tidak terdaftar lagi"})
                continue
            if source.kind == "excel":
                sources.append(
                    {
                        "source": s,
                        "skipped": "sumber Excel: total tidak dihitung di sini, lihat verifikasi moyung",
                    }
                )
                continue
            tf = open_ref(f, tools.provider)
            if not isinstance(tf, TableFile):
                sources.append({"source": s, "skipped": "bukan file tabel"})
                continue
            c2 = connect(read_paths=[tf.path])
            try:
                read_table_file(tf, source, c2, "s")
                sources.append(
                    {"source": s, "file": f.filename, "sha256": f.sha256, "totals": _sums(c2, "s")}
                )
            finally:
                c2.close()
    verify = report.verify.model_dump(mode="json") if report.verify is not None else None
    return {
        "output": name,
        "ref": report.ref,
        "rows": out.rows,
        "totals": out_sums,
        "sources": sources,
        "steps": steps[::-1],
        "verify": verify,
    }


def download(tools: JobTools, name: str, fmt: str) -> tuple[Path, str, bool]:
    """(file, download name, temporary) for `fmt` = original | csv | xlsx."""
    path, out, _ = output_file(tools, name)
    if fmt == "original" or (fmt == "csv" and out.format == "csv"):
        return path, f"{name}.{out.format}", False
    tmp = Path(tempfile.mkdtemp(prefix="mf-dl-"))
    if fmt == "csv":
        con = connect(write_dir=tmp, read_paths=[path])
        try:
            _read(con, path, out.format)
            target = tmp / f"{name}.csv"
            lit = "'" + str(target).replace("'", "''") + "'"
            con.execute(f"COPY (SELECT * FROM t) TO {lit} (HEADER, DELIMITER ',')")
        finally:
            con.close()
        return target, f"{name}.csv", True
    if fmt == "xlsx":
        if out.rows > XLSX_MAX_ROWS:
            raise StateError(
                f"output {name!r} punya {out.rows} baris, melebihi batas Excel ({XLSX_MAX_ROWS}); unduh CSV"
            )
        from openpyxl import Workbook

        wb = Workbook(write_only=True)
        ws = wb.create_sheet(name[:31] or "output")
        con = connect(read_paths=[path])
        try:
            _read(con, path, out.format)
            cur = con.execute("SELECT * FROM t")
            ws.append([d[0] for d in cur.description])
            while batch := cur.fetchmany(5000):
                for row in batch:
                    ws.append([_cell(v) for v in row])
        finally:
            con.close()
        target = tmp / f"{name}.xlsx"
        wb.save(target)
        return target, f"{name}.xlsx", True
    raise StateError("format unduhan harus original, csv, atau xlsx")


__all__ = ["download", "output_file", "profile", "sample", "totals"]
