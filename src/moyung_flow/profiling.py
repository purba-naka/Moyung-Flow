"""Opt-in profiling (W4-12). Off by default; nothing here runs unless asked for.

MOYUNG_FLOW_PROFILE=1            `?_profile=1` on any non-SSE request returns a pyinstrument HTML
                                 report instead of the response.
MOYUNG_FLOW_PROFILE=sample:0.02  profile that fraction of requests, write HTML for those slower
                                 than 200 ms to $MOYUNG_FLOW_PROFILE_DIR (default $HOME/profiles).
pyinstrument is the optional extra `profile` (`uv sync --extra profile`); a missing package
disables profiling with one warning.

Engine counter hooks (`duckdb.connect`, `read_table_file`, `Job.open`) are installed only when
MOYUNG_FLOW_METRICS=1; they feed the Server-Timing phases and mf_duckdb_connects_per_request.
"""

from __future__ import annotations

import logging
import os
import random
import time
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs

from moyung_flow import telemetry

log = logging.getLogger("moyung_flow.profiling")
SLOW_PROFILE_S = 0.2


def parse_mode(value: str | None) -> tuple[str, float]:
    """-> ("off"|"query"|"sample", rate)."""
    v = (value or "").strip().lower()
    if v in ("", "0", "off", "false", "no"):
        return "off", 0.0
    if v.startswith("sample"):
        _, _, rate = v.partition(":")
        try:
            return "sample", min(1.0, max(0.0, float(rate or "0.01")))
        except ValueError:
            return "sample", 0.01
    return "query", 0.0


def _profiler_cls() -> Any | None:
    try:
        from pyinstrument import Profiler
    except ImportError:
        return None
    return Profiler


class ProfileMiddleware:
    def __init__(self, app: Any, mode: str, rate: float, out_dir: Path) -> None:
        self.app, self.mode, self.rate, self.out_dir = app, mode, rate, out_dir

    async def __call__(self, scope: dict, receive: Any, send: Any) -> None:
        if scope["type"] != "http" or scope["path"].endswith(telemetry.SSE_SUFFIX):
            return await self.app(scope, receive, send)
        query = parse_qs(scope.get("query_string", b"").decode("latin-1"))
        want_report = self.mode == "query" and query.get("_profile") == ["1"]
        sampled = self.mode == "sample" and random.random() < self.rate
        if not (want_report or sampled):
            return await self.app(scope, receive, send)
        profiler = _profiler_cls()()  # type: ignore[misc]
        t0 = time.perf_counter()
        sink = _discard if want_report else send
        profiler.start()
        try:
            await self.app(scope, receive, sink)
        finally:
            profiler.stop()
        html = profiler.output_html()
        if want_report:
            body = html.encode()
            await send(
                {
                    "type": "http.response.start",
                    "status": 200,
                    "headers": [
                        (b"content-type", b"text/html; charset=utf-8"),
                        (b"content-length", str(len(body)).encode()),
                    ],
                }
            )
            await send({"type": "http.response.body", "body": body})
        elif time.perf_counter() - t0 >= SLOW_PROFILE_S:
            self.out_dir.mkdir(parents=True, exist_ok=True)
            name = f"{int(time.time())}-{telemetry.request_id.get()}.html"
            (self.out_dir / name).write_text(html, encoding="utf-8")


async def _discard(_message: dict) -> None:
    return None


def install_profiling(app: Any, home: Path | str) -> bool:
    mode, rate = parse_mode(os.environ.get("MOYUNG_FLOW_PROFILE"))
    if mode == "off":
        return False
    if _profiler_cls() is None:
        log.warning("profile.unavailable: install the extra with `uv sync --extra profile`")
        return False
    out = Path(os.environ.get("MOYUNG_FLOW_PROFILE_DIR") or Path(home) / "profiles")
    app.add_middleware(ProfileMiddleware, mode=mode, rate=rate, out_dir=out)
    return True


# ------------------------------------------------------------------ engine counter hooks
_hooked = False


def _wrap(phase: str, fn: Any) -> Any:
    def wrapper(*a: Any, **kw: Any) -> Any:
        with telemetry.timer(phase):
            return fn(*a, **kw)

    wrapper.__wrapped__ = fn  # type: ignore[attr-defined]
    return wrapper


def install_counter_hooks() -> bool:
    """Idempotent. Called only when MOYUNG_FLOW_METRICS=1, so the default path is unwrapped."""
    global _hooked
    if _hooked:
        return False
    from moyung.nodes import base as nodes_base
    from moyung.state import Job

    from moyung_flow import host

    host.connect = _wrap("duckdb", host.connect)
    nodes_base.connect = _wrap("duckdb", nodes_base.connect)
    host.read_table_file = _wrap("read_table_file", host.read_table_file)
    Job.open = staticmethod(_wrap("job_open", Job.open))  # type: ignore[method-assign]
    _hooked = True
    return True
