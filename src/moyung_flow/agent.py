"""The co-pilot: one orchestrator agent over moyung's tools, which may hand a focused task to a
sub-agent. Rules the code enforces, not the prompt:

- `run_pipeline` is never given to a model. The orchestrator gets `request_run`, which only
  records a request; a person confirms it through the API.
- A sub-agent gets a fixed subset of tools, cannot spawn, cannot ask the person, cannot run.
- The co-pilot never saves a spec: `save_spec` and `edit_spec` only propose (proposals.py), and the
  person applies the proposal.
- Every turn stops at `ask_human`, at `request_run`, or after `max_steps` tool calls.
"""

from __future__ import annotations

import contextvars
import json
import logging
import os
import threading
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Any, Literal

from moyung.tools import JobTools

from moyung_flow import telemetry
from moyung_flow.breaker import Breaker
from moyung_flow.proposals import Staged
from moyung_flow.schema import tool_schema

log = logging.getLogger("moyung_flow.agent")

Completion = Callable[..., Any]

SUBAGENT_TOOLS: dict[str, tuple[str, ...]] = {
    "explorer": (
        "list_files",
        "workbook_map",
        "sheet_regions",
        "render_range",
        "profile_region",
        "find_text",
        "compare_sheets",
        "formula_lineage",
        "propose_datasets",
    ),
    "builder": (
        "node_catalog",
        "get_spec",
        "edit_spec",
        "validate_spec",
        "sample_data",
        "profile_region",
        "source_for_region",
        "lookup_knowledge",
    ),
    "quality": (
        "get_spec",
        "profile_region",
        "sample_data",
        "edit_spec",
        "validate_spec",
        "last_run",
        "verify_run",
    ),
    "ml_prep": (
        "get_spec",
        "ml_candidates",
        "edit_spec",
        "validate_spec",
        "apply_ml_preprocessing",
    ),
    "loader": ("get_spec", "last_run", "verify_run", "plan_load", "lookup_knowledge"),
}
# Read-only tools that never touch the staged spec; safe to run side by side (W4-5).
PARALLEL_SAFE = frozenset(
    {
        "spawn_subagent",
        "list_files",
        "workbook_map",
        "sheet_regions",
        "render_range",
        "profile_region",
        "find_text",
        "compare_sheets",
        "formula_lineage",
        "propose_datasets",
        "node_catalog",
        "lookup_knowledge",
    }
)


def parallel_tools() -> bool:
    return os.environ.get("MOYUNG_FLOW_PARALLEL_TOOLS", "1").lower() not in (
        "0",
        "false",
        "no",
        "off",
    )


def stream_enabled() -> bool:
    return os.environ.get("MOYUNG_FLOW_STREAM", "1").lower() not in ("0", "false", "no", "off")


DELTA_FLUSH_S = 0.08
DELTA_FLUSH_CHARS = 50

NEVER_FOR_MODELS = frozenset({"run_pipeline"})
STOP_TOOLS = frozenset({"ask_human", "request_run"})

ORCHESTRATOR_PROMPT = """You are the Moyung Flow co-pilot. You help one person build, check and
recycle ETL pipelines with the moyung tools. The saved spec is the pipeline; the person sees it
as a flow canvas. Work in small verified steps: look at the data, change the spec, validate it.
You never run the pipeline yourself: call request_run with a short reason, then stop; the
person confirms. When you need a decision you cannot make (meaning of a column, which tables,
a join), call ask_human and stop. For a broad or parallel task (map every sheet of a large
workbook, draft checks for many tables) call spawn_subagent with one role and a precise task.
Changes to the spec are proposals: edit_spec and save_spec do not save anything. The person
sees the difference and applies or rejects it, so validate your proposal with validate_spec,
then say in one or two lines what you propose and why.
When several lookups or sub-agents are independent, request them in one reply (parallel
tool calls); they run at the same time.
Answer in the person's language. Report numbers from tools, never guesses."""

SUB_PROMPT = """You are a {role} sub-agent of Moyung Flow. Do only this task, with only your
tools, then reply with a short structured summary (findings, ids, what you changed, open
questions). You cannot ask the person or run the pipeline: list open questions instead.
Task: {task}"""


@dataclass
class Turn:
    """What one agent turn produced, for the API and the trace."""

    reply: str = ""
    stopped: Literal["answer", "ask_human", "request_run", "max_steps", "error", "cancelled"] = (
        "answer"
    )
    trace: list[dict] = field(default_factory=list)
    run_request: dict | None = None
    tokens: int = 0
    proposal: dict | None = None
    validation: dict | None = None


TURN_DEADLINE_S = 600.0
CANCEL_POLL_S = 0.25


def llm_timeout() -> float:
    """Per-call LLM timeout from MOYUNG_FLOW_LLM_TIMEOUT (seconds, default 120)."""
    try:
        return float(os.environ.get("MOYUNG_FLOW_LLM_TIMEOUT") or 120)
    except ValueError:
        return 120.0


class Agent:
    def __init__(
        self,
        tools: JobTools,
        model: str,
        completion: Completion | None = None,
        max_steps: int = 24,
        max_parallel: int = 4,
        token_budget: int = 400_000,
        cancel: threading.Event | None = None,
        on_event: Callable[[str, dict], None] | None = None,
        breaker: Breaker | None = None,
    ) -> None:
        self.on_event = on_event
        self.breaker = breaker
        self.tools = tools
        self.model = model
        self._completion = completion
        self.max_steps = max_steps
        self.max_parallel = max_parallel
        self.token_budget = token_budget
        self.cancel = cancel
        self._spawned = 0
        self._spawn_lock = threading.Lock()
        self._tool_lock = threading.RLock()
        self._staged: Staged | None = None
        self._deadline = time.monotonic() + TURN_DEADLINE_S

    def completion(self, **kwargs: Any) -> Any:
        if self._completion is None:
            import litellm

            self._completion = litellm.completion
        return self._completion(**kwargs)

    def _emit(self, kind: str, **data: Any) -> None:
        if self.on_event is not None:
            try:
                self.on_event(kind, data)
            except Exception:  # noqa: BLE001 - progress events must never break a turn
                log.warning("agent.emit_failed", extra={"kind": kind})

    def _moyung_tools(self, names: tuple[str, ...] | None = None) -> dict[str, Callable]:
        found = {f.__name__: f for f in self.tools.agent_tools()}
        picked = names if names is not None else tuple(found)
        chosen = {n: found[n] for n in picked if n in found and n not in NEVER_FOR_MODELS}
        if self._staged is None:
            return chosen
        return {n: self._staged.wrap(n, fn) for n, fn in chosen.items()}

    def _orchestrator_tools(self, run_requests: list[dict]) -> dict[str, Callable]:
        tools = self._moyung_tools()

        def request_run(reason: str) -> dict:
            """Ask the person to run the saved spec. Give a one-line reason (what changed,
            what the run should show). Then stop: the person confirms or declines."""
            version = self.tools.get_spec().get("version")
            req = {"reason": reason, "at": _now(), "spec_version": version}
            run_requests.append(req)
            return {"text": "run requested; waiting for the person to confirm"}

        def spawn_subagent(
            role: Literal["explorer", "builder", "quality", "ml_prep", "loader"], task: str
        ) -> dict:
            """Hand one focused task to a sub-agent with a smaller tool set and its own context.
            explorer = map files and sheets; builder = write steps for one dataset;
            quality = draft checks; ml_prep = ML roles and split; loader = load plan.
            Returns its summary. Use for broad or parallel work, not for one tool call."""
            if role not in SUBAGENT_TOOLS:
                return {"error": f"unknown role {role!r}; use one of {', '.join(SUBAGENT_TOOLS)}"}
            with self._spawn_lock:
                if self._spawned >= self.max_parallel:
                    return {"error": f"at most {self.max_parallel} sub-agents per turn"}
                self._spawned += 1
            sub = self._loop(
                SUB_PROMPT.format(role=role, task=task),
                [{"role": "user", "content": task}],
                self._moyung_tools(SUBAGENT_TOOLS[role]),
                tag=f"sub:{role}",
            )
            self._sub_traces.append(sub)
            return {"text": sub.reply or "(no summary)", "stopped": sub.stopped}

        tools["request_run"] = request_run
        tools["spawn_subagent"] = spawn_subagent
        return tools

    def _stream(self, kwargs: dict, tag: str, step: int) -> Any:
        """Streamed completion folded into the same response shape as a non-streamed one.
        Text goes out as coalesced ephemeral `agent_delta` events (`offset` = chars so far);
        tool_call deltas are accumulated by index. Any failure falls back to one plain call,
        after a `reset` marker if text was already shown. A provider that ignores `stream`
        and returns a full response is used as is."""
        sent = 0
        pending: list[str] = []
        last = time.monotonic()

        def flush(force: bool = False) -> None:
            nonlocal sent, last
            text = "".join(pending)
            if not text or not (
                force or len(text) >= DELTA_FLUSH_CHARS or time.monotonic() - last >= DELTA_FLUSH_S
            ):
                return
            pending.clear()
            self._emit("agent_delta", agent=tag, step=step, text=text, offset=sent)
            sent += len(text)
            last = time.monotonic()

        content: list[str] = []
        calls: dict[int, dict[str, str]] = {}
        usage: Any = None
        try:
            resp = self.completion(**kwargs, stream=True, stream_options={"include_usage": True})
            if hasattr(resp, "choices"):
                return resp
            for chunk in resp:
                if self._cancelled():
                    raise _Cancelled
                if getattr(chunk, "usage", None):
                    usage = chunk.usage
                for ch in getattr(chunk, "choices", None) or []:
                    d = getattr(ch, "delta", None)
                    if d is None:
                        continue
                    if getattr(d, "content", None):
                        content.append(d.content)
                        pending.append(d.content)
                    for tc in getattr(d, "tool_calls", None) or []:
                        slot = calls.setdefault(
                            int(getattr(tc, "index", None) or 0),
                            {"id": "", "name": "", "arguments": ""},
                        )
                        fn = getattr(tc, "function", None)
                        slot["id"] = getattr(tc, "id", None) or slot["id"]
                        slot["name"] += getattr(fn, "name", None) or ""
                        slot["arguments"] += getattr(fn, "arguments", None) or ""
                flush()
            flush(True)
        except _Cancelled:
            raise
        except Exception:  # noqa: BLE001 - fall back to a plain call
            log.warning("llm.stream_failed", extra={"model": self.model})
            if sent or pending or content:
                self._emit("agent_delta", agent=tag, step=step, reset=True, offset=0)
            return self.completion(**kwargs)
        tool_calls = [
            SimpleNamespace(
                id=c["id"], function=SimpleNamespace(name=c["name"], arguments=c["arguments"])
            )
            for _, c in sorted(calls.items())
        ]
        msg = SimpleNamespace(content="".join(content), tool_calls=tool_calls)
        return SimpleNamespace(choices=[SimpleNamespace(message=msg)], usage=usage)

    def _call(self, _stream: tuple[str, int] | None = None, **kwargs: Any) -> Any:
        """Run one completion on a helper thread so Stop and the turn deadline are seen within
        CANCEL_POLL_S. An abandoned call finishes into the void; its timeout bounds it."""
        box: dict[str, Any] = {}
        done = threading.Event()

        def work() -> None:
            try:
                if _stream is not None:
                    box["resp"] = self._stream(kwargs, *_stream)
                else:
                    box["resp"] = self.completion(**kwargs)
            except BaseException as e:  # noqa: BLE001
                box["err"] = e
            finally:
                done.set()

        threading.Thread(target=work, daemon=True).start()
        while not done.wait(CANCEL_POLL_S):
            if self.cancel is not None and self.cancel.is_set():
                raise _Cancelled
            if time.monotonic() > self._deadline:
                raise TimeoutError(f"turn deadline of {TURN_DEADLINE_S:.0f}s exceeded")
        if "err" in box:
            raise box["err"]
        return box["resp"]

    def turn(self, history: list[dict], user_message: str, context: str = "") -> Turn:
        """One reply to the person. `history` holds earlier user/assistant messages only.
        `context` (what the person has selected in the UI) is shown to the model with the
        message; the chat log keeps the message as typed."""
        self._spawned = 0
        self._deadline = time.monotonic() + TURN_DEADLINE_S
        self._sub_traces: list[Turn] = []
        self._staged = Staged(self.tools)
        run_requests: list[dict] = []
        sent = f"{user_message}\n\n[UI context: {context}]" if context else user_message
        messages = [*history, {"role": "user", "content": sent}]
        result = self._loop(
            ORCHESTRATOR_PROMPT,
            messages,
            self._orchestrator_tools(run_requests),
            tag="orchestrator",
        )
        for sub in self._sub_traces:
            result.trace.extend(sub.trace)
            result.tokens += sub.tokens
        if run_requests:
            result.run_request = run_requests[-1]
        result.proposal = self._staged.proposal()
        result.validation = self._staged.validation
        return result

    def _cancelled(self) -> bool:
        return self.cancel is not None and self.cancel.is_set()

    def _run_calls(
        self, tools: dict[str, Callable], calls: list[ToolCall], tag: str, step: int
    ) -> list[dict] | None:
        """Results in tool_call order, or None when cancelled. With parallel tools on, read-only
        tools and spawn_subagent run on a pool while the others run here, in order, under
        `_tool_lock` (sub-agents may call them at the same time)."""
        par = parallel_tools()
        safe = [par and c.name in PARALLEL_SAFE for c in calls]
        results: list[dict | None] = [None] * len(calls)
        futures: dict[int, Any] = {}
        pool = ThreadPoolExecutor(max_workers=len(calls)) if sum(safe) > 1 else None
        try:
            for i, call in enumerate(calls):
                if self._cancelled():
                    return None
                self._emit("agent_step", agent=tag, step=step + 1, tool=call.name)
                if pool is not None and safe[i]:
                    ctx = contextvars.copy_context()
                    futures[i] = pool.submit(ctx.run, _invoke, tools, call.name, call.arguments)
                elif par and not safe[i]:
                    with self._tool_lock:
                        results[i] = _invoke(tools, call.name, call.arguments)
                else:
                    results[i] = _invoke(tools, call.name, call.arguments)
            for i, fut in futures.items():
                results[i] = fut.result()
        finally:
            if pool is not None:
                pool.shutdown(wait=True)
        if self._cancelled() and futures:
            return None
        return results  # type: ignore[return-value]

    def _loop(
        self, system: str, messages: list[dict], tools: dict[str, Callable], tag: str
    ) -> Turn:
        out = Turn()
        convo = [{"role": "system", "content": system}, *messages]
        schemas = [tool_schema(fn, name) for name, fn in tools.items()]
        for step in range(self.max_steps):
            if self.cancel is not None and self.cancel.is_set():
                out.stopped, out.reply = "cancelled", "dihentikan oleh pengguna"
                return out
            if out.tokens > self.token_budget:
                out.stopped, out.reply = "max_steps", "token budget for this turn is used up"
                return out
            if self.breaker is not None and not self.breaker.allow():
                out.stopped = "error"
                out.reply = (
                    "LLM sementara dinonaktifkan (circuit breaker terbuka setelah kegagalan "
                    f"berturut-turut); coba lagi dalam {self.breaker.retry_after()} detik."
                )
                return out
            self._emit("agent_step", agent=tag, step=step + 1, max_steps=self.max_steps)
            t0 = time.perf_counter()
            try:
                messages_out, tools_out = with_cache_control(self.model, convo, schemas)
                resp = self._call(
                    _stream=(tag, step + 1) if tag == "orchestrator" and stream_enabled() else None,
                    model=self.model,
                    messages=messages_out,
                    tools=tools_out,
                    timeout=llm_timeout(),
                    num_retries=2,
                )
            except _Cancelled:
                if self.breaker is not None:
                    self.breaker.release()
                out.stopped, out.reply = "cancelled", "dihentikan oleh pengguna"
                return out
            except Exception as e:
                if self.breaker is not None:
                    self.breaker.failure()
                log.exception("llm.failed", extra={"model": self.model})
                telemetry.observe_llm(str(self.model), time.perf_counter() - t0, "error")
                out.stopped, out.reply = "error", _llm_failure(e)
                return out
            if self.breaker is not None:
                self.breaker.success()
            telemetry.observe_llm(str(self.model), time.perf_counter() - t0, "ok", *_usage(resp))
            out.tokens += _tokens(resp)
            msg = resp.choices[0].message
            if msg.content:
                self._emit("agent_text", agent=tag, step=step + 1, text=str(msg.content)[:2000])
            calls = [_normal_call(c) for c in getattr(msg, "tool_calls", None) or []]
            if not calls:
                out.reply = msg.content or ""
                return out
            convo.append(
                {
                    "role": "assistant",
                    "content": msg.content or "",
                    "tool_calls": [_call_dict(c) for c in calls],
                }
            )
            stop = None
            results = self._run_calls(tools, calls, tag, step)
            if results is None:
                out.stopped, out.reply = "cancelled", "dihentikan oleh pengguna"
                return out
            for call, result in zip(calls, results, strict=True):
                out.trace.append(
                    {
                        "agent": tag,
                        "tool": call.name,
                        "args": call.arguments[:2000],
                        "result": _short(result),
                        "at": _now(),
                    }
                )
                convo.append(
                    {
                        "role": "tool",
                        "tool_call_id": call.id,
                        "content": json.dumps(result, ensure_ascii=False)[:24_000],
                    }
                )
                if call.name in STOP_TOOLS and "error" not in result:
                    stop = call.name
            if stop:
                out.stopped = stop  # type: ignore[assignment]
                out.reply = msg.content or ""
                return out
        out.stopped = "max_steps"
        return out


@dataclass(frozen=True)
class ToolCall:
    """A tool call as the rest of the loop sees it: always a string id, name and JSON text."""

    id: str
    name: str
    arguments: str


class _Cancelled(Exception):
    pass


def _normal_call(c: Any) -> ToolCall:
    """The one place model output is trusted to have a shape. Providers differ: arguments may
    be None (a tool without parameters), a dict instead of JSON text, or missing."""
    fn = getattr(c, "function", None)
    raw = getattr(fn, "arguments", None)
    if raw is None or raw == "":
        args = "{}"
    elif isinstance(raw, str):
        args = raw
    else:
        try:
            args = json.dumps(raw, ensure_ascii=False)
        except (TypeError, ValueError):
            args = str(raw)
    return ToolCall(
        id=str(getattr(c, "id", "") or ""), name=str(getattr(fn, "name", "") or ""), arguments=args
    )


def _invoke(tools: dict[str, Callable], name: str, arguments: str) -> dict:
    fn = tools.get(name)
    if fn is None:
        return {"error": f"unknown tool {name!r}"}
    try:
        args = json.loads(arguments)
    except json.JSONDecodeError as e:
        return {"error": f"arguments are not JSON: {e}"}
    if not isinstance(args, dict):
        return {"error": "arguments must be a JSON object"}
    try:
        return fn(**args)
    except TypeError as e:
        return {"error": f"{name}: {e}"}


def _call_dict(c: ToolCall) -> dict:
    return {"id": c.id, "type": "function", "function": {"name": c.name, "arguments": c.arguments}}


_CONFIG_ERRORS = frozenset({"AuthenticationError", "NotFoundError", "PermissionDeniedError"})


def _scrub(text: str) -> str:
    """Remove any API key value that an error message happens to echo back."""
    for name, value in os.environ.items():
        if name.endswith(("_API_KEY", "_AUTH_TOKEN")) and len(value) > 8:
            text = text.replace(value, "<key>")
    return text


def _llm_failure(e: Exception) -> str:
    kind = type(e).__name__
    msg = _scrub(f"LLM call failed: {kind}: {e}")
    if kind in _CONFIG_ERRORS:
        msg += "\nPeriksa MOYUNG_FLOW_MODEL dan kunci API di halaman Pengaturan."
    return msg


def _tokens(resp: Any) -> int:
    usage = getattr(resp, "usage", None)
    return int(getattr(usage, "total_tokens", 0) or 0)


def _usage(resp: Any) -> tuple[int, int]:
    usage = getattr(resp, "usage", None)
    try:
        return (
            int(getattr(usage, "prompt_tokens", 0) or 0),
            int(getattr(usage, "completion_tokens", 0) or 0),
        )
    except (TypeError, ValueError):
        return 0, 0


def _short(result: dict) -> str:
    text = result.get("error") or result.get("text") or json.dumps(result)[:400]
    return str(text)[:400]


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


CACHE_MESSAGES = 2  # rolling breakpoints; with system + last tool this makes 4, the API maximum


def _blocks(content: Any) -> list[dict] | None:
    if isinstance(content, str):
        return [{"type": "text", "text": content}] if content else None
    if isinstance(content, list) and content:
        return [dict(b) for b in content]
    return None


def with_cache_control(model: str, convo: list[dict], schemas: list[dict]) -> tuple[list, list]:
    """Anthropic prompt caching: breakpoints on the system prompt, the last tool, and the last
    `CACHE_MESSAGES` user/tool messages (at most 4 in all). Other models get the inputs back
    untouched. The inputs are never mutated; tool order is the order of `schemas`."""
    if not str(model).startswith("anthropic/"):
        return convo, schemas
    mark = {"type": "ephemeral"}
    out = list(convo)
    if out and out[0].get("role") == "system" and (b := _blocks(out[0].get("content"))):
        b[-1]["cache_control"] = mark
        out[0] = {**out[0], "content": b}
    left = CACHE_MESSAGES
    for i in range(len(out) - 1, 0, -1):
        if left == 0:
            break
        if out[i].get("role") in ("user", "tool") and (b := _blocks(out[i].get("content"))):
            b[-1]["cache_control"] = mark
            out[i] = {**out[i], "content": b}
            left -= 1
    tools = list(schemas)
    if tools:
        tools[-1] = {**tools[-1], "cache_control": mark}
    return out, tools
