"""Look at a pipeline that is still being edited: its columns and problems, and the rows of any table.

The browser sends the whole spec text; nothing of it is saved. Rows are computed by moyung's own
`run` in a temporary folder that is deleted afterwards, cut down to the steps the asked table is
built from. No job state, output, history or approval is touched, and nothing here counts as a
result: an official result still needs a saved version, its approvals and a run.
"""

from __future__ import annotations

import hashlib
import json
import tempfile
from pathlib import Path
from typing import Any

from moyung.engine import run, validate
from moyung.nodes.base import connect
from moyung.pipeline import Output, PipelineSpec, SpecError, dump_spec, parse_spec
from moyung.profile import profile_table
from moyung.sample import sample_table
from moyung.state import StateError, open_files
from moyung.tools import JobTools

from moyung_flow import outputs
from moyung_flow.cache import LRU, single_flight
from moyung_flow.shapes import add_bins

_OUT = "draft"
ROWS = 100


def _roles(spec: PipelineSpec) -> set[str]:
    return {s.file_role for s in spec.sources.values()}


def _key(kind: str, tools: JobTools, job_id: str, spec: PipelineSpec, *more: str) -> tuple:
    """The spec and the exact files it reads: an edit or a new upload is a new key."""
    state = tools.job.state
    registered = {f.id: f.sha256 for f in state.files}
    shas = tuple(sorted((r, registered.get(state.roles.get(r, ""), "")) for r in _roles(spec)))
    return (kind, job_id, hashlib.sha256(dump_spec(spec).encode()).hexdigest(), shas, *more)


def _cached(cache: LRU | None, key: tuple, fn: Any) -> dict[str, Any]:
    hit = cache.get(key) if cache is not None else None
    if hit is None:
        hit = single_flight(key, fn)
        if cache is not None:
            cache.put(key, hit, len(json.dumps(hit, default=str)) + 200)
    return hit


def check(tools: JobTools, job_id: str, spec_json: str, cache: LRU | None = None) -> dict[str, Any]:
    """The columns of every table of the draft, and what still stops it from being saved."""
    try:
        spec = parse_spec(spec_json)
    except SpecError as e:
        return {"ok": False, "issues": [{"where": "spec", "message": str(e)}], "columns": {}}

    def work() -> dict[str, Any]:
        state = tools.job.state
        files = open_files(state, tools.provider, _roles(spec)) if state.roles else None
        report = validate(spec, files)
        return {
            "ok": report.ok,
            "issues": [{"where": i.where, "message": i.message} for i in report.issues],
            "columns": {
                name: [{"name": c.name, "type": c.type} for c in cols]
                for name, cols in report.schemas.items()
            },
        }

    return _cached(cache, _key("draft-check", tools, job_id, spec), work)


def table(
    tools: JobTools, job_id: str, spec_json: str, name: str, cache: LRU | None = None
) -> dict[str, Any]:
    """The first rows of `name`, the shape of its columns, and the row counts on the way to it."""
    spec = parse_spec(spec_json)
    srcs, chain = outputs._upstream(spec, name)
    if not srcs:
        raise StateError(f"tabel {name!r} tidak ada di draf ini")
    cut = PipelineSpec(
        sources={k: v for k, v in spec.sources.items() if k in srcs},
        steps=[s for s in spec.steps if s.id in chain],
        outputs={_OUT: Output(input=name)},
    )
    return _cached(
        cache, _key("draft-table", tools, job_id, cut, name), lambda: _compute(tools, name, cut)
    )


def _compute(tools: JobTools, name: str, cut: PipelineSpec) -> dict[str, Any]:
    files = open_files(tools.job.state, tools.provider, _roles(cut))
    with tempfile.TemporaryDirectory(prefix="mf-draft-") as tmp:
        report = run(cut, files, tmp)
        if report.status != "ok" or not report.outputs:
            issue = report.issues[0] if report.issues else None
            raise StateError(f"{issue.where}: {issue.message}" if issue else report.status)
        path = Path(tmp) / f"{_OUT}.parquet"
        con = connect(read_paths=[path])
        try:
            outputs._read(con, path, "parquet")
            types = con.execute("SELECT column_name, column_type FROM (DESCRIBE t)").fetchall()
            got = sample_table(con, "t", "head", ROWS)
            shape = profile_table(con, "t")
            add_bins(con, "t", shape)
        finally:
            con.close()
    return {
        "table": name,
        "columns": [{"name": c, "type": str(t)} for c, t in types],
        "rows": [[outputs._cell(v) for v in row] for row in got["rows"]],
        "total": report.outputs[0].rows,
        "profile": shape["columns"],
        "nodes": [n.model_dump(mode="json") for n in report.nodes],
    }


__all__ = ["check", "table"]
