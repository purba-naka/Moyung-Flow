"""HTTP surface for the React app. A thin wrapper: every data decision is moyung's.

Single local user: the approver name comes from MOYUNG_FLOW_USER (default "local").
Runs start only from POST /runs (a person's click), never from the agent.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import threading
import time
import uuid
from collections.abc import Callable
from contextlib import asynccontextmanager, suppress
from datetime import UTC, datetime, timedelta
from functools import cache, wraps
from pathlib import Path
from typing import Annotated, Any

from fastapi import Body, Depends, FastAPI, File, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from moyung.engine import PipelineError
from moyung.pipeline import SpecError, dump_spec, parse_spec
from moyung.state import Job, JobState
from moyung.tablefile import TableFileError
from moyung.tools import _ERRORS as MOYUNG_TOOL_ERRORS
from pydantic import BaseModel, Field
from sse_starlette.sse import EventSourceResponse

from moyung_flow import (
    drafts,
    explore,
    host,
    notes,
    outputs,
    pools,
    questions,
    repair,
    tables,
    telemetry,
    warehouse,
)
from moyung_flow.agent import NEVER_FOR_MODELS, SUBAGENT_TOOLS, Agent
from moyung_flow.breaker import Breaker
from moyung_flow.cache import _stat
from moyung_flow.config import (
    config_fix,
    config_problems,
    effective_model,
    find_env,
    key_is_set,
    load_env,
    web_dist,
)
from moyung_flow.graph import flow_graph
from moyung_flow.gzip_api import ApiGZip
from moyung_flow.jsonfast import FastJSONResponse as JSONResponse
from moyung_flow.runner import Runner
from moyung_flow.sending import Occupied, Refused, Sender
from moyung_flow.spa_static import SpaStatic
from moyung_flow.warehouse import SendError
from moyung_flow.watch import Watcher, folder_state, scan_once
from moyung_flow.workspace import (
    TABLE_EXTENSIONS,
    UploadError,
    Workspace,
    WorkspaceBusy,
    WorkspaceError,
)

UI_TOOLS = (
    frozenset(
        {
            "job_summary",
            "list_files",
            "workbook_map",
            "sheet_regions",
            "render_range",
            "profile_region",
            "sample_data",
            "relate_tables",
            "find_text",
            "compare_sheets",
            "formula_lineage",
            "propose_datasets",
            "source_for_region",
            "ml_candidates",
            "node_catalog",
            "lookup_knowledge",
            "pending_questions",
            "get_spec",
            "validate_spec",
            "spec_history",
            "rebind_sources",
            "last_run",
            "verify_run",
            "plan_load",
            "edit_spec",
            "save_spec",
        }
    )
    - NEVER_FOR_MODELS
)


MUTATING_TOOLS = frozenset({"rebind_sources", "edit_spec", "save_spec", "plan_load", "verify_run"})


class NewJob(BaseModel):
    id: str
    title: str = ""


class SpecBody(BaseModel):
    spec_json: str
    note: str = ""
    base: int | None = None  # the version the edit started from; another one now is a conflict


class Approve(BaseModel):
    checkpoint: str
    ref: str = ""


class Answer(BaseModel):
    question_id: str
    reply: str


class Chat(BaseModel):
    message: str
    context: dict[str, str] | None = None
    plan_first: bool | None = None


def _context_line(job_id: str, version: int | None, ctx: dict[str, str] | None) -> str:
    """What the person has in view, as one sanitized line for the model. Only known keys,
    short, one line each: the UI cannot smuggle instructions in through it."""

    def clean(v: object) -> str:
        return " ".join(str(v).split())[:80]

    parts = [f"project {clean(job_id)}"]
    if version:
        parts.append(f"saved spec v{version}")
    ctx = ctx or {}
    if ctx.get("run"):
        parts.append(f"last run {clean(ctx['run'])}")
    if ctx.get("node_label"):
        kind = f", {clean(ctx['node_kind'])}" if ctx.get("node_kind") else ""
        parts.append(
            f"selected node: {clean(ctx['node_label'])} ({clean(ctx.get('node_id', ''))}{kind})"
        )
    return "; ".join(parts)


class WatchCfg(BaseModel):
    folder: str
    role: str
    extensions: list[str] = []


class KnowledgePatch(BaseModel):
    model_config = {"extra": "forbid"}

    brief: str | None = None
    glossary: dict[str, str] | None = None
    rules: list[str] | None = None
    target_schema: dict[str, str] | None = None


class WarehouseTestBody(BaseModel):
    platform: str
    database: str = ""
    schema_name: str = Field("", alias="schema")
    stage: str = ""

    def address(self) -> dict[str, str]:
        return {"database": self.database, "schema": self.schema_name, "stage": self.stage}


class SendBody(WarehouseTestBody):
    output: str


class LoadRecordBody(BaseModel):
    output: str
    status: str
    rows: int
    note: str = ""


EDITOR_NOTE = "edited in the JSON editor"


def _normal(text: str) -> dict:
    """A spec as moyung stores it (defaults filled in), so two forms of one spec compare equal."""
    return json.loads(dump_spec(parse_spec(text))) if text.strip() else {}


def _sections_changed(old: str, new: str) -> list[str]:
    try:
        a, b = _normal(old), _normal(new)
    except (SpecError, ValueError):
        return []
    return sorted(k for k in set(a) | set(b) if a.get(k) != b.get(k))


@cache
def _node_catalog() -> list[dict]:
    return host.node_catalog()


def _now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


USER_ERRORS = (*MOYUNG_TOOL_ERRORS, PipelineError, TableFileError)


def _existing_job(request: Request, job_id: str) -> str:
    """Every /api/jobs/{job_id} route takes `JobId`, so a bad or unknown id is a 404 before
    the route body runs; a new route cannot forget the check."""
    ws: Workspace = request.app.state.ws
    try:
        found = ws.exists(job_id)
    except WorkspaceError as e:
        raise HTTPException(404, str(e)) from None
    if not found:
        raise HTTPException(404, f"no job {job_id!r}")
    return job_id


JobId = Annotated[str, Depends(_existing_job)]


def _user() -> str:
    return os.environ.get("MOYUNG_FLOW_USER", "local")


def create_app(
    root: str | Path | None = None,
    completion: Any = None,
    watch_interval: float | None = None,
    web_dir: str | Path | None = None,
    *,
    optimized_quality: bool = False,
    strict_quality: bool = False,
    shared_reads: bool = False,
    focused_reads: bool = False,
    evidence_first_facts: bool = False,
    fact_tokens: int | None = None,
    fact_hedge: float | None = None,
    builder_direct: bool = False,
    builder_quality: bool = False,
    builder_quality_loader: bool = False,
    builder_quality_loader_single: bool = False,
    builder_quality_loader_compact: bool = False,
    multi_source: bool = False,
    compact_context: bool = False,
    explorer_builder: bool = False,
    explorer_quality: bool = False,
    explorer_ml: bool = False,
    builder_tokens: int | None = None,
    ml_direct: bool = False,
    load_direct: bool = False,
    quality_loader: bool = False,
    fast_router: bool = False,
    quality_observer: Callable[[str, dict], None] | None = None,
    warehouse_opener: warehouse.Connect | None = None,
) -> FastAPI:
    ws = Workspace(root or os.environ.get("MOYUNG_FLOW_HOME", Path.home() / ".moyung-flow"))
    runner = Runner(ws)

    def reconcile_apply(job_id: str):
        meta = ws.read_meta(job_id)
        pid = meta.get("applying_proposal")
        if not pid:
            return
        proposal = _find_proposal(meta, pid)
        t = tools(job_id)
        version = (proposal["base_version"] or 0) + 1
        history = t.job.state.history
        if not history or history.current.number < version:
            _set_proposal(job_id, pid, status="pending")
        elif t.get_spec(version).get("text") == dump_spec(parse_spec(proposal["after"])):
            changed(job_id)
            _set_proposal(job_id, pid, status="applied", applied_version=version)
        else:
            _set_proposal(job_id, pid, status="stale")

    def serialize_spec(fn):
        @wraps(fn)
        def locked(job_id: JobId, *args, **kwargs):
            with ws.exclusive(job_id, "spec"):
                reconcile_apply(job_id)
                return fn(job_id, *args, **kwargs)

        return locked

    def send_moved(job_id: str) -> None:
        runner.emit(job_id, "job_changed", changed=["job"])

    def send_settled(job_id: str) -> None:
        changed(job_id)
        runner.emit(job_id, "job_changed", changed=["job", "gates"])

    sender = Sender(ws, send_settled, send_moved, warehouse_opener)
    cancels: dict[str, threading.Event] = {}
    breaker = Breaker()
    watcher = Watcher(ws, watch_interval, emit=runner.emit) if watch_interval else None
    model = effective_model()

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        if watcher:
            watcher.start()
        yield
        if watcher:
            watcher.stop()

    app = FastAPI(title="Moyung Flow", lifespan=lifespan, default_response_class=JSONResponse)
    app.add_middleware(ApiGZip)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173"],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.ws, app.state.runner, app.state.sender = ws, runner, sender

    @app.exception_handler(WorkspaceBusy)
    async def workspace_busy(_: Request, exc: WorkspaceBusy) -> JSONResponse:
        return JSONResponse(
            {"detail": "workspace busy", "retry_after": 1},
            status_code=503,
            headers={"Retry-After": "1"},
        )

    @app.exception_handler(WorkspaceError)
    async def workspace_error(_: Request, e: WorkspaceError) -> JSONResponse:
        return JSONResponse({"detail": str(e)}, status_code=404)

    def tools(job_id: str):
        try:
            return ws.tools(job_id)
        except WorkspaceError as e:
            raise HTTPException(404, str(e)) from None

    warm_slot = threading.Semaphore(1)

    def _warm_brief(job_id: str, file_id: str) -> None:
        """Build the co-pilot's brief for a new workbook in the background, so its first turn
        reads the map, regions and profiles from cache (a 160-sheet xlsx costs ~10s cold, <1s
        warm). Best effort; never fails an upload."""
        if not file_id.lower().endswith((".xlsx", ".xlsm", ".xls")):
            return

        def work() -> None:
            with warm_slot:
                try:
                    Agent(ws.tools(job_id), model)._brief()
                except Exception:  # noqa: BLE001
                    telemetry.log.warning("upload.warm_failed", extra={"job_id": job_id})

        threading.Thread(target=work, daemon=True, name="warm-map").start()

    def ok(result: dict) -> dict:
        if "error" in result:
            raise HTTPException(409 if result.get("conflict") else 422, result["error"])
        return result

    def changed(job_id: str) -> None:
        """A mutation touched what the gates display: drop cached gates and the persisted
        blocking summary (the stat key would catch it too; this is the explicit rule)."""
        ws.cache.invalidate(job_id)

        def drop(m: dict) -> dict:
            m.pop("blocking_summary", None)
            return m

        try:
            ws.update_meta(job_id, drop)
        except WorkspaceError:
            pass

    def host_call(fn: Any, *args: Any) -> Any:
        """Host reads raise what moyung raises. The errors moyung's own tools turn into a
        message for the person are a 422 here too; anything else stays a 500 (a bug)."""
        try:
            return fn(*args)
        except USER_ERRORS as e:
            raise HTTPException(422, str(e).splitlines()[0]) from None

    def vtoken(job_id: str) -> str:
        """Changes whenever what the job/gates views show changes: the display-cache key
        (state file, uploaded files, generation), flow.json (stat) and whether a run is going."""
        raw = json.dumps(
            [
                ws.cache.key(job_id),
                _stat(ws.job_dir(job_id) / "flow.json"),
                runner.busy(job_id),
                sender.now(job_id),
            ],
            default=str,
        )
        return hashlib.sha1(raw.encode()).hexdigest()[:16]

    def conditional(request: Request, token: str, payload: Any) -> Response:
        """JSON with a strong ETag; 304 (no body) when the client already has it."""
        etag = f'"{token}"'
        headers = {"ETag": etag, "Cache-Control": "no-cache"}
        sent = [t.strip() for t in request.headers.get("if-none-match", "").split(",")]
        if etag in sent:
            return Response(status_code=304, headers=headers)
        return JSONResponse(payload, headers=headers)

    @app.exception_handler(pools.Busy)
    async def busy(_: Request, e: pools.Busy) -> JSONResponse:
        return JSONResponse(
            {"detail": "busy", "retry_after": e.retry_after},
            status_code=503,
            headers={"Retry-After": str(e.retry_after)},
        )

    @app.get("/api/health")
    async def health() -> dict:
        return {"ok": True, "user": _user(), "model": model, "llm": breaker.snapshot()}

    @app.get("/api/settings")
    async def settings() -> dict:
        """What the server runs with. Read from env at start; the UI shows it, never edits it.
        The API key is reported as set or not, never its value."""
        probe = Agent.__init__.__defaults__ or ()
        defaults = dict(zip(("completion", "max_steps", "max_parallel", "token_budget"), probe))
        return {
            "model": {
                "MOYUNG_FLOW_MODEL": model,
                "OPENAI_API_BASE": os.environ.get("OPENAI_API_BASE", ""),
                "api_key_set": key_is_set(model),
            },
            "problems": config_problems(),
            "fix": config_fix(),
            "env_file": str(env_file) if (env_file := find_env()) else None,
            "agent": {k: defaults.get(k) for k in ("max_steps", "max_parallel", "token_budget")},
            "workspace": {
                "MOYUNG_FLOW_HOME": str(ws.root),
                "MOYUNG_FLOW_USER": _user(),
                "PORT": os.environ.get("PORT", "8000"),
                "CORS": "http://localhost:5173",
                "watch_interval_s": watch_interval,
            },
            "never_for_models": sorted(
                NEVER_FOR_MODELS
                | {"approve", "answer", "add_file", "add_connection", "record_load", "send_load"}
            ),
            "subagents": {k: list(v) for k, v in SUBAGENT_TOOLS.items()},
            "watch_extensions": list(TABLE_EXTENSIONS),
        }

    @app.get("/api/nodes")
    def nodes(request: Request) -> Response:
        return conditional(request, "nodes", _node_catalog())

    @app.get("/api/jobs")
    def list_jobs() -> list[dict]:
        """Each entry carries what the projects table shows, so the page makes one request.
        A job that fails to load keeps its row with `error` set instead of failing the list."""
        out = []
        for job_id in ws.job_ids():
            entry = {"id": job_id, "title": job_id}
            try:
                meta = ws.read_meta(job_id)
                entry["title"] = meta.get("title", job_id)
                raw = ws.store.load(job_id)
                st = (
                    JobState.model_validate_json(raw)
                    if raw is not None
                    else Job.open(job_id, ws.store).state
                )
                if st.job_id != job_id:
                    raise WorkspaceError("Stored job ID does not match")
                blocking, fresh_summary = ws.cache.blocking(
                    job_id,
                    lambda j=job_id: host.gates(ws.tools(j)),
                    meta.get("blocking_summary"),
                )
                if fresh_summary is not None:
                    ws.update_meta(job_id, lambda m, s=fresh_summary: {**m, "blocking_summary": s})
                versions = (st.history.versions if st.history else None) or []
                out.append(
                    {
                        **entry,
                        "files": [f.model_dump(mode="json") for f in st.files],
                        "spec_version": versions[-1].number if versions else None,
                        "last_run": st.runs[-1].model_dump(mode="json") if st.runs else None,
                        "decisions": len(st.hitl.pending)
                        + len(meta.get("run_requests", []))
                        + blocking,
                    }
                )
            except Exception as e:  # noqa: BLE001
                telemetry.log.exception("jobs.list_entry_failed", extra={"job_id": job_id})
                out.append(
                    {**entry, "error": str(e).splitlines()[0] if str(e) else type(e).__name__}
                )
        return out

    @app.get("/api/overview")
    def overview(days: int = Query(14, ge=1, le=90)) -> dict:
        """Workspace dashboard: runs per day (UTC) across every job, jobs running now and the
        latest runs. Jobs that fail to load are skipped (the projects list reports them)."""
        today = datetime.now(UTC).date()
        start = today - timedelta(days=days - 1)
        buckets = {
            (start + timedelta(days=i)).isoformat(): {"ok": 0, "partial": 0, "failed": 0}
            for i in range(days)
        }
        recent: list[dict] = []
        running: list[str] = []
        for entry in ws.list():
            job_id = entry["id"]
            if runner.busy(job_id):
                running.append(job_id)
            try:
                runs = Job.open(job_id, ws.store).state.runs
            except Exception:  # noqa: BLE001
                telemetry.log.debug("overview.job_skipped", extra={"job_id": job_id})
                continue
            for r in runs:
                d = r.model_dump(mode="json")
                b = buckets.get(str(d.get("at", ""))[:10])
                if b is not None and d.get("status") in b:
                    b[d["status"]] += 1
            for r in runs[-10:]:
                d = r.model_dump(mode="json")
                recent.append(
                    {
                        "job_id": job_id,
                        "title": entry.get("title", job_id),
                        "at": d.get("at"),
                        "status": d.get("status"),
                        "seconds": d.get("seconds"),
                    }
                )
        recent.sort(key=lambda x: str(x["at"]), reverse=True)
        return {
            "days": [{"date": k, **v} for k, v in buckets.items()],
            "running": running,
            "recent": recent[:10],
        }

    @app.post("/api/jobs", status_code=201)
    def create_job(body: NewJob) -> dict:
        try:
            return ws.create(body.id, body.title)
        except WorkspaceError as e:
            raise HTTPException(422, str(e)) from None

    def job_view(job_id: str) -> dict:
        st = Job.open(job_id, ws.store).state  # opened once; only the fields shown are dumped
        meta = ws.read_meta(job_id)

        def dump(x: Any) -> Any:
            return x.model_dump(mode="json")

        versions = st.history.versions if st.history else ()
        return {
            "id": job_id,
            "title": meta.get("title", job_id),
            "files": [dump(f) for f in st.files],
            "roles": dict(st.roles),
            "connections": [dump(c) for c in st.connections],
            "spec_version": versions[-1].number if versions else None,
            "pending": [dump(p) for p in st.hitl.pending],
            "approvals": {k: dump(v) for k, v in st.hitl.approvals.items()},
            "policy": dump(st.hitl.policy),
            "runs": [dump(r) for r in st.runs],
            "run_requests": meta.get("run_requests", []),
            "running": runner.busy(job_id),
            "sending": sender.now(job_id),
            "watch": meta.get("watch"),
            "loads": [dump(x) for x in st.loads],
            "planned": dump(st.planned) if st.planned else None,
            "has_ml": bool(versions and versions[-1].spec.ml),
            "editor_usage": meta.get("editor_usage", {}),
            "last_run_error": meta.get("last_run_error"),
        }

    def gates_of(job_id: str, fresh: bool = False) -> dict:
        return host_call(ws.cache.cached_gates, job_id, lambda: host.gates(tools(job_id)), fresh)

    runner.hints = lambda job_id: {"vtoken": vtoken(job_id)}

    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: JobId, request: Request) -> Response:
        return conditional(request, vtoken(job_id), job_view(job_id))

    @app.get("/api/jobs/{job_id}/view")
    def get_view(job_id: JobId, request: Request) -> Response:
        """Job and gates in one request, both from the display cache."""
        token = vtoken(job_id)
        if f'"{token}"' in [t.strip() for t in request.headers.get("if-none-match", "").split(",")]:
            return conditional(request, token, None)
        g = gates_of(job_id)
        body = {
            "job": job_view(job_id),
            "gates": g["gates"],
            "errors": g["errors"],
            "vtoken": token,
        }
        return conditional(request, token, body)

    @app.get("/api/jobs/{job_id}/gates")
    def gates(job_id: JobId, request: Request, fresh: int = 0) -> Response:
        """Display only: cached per job state/files; `?fresh=1` recomputes. Runs and loads
        never read this cache."""
        value = gates_of(job_id, bool(fresh))
        return conditional(request, "g" + vtoken(job_id), value)

    @app.get("/api/jobs/{job_id}/profile")
    @pools.heavy
    def profile(job_id: JobId, file: str, ref: str = "") -> dict:
        return host_call(host.profile, tools(job_id), file, ref, ws.cache.profiles)

    @app.get("/api/jobs/{job_id}/files/{file}/tables")
    @pools.heavy
    def file_tables(job_id: JobId, file: str, sheet: str = "") -> dict:
        return host_call(explore.tables, tools(job_id), file, sheet)

    @app.get("/api/jobs/{job_id}/files/{file}/rows")
    @pools.heavy
    def file_rows(
        job_id: JobId,
        file: str,
        ref: str = "",
        strategy: str = "head_tail",
        n: int = Query(50, ge=1, le=200),
        column: str = "",
        where: str = "",
    ) -> dict:
        return host_call(explore.rows, tools(job_id), file, ref, strategy, n, column, where)

    @app.get("/api/jobs/{job_id}/files/{file}/repair")
    @pools.heavy
    def file_repair(job_id: JobId, file: str) -> dict:
        """What was misread in a CSV and the corrected table; changes nothing."""
        return host_call(repair.find, tools(job_id), file, ws.cache.profiles)

    @app.post("/api/jobs/{job_id}/files/{file}/repair")
    @pools.heavy
    @serialize_spec
    def apply_repair(job_id: JobId, file: str) -> dict:
        """Saves the fix as the next spec version. It waits for approval like any version."""
        t = tools(job_id)
        spec = host_call(repair.build, t, file, ws.cache.profiles)
        try:
            result = ok(t.save_spec(json.dumps(spec), f"perbaiki cara membaca {file}"))
        finally:
            changed(job_id)
        if result.get("saved") is False:
            raise HTTPException(422, result.get("text", "not saved"))
        return result

    @app.get("/api/jobs/{job_id}/knowledge")
    def knowledge(job_id: JobId) -> dict:
        tools(job_id)
        return Job.open(job_id, ws.store).state.knowledge.model_dump(mode="json")

    @app.get("/api/jobs/{job_id}/knowledge/notes")
    def knowledge_notes(job_id: JobId) -> dict:
        """The very text the co-pilot gets with every message, and what did not fit."""
        tools(job_id)
        return notes.compose(Job.open(job_id, ws.store).state.knowledge)

    @app.get("/api/jobs/{job_id}/knowledge/questions")
    @pools.heavy
    def knowledge_questions(job_id: JobId) -> list[dict]:
        return host_call(questions.find, tools(job_id), ws.cache.profiles)

    @app.patch("/api/jobs/{job_id}/knowledge")
    def patch_knowledge(job_id: JobId, body: KnowledgePatch) -> dict:
        patch = body.model_dump(exclude_unset=True)
        return host_call(host.update_knowledge, tools(job_id), patch)

    @app.post("/api/jobs/{job_id}/load/plan")
    @pools.heavy
    def load_plan(job_id: JobId, body: dict = Body(...)) -> dict:  # noqa: B008
        args = {
            k: v
            for k, v in body.items()
            if k in ("platform", "output", "database", "schema", "stage", "existing_columns")
        }
        return ok(tools(job_id).plan_load(**args))

    @app.get("/api/warehouse")
    def warehouses() -> list[dict]:
        """Which platforms can be sent to and what each still needs. Secrets are set or not."""
        return sender.platforms()

    @app.post("/api/warehouse/test")
    def warehouse_test(body: WarehouseTestBody) -> dict:
        """Logs in and looks; changes nothing there."""
        try:
            return sender.test(body.platform, body.address())
        except Occupied as e:
            raise HTTPException(409, str(e)) from None
        except SendError as e:
            raise HTTPException(422, e.text) from None

    @app.post("/api/jobs/{job_id}/load/send", status_code=202)
    @pools.heavy
    def load_send(job_id: JobId, body: SendBody) -> dict:
        """A person sends one output of the last run. The answer only says that it started; how it
        went is a load record of the job, like one made by hand."""
        try:
            sender.start(job_id, body.platform, body.output, body.address())
        except Occupied as e:
            raise HTTPException(409, str(e)) from None
        except Refused as e:
            raise HTTPException(422, str(e)) from None
        except SendError as e:
            raise HTTPException(422, e.text) from None
        finally:
            changed(job_id)
        return {"started": True, "by": _user()}

    @app.post("/api/jobs/{job_id}/load/record")
    def load_record(job_id: JobId, body: LoadRecordBody) -> dict:
        changed(job_id)
        return ok(tools(job_id).record_load(body.output, body.status, body.rows, body.note))

    @app.get("/api/jobs/{job_id}/scan-log")
    def scan_log(job_id: JobId, limit: int = Query(500, ge=1, le=500)) -> list[dict]:
        tools(job_id)
        return list(reversed(ws.read_meta(job_id).get("scan_log", [])[-limit:]))

    @app.get("/api/jobs/{job_id}/runs")
    def run_history(
        job_id: JobId, limit: int = Query(20, ge=1, le=100), before: int | None = Query(None, ge=0)
    ) -> dict:
        """Run history, newest first. `before` is an index into the full list (a cursor from
        `next_before`); omit it for the newest page."""
        runs = tools(job_id).job.state.runs
        end = len(runs) if before is None else min(before, len(runs))
        start = max(0, end - limit)
        page = [r.model_dump(mode="json") for r in reversed(runs[start:end])]
        return {"runs": page, "total": len(runs), "next_before": start or None}

    @app.post("/api/jobs/{job_id}/files", status_code=201)
    async def upload(job_id: JobId, role: str = "", file: UploadFile = File(...)) -> dict:  # noqa: B008
        t = tools(job_id)
        try:
            file_id = ws.save_upload(job_id, file.filename or "file", await file.read())
        except UploadError as e:
            raise HTTPException(422, str(e)) from None
        try:
            result = ok(t.add_file(file_id, file.filename or file_id, role))
        finally:
            changed(job_id)
        _warm_brief(job_id, file_id)
        return result

    @app.get("/api/jobs/{job_id}/flow")
    def flow(job_id: JobId) -> dict:
        st = Job.open(job_id, ws.store).state
        spec = st.history.current.spec if st.history else None
        run = st.last_run.model_dump(mode="json") if st.last_run else None
        return flow_graph(spec, run)

    @app.get("/api/jobs/{job_id}/spec")
    def get_spec(job_id: JobId, version: int = 0) -> dict:
        t = tools(job_id)
        result = t.get_spec(version)
        if "error" in result and "no spec saved" in result["error"]:
            return {"version": 0, "text": ""}
        return ok(result)

    @app.put("/api/jobs/{job_id}/spec")
    @pools.heavy
    @serialize_spec
    def put_spec(job_id: JobId, body: SpecBody) -> dict:
        t = tools(job_id)
        history = t.job.state.history
        if body.base is not None and body.base != (now := history.current.number if history else 0):
            raise HTTPException(409, f"versi tersimpan sekarang v{now}, bukan v{body.base}")
        before = t.get_spec().get("text", "") if history else ""
        try:
            result = ok(t.save_spec(body.spec_json, body.note or "edited in the editor"))
        finally:
            changed(job_id)
        if result.get("saved") is False:
            raise HTTPException(422, result.get("text", "not saved"))
        if body.note == EDITOR_NOTE:
            parts = _sections_changed(before, body.spec_json)

            def count(m: dict) -> dict:
                use = m.setdefault("editor_usage", {"saves": 0, "sections": {}})
                use["saves"] += 1
                for p in parts:
                    use["sections"][p] = use["sections"].get(p, 0) + 1
                return m

            ws.update_meta(job_id, count)
        return result

    @app.patch("/api/jobs/{job_id}/spec")
    @pools.heavy
    @serialize_spec
    def patch_spec(job_id: JobId, body: dict = Body(...)) -> dict:  # noqa: B008
        """moyung edit_spec: change one step or section; saved as the next version."""
        patch = body.get("patch")
        if not isinstance(patch, dict):
            raise HTTPException(422, 'body must be {"patch": {...}, "note": "..."}')
        try:
            result = ok(tools(job_id).edit_spec(json.dumps(patch), str(body.get("note") or "")))
        finally:
            changed(job_id)
        if result.get("saved") is False:
            raise HTTPException(422, result.get("text", "not saved"))
        return result

    @app.post("/api/jobs/{job_id}/spec/validate")
    @pools.heavy
    def validate(job_id: JobId, body: SpecBody | None = None) -> dict:
        return ok(tools(job_id).validate_spec(body.spec_json if body else ""))

    @app.post("/api/jobs/{job_id}/draft/check")
    @pools.heavy
    def draft_check(job_id: JobId, body: SpecBody) -> dict:
        """Columns and problems of a spec that is still being edited; nothing is saved."""
        return host_call(drafts.check, tools(job_id), job_id, body.spec_json, ws.cache.tables)

    @app.post("/api/jobs/{job_id}/draft/tables/{name}")
    @pools.heavy
    def draft_table(job_id: JobId, name: str, body: SpecBody) -> dict:
        """Rows of one table of such a spec, computed in a temporary folder and thrown away."""
        return host_call(drafts.table, tools(job_id), job_id, body.spec_json, name, ws.cache.tables)

    @app.post("/api/jobs/{job_id}/tools/{name}")
    @pools.heavy
    def call_tool(job_id: JobId, name: str, args: dict = Body(default={})) -> dict:  # noqa: B008
        if name not in UI_TOOLS:
            raise HTTPException(403, f"tool {name!r} is not open to the UI")
        if name == "source_for_region":
            return host_call(host.source_for_region, tools(job_id), args)
        if name in {"edit_spec", "save_spec"}:
            with ws.exclusive(job_id, "spec"):
                reconcile_apply(job_id)
                return invoke_ui_tool(job_id, name, args)
        return invoke_ui_tool(job_id, name, args)

    def invoke_ui_tool(job_id: JobId, name: str, args: dict) -> dict:
        fn = getattr(tools(job_id), name)
        try:
            return fn(**args)
        except TypeError as e:
            raise HTTPException(422, str(e)) from None
        finally:
            if name in MUTATING_TOOLS:
                changed(job_id)

    @app.get("/api/jobs/{job_id}/runs/last")
    def last_run(job_id: JobId) -> dict:
        t = tools(job_id)  # the one open of the job
        st = t.job.state
        report = st.last_run.model_dump(mode="json") if st.last_run else None
        return {"report": report, "text": t.last_run().get("text", "")}

    @app.get("/api/jobs/{job_id}/tables/{name}/sample")
    @pools.heavy
    def table_sample(job_id: JobId, name: str, n: int = Query(50, ge=1, le=200)) -> dict:
        """Rows of a source or step of the last run, computed again without touching the job."""
        return host_call(tables.sample, tools(job_id), job_id, name, n, ws.cache.tables)

    # ---- outputs of the last run: read-only views (sample, profile, totals, download) ----
    @app.get("/api/jobs/{job_id}/outputs/{name}/sample")
    @pools.heavy
    def output_sample(
        job_id: JobId,
        name: str,
        strategy: str = "head",
        n: int = Query(50, ge=1, le=200),
        column: str = "",
        where: str = "",
    ) -> dict:
        return host_call(outputs.sample, tools(job_id), name, strategy, n, column, where)

    @app.get("/api/jobs/{job_id}/outputs/{name}/profile")
    @pools.heavy
    def output_profile(job_id: JobId, name: str) -> dict:
        return host_call(outputs.profile, tools(job_id), name)

    @app.get("/api/jobs/{job_id}/outputs/{name}/totals")
    @pools.heavy
    def output_totals(job_id: JobId, name: str) -> dict:
        return host_call(outputs.totals, tools(job_id), name)

    @app.get("/api/jobs/{job_id}/outputs/{name}/download")
    @pools.heavy
    def output_download(
        job_id: JobId, name: str, format: str = Query("original", pattern="^(original|csv|xlsx)$")
    ) -> Response:
        path, filename, temporary = host_call(outputs.download, tools(job_id), name, format)
        media = {
            "csv": "text/csv",
            "parquet": "application/vnd.apache.parquet",
            "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }
        try:
            body = path.read_bytes()
        finally:
            if temporary:
                path.unlink(missing_ok=True)
                path.parent.rmdir()
        return Response(
            body,
            media_type=media.get(filename.rsplit(".", 1)[-1], "application/octet-stream"),
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    @app.post("/api/jobs/{job_id}/runs", status_code=202)
    def confirm_run(job_id: JobId) -> dict:
        """A person confirms a run. Pending run requests are closed by it."""
        tools(job_id)
        if sender.now(job_id):
            raise HTTPException(409, "Hasilnya sedang dikirim ke database. Tunggu sampai selesai.")

        def close(result: dict) -> None:
            """A finished run closes the requests; a refused one keeps them and says why."""
            err = result.get("error")

            recovered = False

            def apply(m: dict) -> dict:
                nonlocal recovered
                if err:
                    return {**m, "last_run_error": {"at": _now_iso(), "text": str(err)[:2000]}}
                recovered = bool(result.get("ok") and m.get("last_run_error"))
                return {**m, "run_requests": [], "last_run_error": None}

            ws.update_meta(job_id, apply)
            if recovered:
                telemetry.REG.inc("mf_run_recoveries_total")
            changed(job_id)

        def settled() -> None:
            """Sent after the job is free: the view token includes "a run is going", so an earlier
            event would carry a token no later view has, and could be answered with a stale view."""
            runner.emit(job_id, "job_changed", changed=["job", "gates"])

        if not runner.start(job_id, _user(), on_done=close, on_released=settled):
            raise HTTPException(409, "a run is already going for this job")
        return {"started": True, "by": _user()}

    @app.delete("/api/jobs/{job_id}/run-requests")
    def decline_runs(job_id: JobId) -> dict:
        ws.update_meta(job_id, lambda m: {**m, "run_requests": []})
        return {"declined": True}

    @app.post("/api/jobs/{job_id}/approve")
    def approve(job_id: JobId, body: Approve) -> dict:
        try:
            result = ok(tools(job_id).approve(body.checkpoint, _user(), body.ref))
        finally:
            changed(job_id)
        runner.emit(job_id, "approved", checkpoint=body.checkpoint, by=_user())
        return result

    @app.post("/api/jobs/{job_id}/answer")
    def answer(job_id: JobId, body: Answer) -> dict:
        try:
            return ok(tools(job_id).answer(body.question_id, body.reply))
        finally:
            changed(job_id)

    def chat_messages(job_id: str):
        meta = ws.read_meta(job_id)
        if meta.get("applying_proposal"):
            with ws.exclusive(job_id, "spec"):
                reconcile_apply(job_id)
                meta = ws.read_meta(job_id)
        return meta.get("chat", [])

    @app.get("/api/jobs/{job_id}/chat")
    def chat_log(job_id: JobId) -> list[dict]:
        tools(job_id)
        return chat_messages(job_id)

    @app.get("/api/jobs/{job_id}/chat/page")
    def chat_page(
        job_id: JobId, limit: int = Query(40, ge=1, le=200), before: int | None = Query(None, ge=0)
    ) -> dict:
        """Chat messages in chronological order, one page at a time. `before` is a message
        index (cursor from `next_before`); omit it for the newest page."""
        tools(job_id)
        msgs = chat_messages(job_id)
        end = len(msgs) if before is None else min(before, len(msgs))
        start = max(0, end - limit)
        return {"messages": msgs[start:end], "total": len(msgs), "next_before": start or None}

    def observe(event: str, job_id: str, **data) -> None:
        if quality_observer is not None:
            with suppress(Exception):
                quality_observer(event, {"job_id": job_id, **data})

    if quality_observer is not None:

        @app.middleware("http")
        async def observe_chat(request: Request, call_next):
            if request.method == "POST":
                match = re.fullmatch(r"/api/jobs/([^/]+)/chat", request.scope["path"])
                if match:
                    observe("accepted", match[1])
            return await call_next(request)

    @app.post("/api/jobs/{job_id}/chat")
    @pools.llm
    def chat(job_id: JobId, body: Chat) -> dict:
        observe("handler", job_id)
        t = tools(job_id)
        meta = ws.read_meta(job_id)
        history = [{"role": m["role"], "content": m["content"]} for m in meta.get("chat", [])]
        if job_id in cancels:
            raise HTTPException(409, "the co-pilot is still answering the last message")
        if breaker.blocked():
            wait = max(1, breaker.retry_after())
            raise HTTPException(
                503,
                f"llm_unavailable: the model provider failed repeatedly; retry in {wait}s",
                headers={"Retry-After": str(wait)},
            )
        cancel = cancels[job_id] = threading.Event()
        version = (t.job.state.history.current.number) if t.job.state.history else None
        context = _context_line(job_id, version, body.context) if body.context else ""
        seen: set[str] = set()

        def mark_once(event: str) -> None:
            if event not in seen:
                seen.add(event)
                observe(event, job_id)

        def on_event(kind: str, data: dict) -> None:
            if quality_observer is not None:
                mark_once("first_event")
                if kind == "agent_delta" and data.get("text") and not agent._evidence.buffered:
                    mark_once("first_token")
                elif kind == "agent_text":
                    mark_once("useful")
            emit = runner.emit_ephemeral if kind == "agent_delta" else runner.emit
            emit(job_id, kind, **data)

        try:
            agent = Agent(
                t,
                model,
                completion,
                cancel=cancel,
                on_event=on_event,
                optimized=optimized_quality,
                strict_quality=strict_quality,
                shared_reads=shared_reads,
                focused_reads=focused_reads,
                evidence_first_facts=evidence_first_facts,
                fact_tokens=fact_tokens,
                fact_hedge=fact_hedge,
                builder_direct=builder_direct,
                builder_quality=builder_quality,
                builder_quality_loader=builder_quality_loader,
                builder_quality_loader_single=builder_quality_loader_single,
                builder_quality_loader_compact=builder_quality_loader_compact,
                multi_source=multi_source,
                compact_context=compact_context,
                explorer_builder=explorer_builder,
                explorer_quality=explorer_quality,
                explorer_ml=explorer_ml,
                builder_tokens=builder_tokens,
                ml_direct=ml_direct,
                load_direct=load_direct,
                quality_loader=quality_loader,
                fast_router=fast_router,
                breaker=breaker,
                plan_first=body.plan_first,
            )
            observe("agent_start", job_id)
            turn = agent.turn(history[-30:], body.message, context)
            if quality_observer is not None:
                if (
                    turn.proposal
                    and turn.proposal.get("status") == "pending"
                    and (turn.proposal.get("validation") or {}).get("ok")
                ):
                    observe("validated", job_id)
                observe(
                    "decision",
                    job_id,
                    decision_accepted=turn.decision_accepted,
                    decision_errors=list(turn.decision_errors),
                    **({"read_stats": turn.read_stats} if shared_reads else {}),
                )
        finally:
            cancels.pop(job_id, None)

        def record(m: dict) -> dict:
            reply: dict = {
                "role": "assistant",
                "content": turn.reply,
                "stopped": turn.stopped,
                "trace": turn.trace,
                "tokens": turn.tokens,
            }
            if turn.proposal:
                reply["proposal"] = turn.proposal
            if turn.validation:
                reply["validation"] = turn.validation
            if turn.run_request:
                reply["run_request"] = turn.run_request
            m.setdefault("chat", []).extend([{"role": "user", "content": body.message}, reply])
            if turn.run_request:
                m.setdefault("run_requests", []).append(turn.run_request)
            return m

        ws.update_meta(job_id, record)
        observe("persisted", job_id)
        runner.emit(job_id, "agent_turn", stopped=turn.stopped, tools=len(turn.trace))
        return {
            "reply": turn.reply,
            "stopped": turn.stopped,
            "trace": turn.trace,
            "run_request": turn.run_request,
            "tokens": turn.tokens,
            "proposal": turn.proposal,
            "validation": turn.validation,
        }

    @app.post("/api/jobs/{job_id}/chat/stop")
    def chat_stop(job_id: JobId) -> dict:
        tools(job_id)
        event = cancels.get(job_id)
        if event is None:
            return {"stopped": False}
        event.set()
        return {"stopped": True}

    def _find_proposal(meta: dict, pid: str) -> dict:
        for m in meta.get("chat", []):
            p = m.get("proposal")
            if p and p.get("id") == pid:
                return p
        raise HTTPException(404, f"no proposal {pid!r} in this conversation")

    @app.post("/api/jobs/{job_id}/proposals/{pid}/apply")
    @serialize_spec
    def apply_proposal(job_id: JobId, pid: str) -> dict:
        """The one way a co-pilot change reaches the saved spec: a person presses Apply."""
        t = tools(job_id)
        p = _find_proposal(ws.read_meta(job_id), pid)
        if p["status"] != "pending":
            raise HTTPException(409, f"this proposal was already {p['status']}")
        h = t.job.state.history
        now = h.current.number if h else None
        if now != p["base_version"]:
            _set_proposal(job_id, pid, status="stale")
            raise HTTPException(
                409,
                f"the spec changed since this proposal (v{now} now, proposed from "
                f"v{p['base_version']}); ask the co-pilot again",
            )
        ws.update_meta(job_id, lambda meta: {**meta, "applying_proposal": pid})
        try:
            result = ok(t.save_spec(p["after"], p["note"] or "proposed by the co-pilot"))
        finally:
            changed(job_id)
        if result.get("saved") is False:
            raise HTTPException(422, result.get("text", "not saved"))
        saved = t.job.state.history.current.number if t.job.state.history else None
        _set_proposal(job_id, pid, status="applied", applied_version=saved)
        runner.emit(job_id, "spec_saved", version=saved)
        return {**result, "version": saved}

    @app.post("/api/jobs/{job_id}/proposals/{pid}/reject")
    @serialize_spec
    def reject_proposal(job_id: JobId, pid: str) -> dict:
        tools(job_id)
        p = _find_proposal(ws.read_meta(job_id), pid)
        if p["status"] != "pending":
            raise HTTPException(409, f"this proposal was already {p['status']}")
        _set_proposal(job_id, pid, status="rejected")
        return {"status": "rejected"}

    def _set_proposal(job_id: str, pid: str, **fields: Any) -> None:
        def upd(m: dict) -> dict:
            if m.get("applying_proposal") == pid:
                m.pop("applying_proposal")
            for msg in m.get("chat", []):
                if (msg.get("proposal") or {}).get("id") == pid:
                    msg["proposal"].update(fields)
            return m

        ws.update_meta(job_id, upd)

    @app.get("/api/jobs/{job_id}/chat/conversations")
    def conversations(job_id: JobId, limit: int = Query(20, ge=1, le=100)) -> list[dict]:
        tools(job_id)
        archive = ws.read_meta(job_id).get("chat_archive", [])
        return [
            {"id": c["id"], "title": c["title"], "at": c["at"], "messages": len(c["messages"])}
            for c in reversed(archive[-limit:])
        ]

    def _archive_current(m: dict) -> str | None:
        chat_now = m.get("chat", [])
        if not chat_now:
            return None
        first = next((x["content"] for x in chat_now if x["role"] == "user"), "")
        cid = uuid.uuid4().hex[:8]
        archive = m.setdefault("chat_archive", [])
        archive.append(
            {
                "id": cid,
                "title": " ".join(str(first).split())[:70] or "(tanpa judul)",
                "at": _now_iso(),
                "messages": chat_now,
            }
        )
        del archive[:-20]
        m["chat"] = []
        return cid

    @app.post("/api/jobs/{job_id}/chat/new")
    @serialize_spec
    def new_conversation(job_id: JobId) -> dict:
        tools(job_id)
        if job_id in cancels:
            raise HTTPException(409, "the co-pilot is still answering; stop it first")
        made: list[str | None] = []

        def upd(m: dict) -> dict:
            made.append(_archive_current(m))
            return m

        ws.update_meta(job_id, upd)
        return {"archived": made[0]}

    @app.post("/api/jobs/{job_id}/chat/conversations/{cid}/open")
    @serialize_spec
    def open_conversation(job_id: JobId, cid: str) -> dict:
        tools(job_id)
        if job_id in cancels:
            raise HTTPException(409, "the co-pilot is still answering; stop it first")
        found: list[bool] = []

        def upd(m: dict) -> dict:
            archive = m.get("chat_archive", [])
            target = next((c for c in archive if c["id"] == cid), None)
            if target is None:
                return m
            archive.remove(target)
            _archive_current(m)
            m["chat"] = target["messages"]
            found.append(True)
            return m

        ws.update_meta(job_id, upd)
        if not found:
            raise HTTPException(404, f"no saved conversation {cid!r}")
        return {"opened": cid}

    @app.put("/api/jobs/{job_id}/watch")
    def set_watch(job_id: JobId, body: WatchCfg) -> dict:
        tools(job_id)
        if not Path(body.folder).is_dir():
            raise HTTPException(422, f"{body.folder!r} is not a folder")
        bad = [
            e for e in body.extensions if not e.startswith(".") or e.lower() not in TABLE_EXTENSIONS
        ]
        if bad:
            raise HTTPException(
                422, f"unknown extension(s) {', '.join(bad)}; use {', '.join(TABLE_EXTENSIONS)}"
            )

        def setw(m: dict) -> dict:
            old = m.get("watch") or {}
            same = old.get("folder") == body.folder and old.get("role") == body.role
            extensions = [e.lower() for e in body.extensions]
            # `stats` skips files already looked at: other types mean looking again.
            kept = {"stats": old["stats"]} if same and old.get("stats") else {}
            if extensions != (old.get("extensions") or []):
                kept = {}
            m["watch"] = {
                **kept,
                "folder": body.folder,
                "role": body.role,
                "extensions": extensions,
                "seen": old.get("seen", []) if same else [],
                "last_scan": old.get("last_scan") if same else None,
            }
            return m

        ws.update_meta(job_id, setw)
        return {"watching": body.folder}

    @app.delete("/api/jobs/{job_id}/watch")
    def stop_watch(job_id: JobId) -> dict:
        tools(job_id)
        ws.update_meta(job_id, lambda m: {**m, "watch": None})
        return {"watching": None}

    @app.get("/api/jobs/{job_id}/watch/folder")
    @pools.heavy
    def watched_folder(job_id: JobId) -> dict:
        tools(job_id)
        return folder_state(ws.read_meta(job_id).get("watch"))

    @app.post("/api/jobs/{job_id}/watch/scan")
    @pools.heavy
    def scan(job_id: JobId) -> dict:
        tools(job_id)
        try:
            return {"picked": scan_once(ws, job_id)}
        finally:
            changed(job_id)

    @app.get("/api/jobs/{job_id}/events")
    async def events(job_id: JobId, request: Request, after: int = -1):
        """SSE without a thread per stream: the stream awaits an asyncio.Event that the
        emitting thread sets via call_soon_threadsafe. `Last-Event-ID` resumes after a
        reconnect; a consumer that fell behind the retained window gets a `resync` event."""
        tools(job_id)
        last = request.headers.get("last-event-id", "")
        if after < 0 and last.strip().lstrip("-").isdigit():
            after = int(last)

        async def stream():
            seq = after
            loop = asyncio.get_running_loop()
            ev = asyncio.Event()
            runner.subscribe(job_id, loop, ev)
            eseq = runner.ephemeral_cursor(job_id)
            try:
                while True:
                    ev.clear()
                    live, eseq = runner.ephemeral_after(job_id, eseq)
                    for e in live:
                        yield {"event": e["kind"], "data": json.dumps(e)}
                    batch, gap = runner.snapshot_after(job_id, seq)
                    if gap:
                        yield {
                            "event": "resync",
                            "data": json.dumps({"kind": "resync", "after": seq}),
                        }
                    now = time.time()
                    for e in batch:
                        seq = e["seq"]
                        telemetry.observe_sse_lag(max(0.0, now - e["at"]))
                        yield {"event": e["kind"], "id": str(seq), "data": json.dumps(e)}
                    if not batch and not live:
                        try:
                            await asyncio.wait_for(ev.wait(), 15)
                        except TimeoutError:
                            pass
            finally:
                runner.unsubscribe(job_id, loop, ev)

        return EventSourceResponse(stream())

    dist = web_dir if web_dir is not None else web_dist()
    if dist:
        app.mount("/", SpaStatic(directory=dist, html=True), name="web")

    telemetry.install(app, ws.root)
    return app


def main() -> None:
    import uvicorn

    env_file = load_env()
    port = int(os.environ.get("PORT", "8000"))
    app = create_app(watch_interval=60.0)
    print(f"Moyung Flow: http://127.0.0.1:{port}  (data: {app.state.ws.root})")
    print(f"Model: {effective_model()}  (.env: {env_file or 'tidak ditemukan'})")
    for problem in config_problems():
        print(f"PERINGATAN: {problem}")
    if not web_dist():
        print("web/dist not found: build it with `cd web && npm ci && npm run build`")
    uvicorn.run(app, host="127.0.0.1", port=port, timeout_keep_alive=60)
