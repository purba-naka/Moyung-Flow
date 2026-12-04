"""Local, stdlib-only telemetry for moyung-flow.

Ships in the app. No network egress, no new dependencies.

* JSON logs -> stderr + $MOYUNG_FLOW_HOME/logs/server.jsonl (rotating 5 x 5 MB)
* pure-ASGI timing middleware: request_id, Server-Timing (app + sub-phases), slow-request WARN
  (SSE-safe: never buffers the body, only records time-to-headers + stream lifetime)
* in-process registry (counters / gauges / fixed-bucket histograms) using the 02 metric names
* ring buffer of recent requests (exact p50/p95) + per-minute SLI buckets (error budget, burn rate)
* GET /api/metrics (JSON, or Prometheus text with ?format=prom) when MOYUNG_FLOW_METRICS=1

Wire-up (api.py, end of create_app, before `return app`):   telemetry.install(app, ws.root)
Hooks for other modules:  telemetry.timer("gates"), observe_run(...), observe_llm(...),
                          sse_open()/sse_close(), observe_sse_lag(...)
"""

from __future__ import annotations

import bisect
import contextvars
import json
import logging
import logging.handlers
import os
import sys
import threading
import time
import uuid
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

log = logging.getLogger("moyung_flow")
_START = time.time()

# --------------------------------------------------------------------------- config
SLOW_MS = float(os.environ.get("MOYUNG_FLOW_SLOW_MS", "500"))


SLO_FILE_MAX_BYTES = 2_000_000
SLO_FLUSH_S = 60.0


def metrics_enabled() -> bool:
    return os.environ.get("MOYUNG_FLOW_METRICS", "0").lower() in ("1", "true", "yes", "on")


def load_budgets() -> dict[str, Any]:
    """perf_budgets.json shipped in the package (13 §1): the single source of SLO thresholds."""
    from importlib.resources import files

    return json.loads((files("moyung_flow") / "perf_budgets.json").read_text(encoding="utf-8"))


HTTP_BUCKETS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.3, 0.5, 1, 2.5, 5, 10, 30, 60)
RUN_BUCKETS = (0.1, 0.25, 0.5, 1, 2, 4, 8, 15, 30, 60, 120)
LLM_BUCKETS = (0.25, 0.5, 1, 2, 4, 8, 15, 30, 60, 120)
SSE_BUCKETS = (0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15, 30)

# SLOs per critical journey (see 12-monitoring.md section 3). threshold in seconds.
_SLO_DESC = {
    "projects_list": "GET /api/jobs",
    "open_flow": "Flow-page GETs",
    "run_pipeline": "run ok",
    "chat_turn": "chat turn non-5xx",
    "sse_delivery": "SSE event lag",
    "availability": "API non-5xx",
}
SLOS: dict[str, dict[str, Any]] = {
    name: {
        "target": s["objective"],
        "threshold": s["thresholdMs"] / 1000 if "thresholdMs" in s else None,
        "desc": _SLO_DESC.get(name, name)
        + (f" < {s['thresholdMs']} ms" if "thresholdMs" in s else ""),
    }
    for name, s in load_budgets()["slo"].items()
}
OPEN_FLOW_ROUTES = {
    "/api/jobs/{job_id}",
    "/api/jobs/{job_id}/gates",
    "/api/jobs/{job_id}/flow",
    "/api/jobs/{job_id}/runs/last",
    "/api/jobs/{job_id}/nodes",
    "/api/jobs/{job_id}/chat",
    "/api/nodes",
}
SSE_SUFFIX = "/events"

request_id: contextvars.ContextVar[str] = contextvars.ContextVar("request_id", default="-")
job_id_var: contextvars.ContextVar[str] = contextvars.ContextVar("job_id", default="-")
_phases: contextvars.ContextVar[dict | None] = contextvars.ContextVar("phases", default=None)


# --------------------------------------------------------------------------- logging
class JsonFormatter(logging.Formatter):
    FIELDS = (
        "route",
        "method",
        "status",
        "duration_ms",
        "job_id",
        "phases",
        "kind",
        "model",
        "outcome",
        "tokens",
        "seconds",
    )

    def format(self, r: logging.LogRecord) -> str:
        d: dict[str, Any] = {
            "ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(r.created))
            + f".{int(r.msecs):03d}Z",
            "level": r.levelname,
            "logger": r.name,
            "msg": r.getMessage(),
            "request_id": request_id.get(),
        }
        for k in self.FIELDS:
            if hasattr(r, k):
                d[k] = getattr(r, k)
        if r.exc_info:
            d["exc"] = self.formatException(r.exc_info)
        return json.dumps(d, default=str, ensure_ascii=False)


def setup_logging(home: Path | str) -> Path:
    """Idempotent per home. Returns the log dir.

    A second app with another home (tests, embedding) moves the file handler there; the stderr
    handler is added once. Records still propagate so host loggers (and pytest caplog) see them.
    """
    logdir = Path(home) / "logs"
    logdir.mkdir(parents=True, exist_ok=True)
    root = logging.getLogger("moyung_flow")
    root.setLevel(os.environ.get("MOYUNG_FLOW_LOG_LEVEL", "INFO").upper())
    target = str((logdir / "server.jsonl").resolve())
    for h in list(root.handlers):
        if getattr(h, "_mf_file", None) not in (None, target):
            root.removeHandler(h)
            h.close()
    if not any(getattr(h, "_mf_file", None) == target for h in root.handlers):
        fh = logging.handlers.RotatingFileHandler(
            target, maxBytes=5_000_000, backupCount=5, encoding="utf-8", delay=True
        )
        fh._mf_file = target  # type: ignore[attr-defined]
        fh.setFormatter(JsonFormatter())
        root.addHandler(fh)
    if not any(getattr(h, "_mf_stderr", False) for h in root.handlers):
        sh = logging.StreamHandler(sys.stderr)
        sh._mf_stderr = True  # type: ignore[attr-defined]
        sh.setFormatter(JsonFormatter())
        root.addHandler(sh)
    return logdir


# --------------------------------------------------------------------------- registry
def _key(labels: dict[str, Any]) -> tuple:
    return tuple(sorted((k, str(v)) for k, v in labels.items()))


class Registry:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.counters: dict[str, dict[tuple, float]] = {}
        self.gauges: dict[str, dict[tuple, float]] = {}
        self.hists: dict[
            str, tuple[tuple, dict[tuple, list]]
        ] = {}  # name -> (buckets, {k: [counts.., sum, n]})
        self.help: dict[str, str] = {}
        self.recent: deque = deque(maxlen=5000)  # (ts, method, route, status, dur_s)
        self.slow: deque = deque(maxlen=100)
        self.errors: deque = deque(maxlen=100)
        self.runs: deque = deque(maxlen=200)
        self.llm: deque = deque(maxlen=500)
        self.minutes: dict[str, deque] = {
            s: deque(maxlen=7 * 1440) for s in SLOS
        }  # [minute, good, total]
        self._synced: dict[tuple[str, int], tuple[int, int]] = {}

    def inc(self, name: str, v: float = 1, **labels: Any) -> None:
        with self.lock:
            m = self.counters.setdefault(name, {})
            k = _key(labels)
            m[k] = m.get(k, 0) + v

    def set(self, name: str, v: float, **labels: Any) -> None:
        with self.lock:
            self.gauges.setdefault(name, {})[_key(labels)] = v

    def add(self, name: str, v: float, **labels: Any) -> None:
        with self.lock:
            m = self.gauges.setdefault(name, {})
            k = _key(labels)
            m[k] = m.get(k, 0) + v

    def observe(self, name: str, v: float, buckets: tuple = HTTP_BUCKETS, **labels: Any) -> None:
        with self.lock:
            b, m = self.hists.setdefault(name, (buckets, {}))
            row = m.setdefault(_key(labels), [0] * (len(b) + 2))
            i = bisect.bisect_left(b, v)
            if i < len(b):
                row[i] += 1
            row[-2] += v
            row[-1] += 1

    def sli(self, slo: str, good: bool, ts: float | None = None) -> None:
        minute = int((ts or time.time()) // 60)
        with self.lock:
            dq = self.minutes[slo]
            if dq and dq[-1][0] == minute:
                dq[-1][1] += int(good)
                dq[-1][2] += 1
            else:
                dq.append([minute, int(good), 1])

    # ---- persistence (12 §6.1) -------------------------------------------
    def load_slo(self, path: Path, now: float | None = None) -> int:
        """Reload minute buckets of the last 7 days. Later lines win; minutes already in
        memory are kept. Returns the number of buckets loaded."""
        lo = int((now or time.time()) // 60) - 7 * 1440
        found: dict[tuple[str, int], tuple[int, int]] = {}
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except OSError:
            return 0
        for line in lines:
            try:
                d = json.loads(line)
                slo, m, g, t = d["slo"], int(d["m"]), int(d["g"]), int(d["t"])
            except (ValueError, KeyError, TypeError):
                continue  # a torn or foreign line must not stop the reload
            if slo in self.minutes and m >= lo:
                found[(slo, m)] = (g, t)
        loaded = 0
        with self.lock:
            for slo in self.minutes:
                have = {b[0] for b in self.minutes[slo]}
                merged = [
                    [m, g, t] for (s_, m), (g, t) in found.items() if s_ == slo and m not in have
                ]
                loaded += len(merged)
                self.minutes[slo] = deque(
                    sorted([*merged, *map(list, self.minutes[slo])]), maxlen=7 * 1440
                )
            for (slo, m), (g, t) in found.items():
                self._synced[(slo, m)] = (g, t)
        return loaded

    def flush_slo(self, path: Path, max_bytes: int = SLO_FILE_MAX_BYTES) -> int:
        """Append buckets that changed since the last flush; compact when the file grows past
        `max_bytes`. Returns the number of lines written."""
        with self.lock:
            rows = [
                (slo, b[0], b[1], b[2])
                for slo, dq in self.minutes.items()
                for b in dq
                if self._synced.get((slo, b[0])) != (b[1], b[2])
            ]
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            if rows:
                with path.open("a", encoding="utf-8") as f:
                    for slo, m, g, t in rows:
                        f.write(json.dumps({"slo": slo, "m": m, "g": g, "t": t}) + "\n")
            if path.exists() and path.stat().st_size > max_bytes:
                self._compact_slo(path, max_bytes)
        except OSError:
            log.warning("slo.persist_failed")
            return 0
        with self.lock:
            for slo, m, g, t in rows:
                self._synced[(slo, m)] = (g, t)
        return len(rows)

    def _compact_slo(self, path: Path, max_bytes: int) -> None:
        """Rewrite with one line per live bucket, newest first, up to half of `max_bytes`
        (older minutes are dropped from the file; memory keeps its own 7-day window)."""
        with self.lock:
            rows = sorted(
                ((b[0], slo, b[1], b[2]) for slo, dq in self.minutes.items() for b in dq),
                reverse=True,
            )
            lines, size = [], 0
            for m, slo, g, t in rows:
                line = json.dumps({"slo": slo, "m": m, "g": g, "t": t})
                if size + len(line) + 1 > max_bytes // 2:
                    break
                lines.append(line)
                size += len(line) + 1
            lines.reverse()
            self._synced = {
                (slo, b[0]): (b[1], b[2]) for slo, dq in self.minutes.items() for b in dq
            }
        tmp = path.with_suffix(".tmp")
        tmp.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        tmp.replace(path)

    # ---- error budget ----------------------------------------------------
    def budget(self, slo: str, window_s: float, now: float | None = None) -> dict[str, Any]:
        now = now or time.time()
        lo = int((now - window_s) // 60)
        with self.lock:
            good = total = 0
            for m, g, t in self.minutes[slo]:
                if m >= lo:
                    good += g
                    total += t
        target = SLOS[slo]["target"]
        bad_ratio = (total - good) / total if total else 0.0
        allowed = 1 - target
        return {
            "good": good,
            "total": total,
            "sli": round(good / total, 5) if total else None,
            "burn_rate": round(bad_ratio / allowed, 2) if allowed else None,
            "budget_remaining": round(1 - bad_ratio / allowed, 4) if total else 1.0,
        }

    def slo_report(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for name, cfg in SLOS.items():
            w = {
                "1h": self.budget(name, 3600),
                "6h": self.budget(name, 6 * 3600),
                "7d": self.budget(name, 7 * 86400),
            }
            # multiwindow burn alert (Google SRE workbook), scaled to a 7-day local window
            b1, b6 = w["1h"]["burn_rate"] or 0, w["6h"]["burn_rate"] or 0
            enough = w["1h"]["total"] >= 20
            level = (
                "critical"
                if enough and b1 > 14.4 and (w["6h"]["burn_rate"] or 0) > 6
                else "warning"
                if enough and b1 > 6 and b6 > 3
                else "exhausted"
                if w["7d"]["total"] >= 50 and w["7d"]["budget_remaining"] < 0
                else "ok"
            )
            out[name] = {**cfg, "windows": w, "alert": level}
        return out


REG = Registry()


# --------------------------------------------------------------------------- hooks
@contextmanager
def timer(phase: str, desc: str | None = None) -> Iterator[None]:
    """Sub-phase timing that ends up in Server-Timing (`gates;dur=12.3`)."""
    t0 = time.perf_counter()
    try:
        yield
    finally:
        dt = (time.perf_counter() - t0) * 1000
        ph = _phases.get()
        if ph is not None:
            cur = ph.setdefault(phase, [0.0, 0, desc])
            cur[0] += dt
            cur[1] += 1


def observe_run(
    job_id: str,
    seconds: float,
    ok: bool,
    trigger: str = "ui",
    nodes: list[dict] | None = None,
    error: str | None = None,
) -> None:
    status = "ok" if ok else "error"
    REG.observe(
        "mf_run_duration_seconds",
        seconds,
        RUN_BUCKETS,
        job_id=job_id,
        status=status,
        trigger=trigger,
    )
    REG.inc("mf_runs_total", job_id=job_id, status=status, trigger=trigger)
    for n in nodes or []:
        REG.observe(
            "mf_run_node_duration_seconds",
            float(n.get("seconds", 0)),
            RUN_BUCKETS,
            node_kind=n.get("kind", "?"),
        )
    REG.runs.append(
        {
            "ts": time.time(),
            "job_id": job_id,
            "seconds": round(seconds, 3),
            "status": status,
            "trigger": trigger,
            "error": error,
        }
    )
    REG.sli("run_pipeline", ok and seconds < SLOS["run_pipeline"]["threshold"])
    lvl = logging.INFO if ok else logging.ERROR
    log.log(
        lvl,
        "run.finished",
        extra={"job_id": job_id, "seconds": round(seconds, 3), "outcome": status},
    )


def observe_llm(
    model: str,
    seconds: float,
    outcome: str = "ok",
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    cost_usd: float | None = None,
) -> None:
    REG.observe(
        "mf_llm_request_duration_seconds", seconds, LLM_BUCKETS, model=model, outcome=outcome
    )
    REG.inc("mf_llm_requests_total", model=model, outcome=outcome)
    if prompt_tokens:
        REG.inc("mf_llm_tokens_total", prompt_tokens, model=model, kind="prompt")
    if completion_tokens:
        REG.inc("mf_llm_tokens_total", completion_tokens, model=model, kind="completion")
    if cost_usd:
        REG.inc("mf_llm_cost_usd_total", cost_usd, model=model)
    REG.llm.append(
        {
            "ts": time.time(),
            "model": model,
            "seconds": round(seconds, 3),
            "outcome": outcome,
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
        }
    )


def sse_open() -> None:
    REG.add("mf_sse_streams_open", 1)


def sse_close() -> None:
    REG.add("mf_sse_streams_open", -1)


def observe_sse_lag(seconds: float) -> None:
    """Call with (send time - event 'at') for every SSE event written."""
    REG.observe("mf_sse_event_lag_seconds", seconds, SSE_BUCKETS)
    REG.sli("sse_delivery", seconds < SLOS["sse_delivery"]["threshold"])


WEB_BUCKETS = (100, 250, 500, 1000, 1500, 2500, 4000, 6000, 10000)
_WEB = {
    "lcp": "web_vitals_lcp_ms",
    "fcp": "web_vitals_fcp_ms",
    "inp": "web_vitals_inp_ms",
    "longtask": "web_longtask_ms",
    "api": "web_api_call_duration_ms",
}


def observe_client(ev: dict) -> None:
    """Body of POST /api/_client-log from web/src (PerformanceObserver, api.ts, ErrorBoundary)."""
    kind = str(ev.get("kind", ""))[:20]
    route = str(ev.get("route", "?"))[:60]
    if kind in _WEB:
        REG.observe(_WEB[kind], float(ev.get("value", 0)), WEB_BUCKETS, route=route)
    elif kind == "duplicate":
        REG.inc("web_api_duplicate_calls_total", route=route, page=str(ev.get("page", "?"))[:40])
    elif kind in ("boundary", "onerror", "rejection"):
        REG.inc("web_errors_total", kind=kind)
        REG.errors.append(
            {
                "ts": time.time(),
                "route": route,
                "client": kind,
                "message": str(ev.get("message", ""))[:300],
            }
        )
        log.warning("client.error", extra={"kind": kind, "route": route})


# --------------------------------------------------------------------------- process sampler
def _process_stats() -> dict[str, float]:
    out: dict[str, float] = {
        "py_threads": threading.active_count(),
        "uptime_seconds": round(time.time() - _START, 1),
    }
    try:
        if sys.platform == "win32":  # pragma: no cover - platform specific
            import ctypes
            from ctypes import wintypes

            class PMC(ctypes.Structure):
                _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
                    (n, ctypes.c_size_t)
                    for n in (
                        "PeakWorkingSetSize",
                        "WorkingSetSize",
                        "QuotaPeakPagedPoolUsage",
                        "QuotaPagedPoolUsage",
                        "QuotaPeakNonPagedPoolUsage",
                        "QuotaNonPagedPoolUsage",
                        "PagefileUsage",
                        "PeakPagefileUsage",
                    )
                ]

            k32 = ctypes.WinDLL("kernel32")
            psapi = ctypes.WinDLL("psapi")
            k32.GetCurrentProcess.restype = wintypes.HANDLE  # pseudo-handle -1, keep 64-bit
            psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
            k32.GetProcessHandleCount.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
            h = k32.GetCurrentProcess()
            pmc = PMC()
            pmc.cb = ctypes.sizeof(PMC)
            if psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
                out["rss_bytes"] = pmc.WorkingSetSize
            cnt = wintypes.DWORD()
            if k32.GetProcessHandleCount(h, ctypes.byref(cnt)):
                out["handles"] = cnt.value
        else:  # pragma: no cover - platform specific
            for line in Path("/proc/self/status").read_text().splitlines():
                if line.startswith("VmRSS:"):
                    out["rss_bytes"] = int(line.split()[1]) * 1024
                elif line.startswith("Threads:"):
                    out["os_threads"] = int(line.split()[1])
            out["handles"] = len(os.listdir("/proc/self/fd"))
    except Exception:  # noqa: BLE001, S110 - best effort
        pass
    try:  # optional: native thread count incl. DuckDB workers (psutil is not a dependency)
        import psutil  # type: ignore

        out["os_threads"] = psutil.Process().num_threads()
    except Exception:  # noqa: BLE001, S110 - optional dependency
        pass
    try:
        import anyio.to_thread

        lim = anyio.to_thread.current_default_thread_limiter()
        out["threadpool_borrowed"] = lim.borrowed_tokens
        out["threadpool_limit"] = lim.total_tokens
    except Exception:  # noqa: BLE001, S110 - needs a running loop
        pass
    return out


# --------------------------------------------------------------------------- middleware
def _route_template(app: Any, scope: dict) -> str:
    r = scope.get("route")
    if r is not None and getattr(r, "path", None):
        return r.path
    from starlette.routing import Match

    for route in getattr(app, "routes", []):
        if getattr(route, "path", "") in ("", "/"):
            continue
        try:
            m, _ = route.matches(scope)
        except Exception:  # noqa: BLE001, S112 - route without matches()
            continue
        if m == Match.FULL:
            return route.path
    return "/api/<unmatched>" if scope["path"].startswith("/api/") else "<static>"


class TimingMiddleware:
    """Pure ASGI (not BaseHTTPMiddleware) so SSE streaming is never buffered."""

    def __init__(self, app: Any, fastapi_app: Any = None) -> None:
        self.app = app
        self.fastapi_app = fastapi_app

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        rid = (
            next((v.decode() for k, v in scope.get("headers", []) if k == b"x-request-id"), None)
            or uuid.uuid4().hex[:12]
        )
        tok_r = request_id.set(rid)
        phases: dict = {}
        tok_p = _phases.set(phases)
        t0 = time.perf_counter()
        state = {"status": 500, "headers_at": None}
        is_sse = scope["path"].endswith(SSE_SUFFIX)

        async def _send(msg: dict) -> None:
            if msg["type"] == "http.response.start":
                state["status"] = msg["status"]
                dur = (time.perf_counter() - t0) * 1000
                state["headers_at"] = dur
                parts = [
                    f"{k};dur={v[0]:.1f}" + (f';desc="n={v[1]}"' if v[1] > 1 else "")
                    for k, v in phases.items()
                ]
                parts.append(f"app;dur={dur:.1f}")
                hdrs = list(msg.get("headers", []))
                hdrs.append((b"server-timing", ", ".join(parts).encode()))
                hdrs.append((b"x-request-id", rid.encode()))
                msg = {**msg, "headers": hdrs}
            await send(msg)

        if is_sse:
            sse_open()
        try:
            await self.app(scope, receive, _send)
        except Exception:
            log.exception("http.unhandled", extra={"route": scope["path"]})
            raise
        finally:
            if is_sse:
                sse_close()
            total = time.perf_counter() - t0
            # for SSE use time-to-headers (connect latency), lifetime is not latency
            dur = (state["headers_at"] or total * 1000) / 1000 if is_sse else total
            self._record(scope, state["status"], dur, phases, is_sse, total)
            _phases.reset(tok_p)
            request_id.reset(tok_r)

    def _record(
        self, scope: dict, status: int, dur: float, phases: dict, is_sse: bool, total: float
    ) -> None:
        method = scope["method"]
        route = _route_template(self.fastapi_app or scope.get("app"), scope)
        if route in ("/api/metrics", "/api/_client-log"):
            return  # do not let the dashboard measure itself
        labels = {"method": method, "route": route, "status": str(status)}
        REG.inc("mf_http_requests_total", **labels)
        REG.observe("mf_http_request_duration_seconds", dur, HTTP_BUCKETS, **labels)
        if "duckdb" in phases:
            REG.observe(
                "mf_duckdb_connects_per_request",
                phases["duckdb"][1],
                (1, 2, 3, 5, 10, 20, 50, 100, 200),
                route=route,
            )
        now = time.time()
        REG.recent.append((now, method, route, status, dur))
        ms = round(dur * 1000, 1)
        ph = {k: round(v[0], 1) for k, v in phases.items()}
        extra = {
            "route": route,
            "method": method,
            "status": status,
            "duration_ms": ms,
            "phases": ph,
        }
        if is_sse:
            log.info("sse.closed", extra={**extra, "seconds": round(total, 1)})
        elif ms >= SLOW_MS:
            REG.slow.append({"ts": now, "request_id": request_id.get(), **extra})
            REG.inc("mf_http_slow_requests_total", route=route)
            log.warning("http.slow", extra=extra)
        else:
            log.debug("http.request", extra=extra)
        if status >= 500:
            REG.errors.append(
                {
                    "ts": now,
                    "request_id": request_id.get(),
                    "route": route,
                    "method": method,
                    "status": status,
                }
            )
        if not route.startswith("/api/") or route == "/api/<unmatched>":
            return
        # SLIs
        REG.sli("availability", status < 500, now)
        if is_sse:
            return
        if route == "/api/jobs" and method == "GET":
            REG.sli("projects_list", status < 500 and dur < SLOS["projects_list"]["threshold"], now)
        elif route in OPEN_FLOW_ROUTES and method == "GET":
            REG.sli("open_flow", status < 500 and dur < SLOS["open_flow"]["threshold"], now)
        elif route == "/api/jobs/{job_id}/chat" and method == "POST" and status != 409:
            REG.sli("chat_turn", status < 500 and dur < SLOS["chat_turn"]["threshold"], now)


# --------------------------------------------------------------------------- export
def _pct(xs: list[float], p: float) -> float | None:
    if not xs:
        return None
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, round(p * (len(xs) - 1)))] * 1000, 1)


def snapshot(window_s: float = 900) -> dict[str, Any]:
    now = time.time()
    by: dict[str, list[float]] = {}
    errs: dict[str, int] = {}
    with REG.lock:
        recent = [r for r in REG.recent if r[0] >= now - window_s]
        gauges = {
            n: {"|".join(f"{k}={v}" for k, v in key) or "_": val for key, val in m.items()}
            for n, m in REG.gauges.items()
        }
        counters = {
            n: {"|".join(f"{k}={v}" for k, v in key) or "_": val for key, val in m.items()}
            for n, m in REG.counters.items()
        }
    for _, method, route, status, dur in recent:
        k = f"{method} {route}"
        by.setdefault(k, []).append(dur)
        if status >= 500:
            errs[k] = errs.get(k, 0) + 1
    endpoints = sorted(
        (
            {
                "endpoint": k,
                "count": len(v),
                "p50_ms": _pct(v, 0.5),
                "p95_ms": _pct(v, 0.95),
                "p99_ms": _pct(v, 0.99),
                "errors": errs.get(k, 0),
            }
            for k, v in by.items()
        ),
        key=lambda e: -(e["p95_ms"] or 0),
    )
    llm = list(REG.llm)
    lat = [x["seconds"] for x in llm]
    return {
        "generated_at": now,
        "window_seconds": window_s,
        "endpoints": endpoints,
        "slow_requests": list(REG.slow)[-20:],
        "recent_errors": list(REG.errors)[-20:],
        "runs": list(REG.runs)[-20:],
        "llm": {
            "calls": len(llm),
            "p50_s": (_pct(lat, 0.5) or 0) / 1000 if lat else None,
            "p95_s": (_pct(lat, 0.95) or 0) / 1000 if lat else None,
            "prompt_tokens": sum(x["prompt_tokens"] for x in llm),
            "completion_tokens": sum(x["completion_tokens"] for x in llm),
            "errors": sum(1 for x in llm if x["outcome"] != "ok"),
            "recent": llm[-10:],
        },
        "process": _process_stats(),
        "gauges": gauges,
        "counters": counters,
        "slo": REG.slo_report(),
    }


def _esc(v: str) -> str:
    return v.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")


def _lbl(key: tuple, extra: tuple = ()) -> str:
    items = list(key) + list(extra)
    return "{" + ",".join(f'{k}="{_esc(str(v))}"' for k, v in items) + "}" if items else ""


def prometheus_text() -> str:
    lines: list[str] = []
    with REG.lock:
        for n, m in sorted(REG.counters.items()):
            lines.append(f"# TYPE {n} counter")
            lines += [f"{n}{_lbl(k)} {v}" for k, v in m.items()]
        for n, m in sorted(REG.gauges.items()):
            lines.append(f"# TYPE {n} gauge")
            lines += [f"{n}{_lbl(k)} {v}" for k, v in m.items()]
        for n, (b, m) in sorted(REG.hists.items()):
            lines.append(f"# TYPE {n} histogram")
            for k, row in m.items():
                acc = 0
                for i, le in enumerate(b):
                    acc += row[i]
                    lines.append(f"{n}_bucket{_lbl(k, (('le', str(le)),))} {acc}")
                lines.append(f"{n}_bucket{_lbl(k, (('le', '+Inf'),))} {row[-1]}")
                lines.append(f"{n}_sum{_lbl(k)} {row[-2]}")
                lines.append(f"{n}_count{_lbl(k)} {row[-1]}")
    ps = _process_stats()
    for k, n in (
        ("rss_bytes", "mf_process_rss_bytes"),
        ("handles", "mf_process_handles"),
        ("os_threads", "mf_process_threads"),
        ("py_threads", "mf_process_py_threads"),
        ("threadpool_borrowed", "mf_threadpool_borrowed"),
        ("uptime_seconds", "mf_process_uptime_seconds"),
    ):
        if k in ps:
            lines += [f"# TYPE {n} gauge", f"{n} {ps[k]}"]
    return "\n".join(lines) + "\n"


# --------------------------------------------------------------------------- install
def _persist_slo(app: Any, path: Path) -> None:
    """Reload buckets now; flush every SLO_FLUSH_S and at shutdown via the app lifespan.
    MOYUNG_FLOW_SLO_PERSIST=0 turns it off."""
    if os.environ.get("MOYUNG_FLOW_SLO_PERSIST", "1").lower() in ("0", "false", "no", "off"):
        return
    from contextlib import asynccontextmanager

    n = REG.load_slo(path)
    if n:
        log.info("slo.reloaded", extra={"buckets": n})
    inner = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(a: Any):
        stop = threading.Event()

        def loop() -> None:
            while not stop.wait(SLO_FLUSH_S):
                REG.flush_slo(path)

        t = threading.Thread(target=loop, name="slo-flush", daemon=True)
        t.start()
        try:
            async with inner(a) as state:
                yield state
        finally:
            stop.set()
            REG.flush_slo(path)

    app.router.lifespan_context = lifespan


def install(app: Any, home: Path | str, metrics: bool | None = None) -> None:
    """Attach logging, middleware and (if enabled) /api/metrics to a FastAPI app.

    Must run before the app starts. The route is inserted at the front of the router so the
    StaticFiles mount at "/" (api.py:711) cannot shadow it.
    """
    from fastapi.responses import JSONResponse, PlainTextResponse
    from starlette.routing import Route

    setup_logging(home)
    app.add_middleware(TimingMiddleware, fastapi_app=app)
    _persist_slo(app, Path(home) / "logs" / "slo.jsonl")
    from moyung_flow import profiling

    profiling.install_profiling(app, home)
    if metrics_enabled() if metrics is None else metrics:
        profiling.install_counter_hooks()
    if not (metrics_enabled() if metrics is None else metrics):
        return

    async def metrics_endpoint(request: Any) -> Any:
        if request.query_params.get("format") in ("prom", "prometheus", "text"):
            return PlainTextResponse(prometheus_text(), media_type="text/plain; version=0.0.4")
        window = float(request.query_params.get("window", "900"))
        return JSONResponse(snapshot(window))

    async def client_log(request: Any) -> Any:
        body = await request.json()
        for ev in (body if isinstance(body, list) else [body])[:50]:
            if isinstance(ev, dict):
                observe_client(ev)
        return JSONResponse({"ok": True})

    app.router.routes.insert(0, Route("/api/metrics", metrics_endpoint, methods=["GET"]))
    app.router.routes.insert(0, Route("/api/_client-log", client_log, methods=["POST"]))
    log.info("telemetry.enabled", extra={"route": "/api/metrics"})
