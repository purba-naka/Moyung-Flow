"""HTTP surface for the React app. A thin wrapper: every data decision is moyung's.

Single local user: the approver name comes from MOYUNG_FLOW_USER (default "local").
Runs start only from POST /runs (a person's click), never from the agent.
"""

from __future__ import annotations

import asyncio
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import Body, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from moyung.state import Job
from pydantic import BaseModel
from sse_starlette.sse import EventSourceResponse

from moyung_flow.agent import NEVER_FOR_MODELS, Agent
from moyung_flow.graph import flow_graph
from moyung_flow.runner import Runner
from moyung_flow.watch import Watcher, scan_once
from moyung_flow.workspace import Workspace, WorkspaceError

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


class NewJob(BaseModel):
    id: str
    title: str = ""


class SpecBody(BaseModel):
    spec_json: str
    note: str = ""


class Approve(BaseModel):
    checkpoint: str
    ref: str = ""


class Answer(BaseModel):
    question_id: str
    reply: str


class Chat(BaseModel):
    message: str


class WatchCfg(BaseModel):
    folder: str
    role: str


def _user() -> str:
    return os.environ.get("MOYUNG_FLOW_USER", "local")


def create_app(
    root: str | Path | None = None, completion: Any = None, watch_interval: float | None = None
) -> FastAPI:
    ws = Workspace(root or os.environ.get("MOYUNG_FLOW_HOME", Path.home() / ".moyung-flow"))
    runner = Runner(ws)
    watcher = Watcher(ws, watch_interval) if watch_interval else None
    model = os.environ.get("MOYUNG_FLOW_MODEL", "anthropic/claude-sonnet-4-5")

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        if watcher:
            watcher.start()
        yield
        if watcher:
            watcher.stop()

    app = FastAPI(title="Moyung Flow", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173"],
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.state.ws, app.state.runner = ws, runner

    def tools(job_id: str):
        try:
            return ws.tools(job_id)
        except WorkspaceError as e:
            raise HTTPException(404, str(e)) from None

    def ok(result: dict) -> dict:
        if "error" in result:
            raise HTTPException(409 if result.get("conflict") else 422, result["error"])
        return result

    def state(job_id: str) -> dict:
        tools(job_id)
        return Job.open(job_id, ws.store).state.model_dump(mode="json")

    @app.get("/api/health")
    def health() -> dict:
        return {"ok": True, "user": _user(), "model": model}

    @app.get("/api/jobs")
    def list_jobs() -> list[dict]:
        return ws.list()

    @app.post("/api/jobs", status_code=201)
    def create_job(body: NewJob) -> dict:
        try:
            return ws.create(body.id, body.title)
        except WorkspaceError as e:
            raise HTTPException(422, str(e)) from None

    @app.get("/api/jobs/{job_id}")
    def get_job(job_id: str) -> dict:
        st = state(job_id)
        meta = ws.read_meta(job_id)
        return {
            "id": job_id,
            "title": meta.get("title", job_id),
            "files": st["files"],
            "connections": st.get("connections", []),
            "spec_version": ((st.get("history") or {}).get("versions") or [{}])[-1].get("number"),
            "pending": st["hitl"]["pending"],
            "approvals": st["hitl"]["approvals"],
            "policy": st["hitl"]["policy"],
            "runs": st["runs"],
            "run_requests": meta.get("run_requests", []),
            "running": runner.busy(job_id),
            "watch": meta.get("watch"),
        }

    @app.post("/api/jobs/{job_id}/files", status_code=201)
    async def upload(job_id: str, role: str = "", file: UploadFile = File(...)) -> dict:  # noqa: B008
        t = tools(job_id)
        file_id = ws.save_upload(job_id, file.filename or "file", await file.read())
        return ok(t.add_file(file_id, file.filename or file_id, role))

    @app.get("/api/jobs/{job_id}/flow")
    def flow(job_id: str) -> dict:
        st = Job.open(job_id, ws.store).state if ws.exists(job_id) else None
        if st is None:
            raise HTTPException(404, f"no job {job_id!r}")
        spec = st.history.current.spec if st.history else None
        run = st.last_run.model_dump(mode="json") if st.last_run else None
        return flow_graph(spec, run)

    @app.get("/api/jobs/{job_id}/spec")
    def get_spec(job_id: str, version: int = 0) -> dict:
        t = tools(job_id)
        result = t.get_spec(version)
        if "error" in result and "no spec saved" in result["error"]:
            return {"version": 0, "text": ""}
        return ok(result)

    @app.put("/api/jobs/{job_id}/spec")
    def put_spec(job_id: str, body: SpecBody) -> dict:
        return ok(tools(job_id).save_spec(body.spec_json, body.note or "edited in the editor"))

    @app.post("/api/jobs/{job_id}/spec/validate")
    def validate(job_id: str, body: SpecBody | None = None) -> dict:
        return ok(tools(job_id).validate_spec(body.spec_json if body else ""))

    @app.post("/api/jobs/{job_id}/tools/{name}")
    def call_tool(job_id: str, name: str, args: dict = Body(default={})) -> dict:  # noqa: B008
        if name not in UI_TOOLS:
            raise HTTPException(403, f"tool {name!r} is not open to the UI")
        fn = getattr(tools(job_id), name)
        try:
            return fn(**args)
        except TypeError as e:
            raise HTTPException(422, str(e)) from None

    @app.get("/api/jobs/{job_id}/runs/last")
    def last_run(job_id: str) -> dict:
        st = Job.open(job_id, ws.store).state
        report = st.last_run.model_dump(mode="json") if st.last_run else None
        return {"report": report, "text": tools(job_id).last_run().get("text", "")}

    @app.post("/api/jobs/{job_id}/runs", status_code=202)
    def confirm_run(job_id: str) -> dict:
        """A person confirms a run. Pending run requests are closed by it."""
        tools(job_id)

        def close(_: dict) -> None:
            ws.update_meta(job_id, lambda m: {**m, "run_requests": []})

        if not runner.start(job_id, _user(), on_done=close):
            raise HTTPException(409, "a run is already going for this job")
        return {"started": True, "by": _user()}

    @app.delete("/api/jobs/{job_id}/run-requests")
    def decline_runs(job_id: str) -> dict:
        ws.update_meta(job_id, lambda m: {**m, "run_requests": []})
        return {"declined": True}

    @app.post("/api/jobs/{job_id}/approve")
    def approve(job_id: str, body: Approve) -> dict:
        result = ok(tools(job_id).approve(body.checkpoint, _user(), body.ref))
        runner.emit(job_id, "approved", checkpoint=body.checkpoint, by=_user())
        return result

    @app.post("/api/jobs/{job_id}/answer")
    def answer(job_id: str, body: Answer) -> dict:
        return ok(tools(job_id).answer(body.question_id, body.reply))

    @app.get("/api/jobs/{job_id}/chat")
    def chat_log(job_id: str) -> list[dict]:
        tools(job_id)
        return ws.read_meta(job_id).get("chat", [])

    @app.post("/api/jobs/{job_id}/chat")
    def chat(job_id: str, body: Chat) -> dict:
        t = tools(job_id)
        meta = ws.read_meta(job_id)
        history = [{"role": m["role"], "content": m["content"]} for m in meta.get("chat", [])]
        turn = Agent(t, model, completion).turn(history[-30:], body.message)

        def record(m: dict) -> dict:
            m.setdefault("chat", []).extend(
                [
                    {"role": "user", "content": body.message},
                    {
                        "role": "assistant",
                        "content": turn.reply,
                        "stopped": turn.stopped,
                        "trace": turn.trace,
                        "tokens": turn.tokens,
                    },
                ]
            )
            if turn.run_request:
                m.setdefault("run_requests", []).append(turn.run_request)
            return m

        ws.update_meta(job_id, record)
        runner.emit(job_id, "agent_turn", stopped=turn.stopped, tools=len(turn.trace))
        return {
            "reply": turn.reply,
            "stopped": turn.stopped,
            "trace": turn.trace,
            "run_request": turn.run_request,
            "tokens": turn.tokens,
        }

    @app.put("/api/jobs/{job_id}/watch")
    def set_watch(job_id: str, body: WatchCfg) -> dict:
        tools(job_id)
        if not Path(body.folder).is_dir():
            raise HTTPException(422, f"{body.folder!r} is not a folder")
        ws.update_meta(
            job_id, lambda m: {**m, "watch": {"folder": body.folder, "role": body.role, "seen": []}}
        )
        return {"watching": body.folder}

    @app.post("/api/jobs/{job_id}/watch/scan")
    def scan(job_id: str) -> dict:
        tools(job_id)
        return {"picked": scan_once(ws, job_id)}

    @app.get("/api/jobs/{job_id}/events")
    async def events(job_id: str, after: int = -1):
        tools(job_id)

        async def stream():
            seq = after
            while True:
                batch = await asyncio.to_thread(runner.events_after, job_id, seq)
                for e in batch:
                    seq = e["seq"]
                    yield {"event": e["kind"], "id": str(seq), "data": json.dumps(e)}

        return EventSourceResponse(stream())

    return app


def main() -> None:
    import uvicorn

    uvicorn.run(
        create_app(watch_interval=60.0), host="127.0.0.1", port=int(os.environ.get("PORT", "8000"))
    )
