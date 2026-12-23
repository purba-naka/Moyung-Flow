"""Read-only rows of any table (source or step) of the last run.

moyung keeps only the outputs of a run, so an intermediate table is computed again: the spec
version of the last run, cut down to the steps this table is built from, goes through moyung's
own `run` into a temporary folder that is deleted afterwards. No job state, output or history
is touched. An unrun draft is never shown here (`drafts` does that), changed source files are
refused, and a table that comes out with another row count than the run reported is refused too:
rows shown here always belong to the numbers shown next to them.
"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any

from moyung.engine import run
from moyung.nodes.base import connect
from moyung.pipeline import Output, PipelineSpec
from moyung.profile import profile_table
from moyung.sample import sample_table
from moyung.state import StateError, open_files
from moyung.tools import JobTools

from moyung_flow import outputs
from moyung_flow.cache import LRU, single_flight
from moyung_flow.shapes import add_bins

_OUT = "preview"


def _plan(tools: JobTools, name: str) -> tuple[PipelineSpec, Any, dict[str, str]]:
    """(cut-down spec, the table's stat, role -> sha256) for `name` in the last run."""
    state = tools.job.state
    report = state.last_run
    if report is None:
        raise StateError("belum ada eksekusi: jalankan pipeline dulu")
    stat = next((s for s in report.nodes if s.id == name), None)
    if stat is None:
        raise StateError(f"tabel {name!r} tidak punya hasil di eksekusi terakhir")
    spec = outputs._spec_of(tools, report.ref)
    if spec is None:
        raise StateError(f"spec {report.ref} dari eksekusi terakhir tidak tersimpan lagi")
    srcs, chain = outputs._upstream(spec, name)
    if not srcs:
        raise StateError(f"tabel {name!r} tidak bisa dihitung ulang")
    sources = {k: v for k, v in spec.sources.items() if k in srcs}
    registered = {f.id: f.sha256 for f in state.files}
    shas = {}
    for role in {s.file_role for s in sources.values()}:
        sha = registered.get(state.roles.get(role, ""))
        if sha is None or sha != report.files.get(role):
            raise StateError("file sumber berubah sejak eksekusi terakhir; jalankan ulang pipeline")
        shas[role] = sha
    cut = PipelineSpec(
        sources=sources,
        steps=[s for s in spec.steps if s.id in chain],
        outputs={_OUT: Output(input=name)},
    )
    return cut, stat, shas


def _compute(tools: JobTools, name: str, cut: PipelineSpec, stat: Any, ref: str) -> dict[str, Any]:
    files = open_files(tools.job.state, tools.provider, {s.file_role for s in cut.sources.values()})
    with tempfile.TemporaryDirectory(prefix="mf-table-") as tmp:
        report = run(cut, files, tmp, ref=ref)
        if report.status != "ok" or not report.outputs:
            why = report.issues[0].message if report.issues else report.status
            raise StateError(f"tabel {name!r} tidak bisa dihitung ulang: {why}")
        if report.outputs[0].rows != stat.rows_out:
            raise StateError(
                f"tabel {name!r} dihitung ulang menjadi {report.outputs[0].rows} baris, "
                f"padahal eksekusi terakhir mencatat {stat.rows_out}; jalankan ulang pipeline"
            )
        path = Path(tmp) / f"{_OUT}.parquet"
        con = connect(read_paths=[path])
        try:
            outputs._read(con, path, "parquet")
            types = con.execute("SELECT column_name, column_type FROM (DESCRIBE t)").fetchall()
            got = sample_table(con, "t", "head", outputs.SAMPLE_MAX)
            shape = profile_table(con, "t")
            add_bins(con, "t", shape)
        finally:
            con.close()
    return {
        "table": name,
        "ref": ref,
        "columns": [{"name": c, "type": str(t)} for c, t in types],
        "rows": [[outputs._cell(v) for v in row] for row in got["rows"]],
        "total": stat.rows_out,
        "profile": shape["columns"],
    }


def sample(
    tools: JobTools, job_id: str, name: str, n: int = 50, cache: LRU | None = None
) -> dict[str, Any]:
    """The first `n` rows of `name`; the first `SAMPLE_MAX` are cached for the next call."""
    cut, stat, shas = _plan(tools, name)
    report = tools.job.state.last_run
    key = (job_id, report.ref, report.spec_sha256, tuple(sorted(shas.items())), name)
    hit = cache.get(key) if cache is not None else None
    if hit is None:
        hit = single_flight(
            ("table", *key), lambda: _compute(tools, name, cut, stat, report.ref or "")
        )
        if cache is not None:
            cache.put(key, hit, len(json.dumps(hit, default=str)) + 200)
    return {**hit, "rows": hit["rows"][: max(1, min(int(n), outputs.SAMPLE_MAX))]}


__all__ = ["sample"]
