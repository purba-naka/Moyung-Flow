"""Bulkheads: slow sync work gets its own small thread budget, so it cannot drain the default
AnyIO pool that the cheap GET routes share.

- LLM: agent turns (a turn can hold a thread for minutes).
- HEAVY: validate, spec PUT/PATCH, profile, tools/*, scan, load/plan.

The wait for a slot is bounded: when it runs out the request gets 503 `busy` with `retry_after`.
Work already running is never cancelled (a thread cannot be killed).
"""

from __future__ import annotations

import functools
import os
from collections.abc import Callable
from typing import Any

import anyio
import anyio.to_thread

from moyung_flow import telemetry


def _slots(name: str, default: int) -> int:
    try:
        return max(1, int(os.environ.get(name, default)))
    except ValueError:
        return default


LLM = anyio.CapacityLimiter(_slots("MOYUNG_FLOW_LLM_SLOTS", 4))
HEAVY = anyio.CapacityLimiter(4)
WAIT_S = 60.0
RETRY_AFTER_S = 2


class Busy(Exception):
    def __init__(self, retry_after: int = RETRY_AFTER_S) -> None:
        super().__init__("busy")
        self.retry_after = retry_after


async def offload(limiter: anyio.CapacityLimiter, fn: Callable[..., Any], *a: Any, **k: Any) -> Any:
    try:
        with anyio.fail_after(WAIT_S):
            await limiter.acquire()
    except TimeoutError:
        scheduler = "llm" if limiter is LLM else "heavy" if limiter is HEAVY else "other"
        telemetry.REG.inc("mf_scheduler_overload_total", scheduler=scheduler, action="rejected")
        raise Busy from None
    try:
        return await anyio.to_thread.run_sync(
            functools.partial(fn, *a, **k), abandon_on_cancel=False
        )
    finally:
        limiter.release()


def _bulkhead(limiter_name: str) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    def deco(fn: Callable[..., Any]) -> Callable[..., Any]:
        @functools.wraps(fn)
        async def wrapper(*a: Any, **k: Any) -> Any:
            # looked up at call time so tests can swap the limiter
            return await offload(globals()[limiter_name], fn, *a, **k)

        return wrapper

    return deco


llm = _bulkhead("LLM")
heavy = _bulkhead("HEAVY")
