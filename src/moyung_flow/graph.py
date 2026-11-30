"""The flow canvas, derived from the saved spec. The spec is the only truth: this module only
reads it, so the canvas can never disagree with what `run_pipeline` runs."""

from __future__ import annotations

from typing import Any

from moyung.pipeline import PipelineSpec

ZONES = ("ingest", "transform", "quality", "ml", "output", "load")


def _status(name: str, run: Any) -> str:
    if run is None:
        return "not_run"
    if name in (run.get("blocked") or []):
        return "blocked"
    return "ok" if run.get("status") in ("ok", "partial") else run.get("status", "not_run")


def flow_graph(spec: PipelineSpec | None, run: dict | None = None) -> dict:
    """Nodes and edges for React Flow. Node ids: `src:<name>`, `step:<id>`, `check:<name>`,
    `ml`, `out:<name>`, `load:<name>`. Every edge points from a table to what reads it."""
    if spec is None:
        return {"nodes": [], "edges": []}
    nodes: list[dict] = []
    edges: list[dict] = []
    table_node: dict[str, str] = {}

    for name, src in spec.sources.items():
        nid = f"src:{name}"
        table_node[name] = nid
        nodes.append(
            {
                "id": nid,
                "zone": "ingest",
                "kind": "source",
                "label": name,
                "data": src.model_dump(exclude_defaults=True),
            }
        )
    for step in spec.steps:
        nid = f"step:{step.id}"
        table_node[step.id] = nid
        nodes.append(
            {
                "id": nid,
                "zone": "transform",
                "kind": step.node,
                "label": step.id,
                "data": step.config,
            }
        )
        for inp in step.inputs:
            if inp in table_node:
                edges.append({"source": table_node[inp], "target": nid, "table": inp})
    for name, check in spec.checks.items():
        nid = f"check:{name}"
        data = check.model_dump(exclude_defaults=True)
        nodes.append({"id": nid, "zone": "quality", "kind": "check", "label": name, "data": data})
        for table in _check_tables(data):
            if table in table_node:
                edges.append({"source": table_node[table], "target": nid, "table": table})
    if spec.ml is not None:
        data = spec.ml.model_dump(exclude_defaults=True)
        nodes.append({"id": "ml", "zone": "ml", "kind": "ml", "label": "ml", "data": data})
        if data.get("input") in table_node:
            edges.append(
                {"source": table_node[data["input"]], "target": "ml", "table": data["input"]}
            )
    for name, out in spec.outputs.items():
        nid = f"out:{name}"
        nodes.append(
            {
                "id": nid,
                "zone": "output",
                "kind": "output",
                "label": name,
                "data": out.model_dump(exclude={"load"}, exclude_defaults=True),
                "status": _status(name, run),
            }
        )
        if out.input in table_node:
            edges.append({"source": table_node[out.input], "target": nid, "table": out.input})
        if out.load is not None:
            lid = f"load:{name}"
            nodes.append(
                {
                    "id": lid,
                    "zone": "load",
                    "kind": "load",
                    "label": out.load.table,
                    "data": out.load.model_dump(exclude_defaults=True),
                }
            )
            edges.append({"source": nid, "target": lid, "table": name})
    for i, e in enumerate(edges):
        e["id"] = f"e{i}"
    return {"nodes": nodes, "edges": edges}


def _check_tables(data: dict) -> list[str]:
    found = [data[k] for k in ("table", "ref_table") if isinstance(data.get(k), str)]
    for key in ("left", "right"):
        side = data.get(key)
        if isinstance(side, dict) and isinstance(side.get("table"), str):
            found.append(side["table"])
    return found
