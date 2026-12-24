"""Host-side reads the UI needs that moyung's agent tools do not give as data.

Everything here either calls a public moyung function or mirrors exactly what a moyung tool
checks, so the UI never shows a gate or a number moyung would disagree with:

- `gates` asks `moyung.hitl.gate` with the same checkpoint and ref that `run_pipeline` and
  `plan_load` use. The drift ref comes from moyung's own `_drift_ref`, because an approval only
  counts when its ref matches that value.
- `profile` runs `moyung.profile.profile_table` on a table read the way a pipeline reads it.
- `node_catalog` reads the node registry's config models.
"""

from __future__ import annotations

import json
from typing import Any

import duckdb
from moyung.hitl import gate
from moyung.inspect.encode import _region
from moyung.inspect.tables import region_cursor
from moyung.knowledge import Knowledge
from moyung.nodes import base as nodes_base
from moyung.nodes.base import NodeError, connect
from moyung.nodes.source import locate_all, matching_sheets, read_locations, read_table_file
from moyung.pipeline import Source
from moyung.profile import profile_table
from moyung.rebind import rebind
from moyung.state import StateError, open_ref
from moyung.synth import source_from_region
from moyung.tablefile import TableFile
from moyung.tools import JobTools, _drift_ref
from moyung.workbook import Workbook, WorkbookError

from moyung_flow import telemetry
from moyung_flow.cache import LRU, single_flight
from moyung_flow.shapes import add_bins

RUN_GATES = ("after_propose_datasets", "after_spec")
EDITABLE_KNOWLEDGE = ("brief", "glossary", "rules", "target_schema")


def _version(tools: JobTools) -> int:
    h = tools.job.state.history
    return h.current.number if h else 0


def gates(tools: JobTools) -> dict[str, Any]:
    """Timed wrapper (Server-Timing `gates`); see `_gates`."""
    with telemetry.timer("gates"):
        return _gates(tools)


def _gates(tools: JobTools) -> dict[str, Any]:
    """Every checkpoint that matters for the current spec, with whether it blocks now.

    `blocks` says what it holds back: "run" (run_pipeline refuses) or "load" (plan_load
    refuses). `ref` is what an approval must carry to count."""
    s = tools.job.state
    out: list[dict[str, Any]] = []
    errors: list[str] = []
    if s.history is None:
        return {"gates": out, "errors": errors}
    spec = s.history.current.spec
    ref = f"v{_version(tools)}"
    modes = s.hitl.policy.checkpoints

    def add(cp: str, why: str | None, r: str | None, blocks: str, **extra: Any) -> None:
        out.append(
            {
                "checkpoint": cp,
                "mode": modes.get(cp, "off"),
                "blocking": why is not None,
                "reason": why or "",
                "ref": r,
                "blocks": blocks,
                "approval": (
                    a.model_dump(mode="json") if (a := s.hitl.approvals.get(cp)) else None
                ),
                **extra,
            }
        )

    for cp in RUN_GATES:
        add(cp, gate(s.hitl, cp, ref=ref), ref, "run")

    try:
        files = tools._open_all(spec)
    except StateError as e:
        files = None
        errors.append(str(e))
    if files and s.binds:
        with telemetry.timer("rebind"):
            bound = rebind(spec, files, s.binds)
        drifted = tools._drifted(bound, spec, files)
        if drifted:
            dref = _drift_ref(drifted, tools._source_shas(spec, files))
            add(
                "on_rebind_drift",
                gate(s.hitl, "on_rebind_drift", ref=dref),
                dref,
                "run",
                drift={
                    n: {"status": b.status, "diff": list(b.diff), "message": b.message}
                    for n, b in drifted.items()
                },
            )

    rep = s.last_run
    if rep is not None and rep.status != "ok":
        add(
            "after_run",
            gate(s.hitl, "after_run", failed=True, ref=ref),
            ref,
            "load",
            status=rep.status,
        )
    loads = [n for n, o in spec.outputs.items() if o.load is not None]
    if loads:
        add("before_load", gate(s.hitl, "before_load", ref=ref), ref, "load", outputs=loads)
    if spec.excluded:
        add(
            "accept_exclusions",
            gate(s.hitl, "accept_exclusions", ref=ref),
            ref,
            "load",
            excluded={k: dict(v) for k, v in spec.excluded.items()},
        )
    return {"gates": out, "errors": errors}


def _file(tools: JobTools, file: str) -> tuple[str, Any]:
    files = tools.job.state.files
    for i, f in enumerate(files, start=1):
        if file.upper() == f"F{i}" or file in (f.id, f.filename):
            return f"F{i}", open_ref(f, tools.provider)
    raise StateError(f"no file {file!r}")


def _single_sheet(wb: Workbook, fid: str, ref: str, entry: dict) -> dict:
    _, name, _, _ = _region(wb, fid, ref)
    return {**entry, "sheet": {"name": name}}


def source_for_region(tools: JobTools, args: dict) -> dict:
    result = tools.source_for_region(**args)
    if not result.get("text") or result.get("truncated"):
        return result
    entry = json.loads(result["text"])
    if not entry["sheet"].get("name_regex"):
        return result
    ref = args["region_id"]
    fid, wb = tools._book(ref.split(".")[0])
    single = _single_sheet(wb, fid, ref, entry)
    sheets = matching_sheets(wb, Source.model_validate(entry))
    return {
        "text": json.dumps(single, ensure_ascii=False),
        "combined": {"sheets": sheets, "source": entry},
    }


def sheet_cursor(wb: Workbook, fid: str, ref: str) -> duckdb.DuckDBPyConnection:
    entry = source_from_region(wb, fid, ref, "profile")
    if not entry["sheet"].get("name_regex"):
        return region_cursor(wb, fid, ref)
    source = Source.model_validate(_single_sheet(wb, fid, ref, entry))
    con = connect()
    try:
        read_locations(locate_all(wb, source), source, con, "profiled")
    except (NodeError, duckdb.Error) as exc:
        con.close()
        raise WorkbookError(f"{ref}: {str(exc).splitlines()[0]}") from None
    return con


def profile(tools: JobTools, file: str, ref: str = "", cache: LRU | None = None) -> dict[str, Any]:
    """Display-only profile cache keyed (sha, ref, file stat); never used by run/load gates."""
    if cache is None:
        return _profile(tools, file, ref)
    key = None
    for i, f in enumerate(tools.job.state.files, start=1):
        if file.upper() == f"F{i}" or file in (f.id, f.filename):
            try:
                p = tools.provider.open(f.id)
                st = p.stat()
            except (StateError, OSError):
                break
            key = (f.sha256, f"F{i}", ref.upper(), st.st_size, st.st_mtime_ns)
            break
    if key is None:
        return _profile(tools, file, ref)
    hit = cache.get(key)
    if hit is not None:
        return hit
    out = single_flight(("profile", *key), lambda: _profile(tools, file, ref))
    cache.put(key, out, len(json.dumps(out, default=str)) + 200)
    return out


def _profile(tools: JobTools, file: str, ref: str = "") -> dict[str, Any]:
    fid, f = _file(tools, file)
    if isinstance(f, TableFile):
        if ref and ref.upper() != fid:
            raise StateError(f"{fid} is a {f.format} file with no regions; give ref {fid!r}")
        con = connect(read_paths=[f.path])
        try:
            read_table_file(f, Source(kind=f.format, file_role="profile"), con, "profiled")
            prof = profile_table(con, "profiled")
            add_bins(con, "profiled", prof)
        finally:
            con.close()
        label = f"{fid} ({f.format})"
    else:
        if not ref or ref.upper() == fid:
            raise StateError(f"{fid} is a workbook: give a region id such as {fid}.S1.R1")
        con = sheet_cursor(f, fid, ref)
        try:
            prof = profile_table(con, "profiled")
            add_bins(con, "profiled", prof)
        finally:
            con.close()
        label = ref
    return {"file": fid, "ref": ref or fid, "label": label, "sha256": f.sha256, **prof}


def node_catalog() -> list[dict[str, Any]]:
    out = []
    for name in nodes_base.names():
        cls = nodes_base._REGISTRY[name]
        doc = "\n".join(line.strip() for line in (cls.__doc__ or "").strip().splitlines())
        out.append(
            {
                "name": name,
                "doc": doc,
                "min_inputs": cls.min_inputs,
                "max_inputs": cls.max_inputs,
                "schema": cls.Config.model_json_schema(),
            }
        )
    return out


def update_knowledge(tools: JobTools, patch: dict[str, Any]) -> dict[str, Any]:
    """Change the parts a person writes. `qa_log` stays the record of answers and `examples`
    stay as the library keeps them."""
    bad = sorted(set(patch) - set(EDITABLE_KNOWLEDGE))
    if bad:
        raise StateError(f"cannot edit {', '.join(bad)}; editable: {', '.join(EDITABLE_KNOWLEDGE)}")

    def apply(s: Any) -> Any:
        merged = {**s.knowledge.model_dump(mode="json"), **patch}
        return s.model_copy(update={"knowledge": Knowledge.model_validate(merged)})

    return tools.job.update(apply).knowledge.model_dump(mode="json")
