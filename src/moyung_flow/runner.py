"""Runs a pipeline off the request thread, one run per job at a time, and keeps an event log
the UI follows over SSE. A run only starts from a person's confirmation (see api.py)."""

from __future__ import annotations

import asyncio
import bisect
import collections
import logging
import os
import threading
import time
from collections.abc import Callable
from contextlib import ExitStack
from typing import Any

from moyung_flow import telemetry
from moyung_flow.workspace import Workspace, WorkspaceBusy

log = logging.getLogger("moyung_flow.runner")

LOG_KEEP = 500
EPHEMERAL_KEEP = 200


def max_runs() -> int:
    try:
        return max(1, int(os.environ.get("MOYUNG_FLOW_MAX_RUNS", "2")))
    except ValueError:
        return 2


HINTED = {"run_finished", "approved", "agent_turn", "spec_saved"}


class Runner:
    def __init__(self, ws: Workspace) -> None:
        self.ws = ws
        self._lock = threading.Lock()
        self._busy: set[str] = set()
        self._events: dict[str, list[dict]] = {}
        self._next_seq: dict[str, int] = {}
        self._eph: dict[str, collections.deque] = {}
        self._eph_seq: dict[str, int] = {}
        self._cond = threading.Condition()
        self._waiters: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Event]]] = {}
        self._run_slots = threading.BoundedSemaphore(max_runs())
        # Set by the API: extra fields (the view token) for events that change state.
        self.hints: Callable[[str], dict] | None = None

    def emit(self, job_id: str, kind: str, **data: Any) -> None:
        """Append an event. `seq` comes from a per-job counter that only grows, so it stays
        unique after the log is trimmed to its last `LOG_KEEP` events."""
        if kind in HINTED:
            data.setdefault("changed", ["job", "gates"])
        if "changed" in data and self.hints is not None:
            try:
                data.update(self.hints(job_id))
            except Exception:  # noqa: BLE001 - a hint must never lose the event
                log.warning("emit.hint_failed", extra={"job_id": job_id})
        with self._cond:
            seq = self._next_seq.get(job_id, 0)
            self._next_seq[job_id] = seq + 1
            buf = self._events.setdefault(job_id, [])
            buf.append({"seq": seq, "kind": kind, "at": time.time(), **data})
            del buf[:-LOG_KEEP]
            self._cond.notify_all()
            waiters = list(self._waiters.get(job_id, ()))
        for loop, ev in waiters:
            try:
                loop.call_soon_threadsafe(ev.set)
            except RuntimeError:  # loop already closed
                self.unsubscribe(job_id, loop, ev)

    def emit_ephemeral(self, job_id: str, kind: str, **data: Any) -> None:
        """Live-only event (token deltas): kept in a small separate ring, never in the replay
        log, so it cannot evict real events and is not replayed after a reconnect."""
        with self._cond:
            n = self._eph_seq.get(job_id, 0)
            self._eph_seq[job_id] = n + 1
            self._eph.setdefault(job_id, collections.deque(maxlen=EPHEMERAL_KEEP)).append(
                {"eseq": n, "kind": kind, "at": time.time(), **data}
            )
            waiters = list(self._waiters.get(job_id, ()))
        for loop, ev in waiters:
            try:
                loop.call_soon_threadsafe(ev.set)
            except RuntimeError:
                self.unsubscribe(job_id, loop, ev)

    def ephemeral_after(self, job_id: str, eseq: int) -> tuple[list[dict], int]:
        """(live events with eseq > `eseq`, new cursor). Start from `ephemeral_cursor`."""
        with self._cond:
            batch = [e for e in self._eph.get(job_id, ()) if e["eseq"] > eseq]
            return batch, (batch[-1]["eseq"] if batch else eseq)

    def ephemeral_cursor(self, job_id: str) -> int:
        with self._cond:
            return self._eph_seq.get(job_id, 0) - 1

    def subscribe(self, job_id: str, loop: asyncio.AbstractEventLoop, ev: asyncio.Event) -> None:
        with self._cond:
            self._waiters.setdefault(job_id, set()).add((loop, ev))

    def unsubscribe(self, job_id: str, loop: asyncio.AbstractEventLoop, ev: asyncio.Event) -> None:
        with self._cond:
            ws = self._waiters.get(job_id)
            if ws is not None:
                ws.discard((loop, ev))
                if not ws:
                    del self._waiters[job_id]

    def snapshot_after(self, job_id: str, seq: int) -> tuple[list[dict], bool]:
        """Non-blocking: (events with seq > `seq`, gap). `gap` is True when the consumer had
        already seen events (seq >= 0) and some it missed were trimmed from the window."""
        with self._cond:
            log = self._events.get(job_id, [])
            i = bisect.bisect_right(log, seq, key=lambda e: e["seq"])
            batch = log[i:]
            gap = seq >= 0 and bool(batch) and batch[0]["seq"] > seq + 1
            return batch, gap

    def drop(self, job_id: str) -> None:
        """Forget a deleted job's events and counter; wake its streams so they can end."""
        with self._cond:
            self._events.pop(job_id, None)
            self._next_seq.pop(job_id, None)
            self._eph.pop(job_id, None)
            self._eph_seq.pop(job_id, None)
            waiters = list(self._waiters.pop(job_id, ()))
        for loop, ev in waiters:
            try:
                loop.call_soon_threadsafe(ev.set)
            except RuntimeError:
                pass

    def events_after(self, job_id: str, seq: int, timeout: float = 15.0) -> list[dict]:
        with self._cond:

            def fresh() -> list[dict]:
                return [e for e in self._events.get(job_id, []) if e["seq"] > seq]

            self._cond.wait_for(lambda: bool(fresh()), timeout=timeout)
            return fresh()

    def busy(self, job_id: str) -> bool:
        return job_id in self._busy

    def start(
        self,
        job_id: str,
        by: str,
        on_done: Callable[[dict], None] | None = None,
        wait: bool = False,
        on_released: Callable[[], None] | None = None,
    ) -> bool:
        """Start a run; False when one is already running for this job. `on_done` gets the result
        while the job is still busy; `on_released` runs once it no longer is."""
        with self._lock:
            if job_id in self._busy:
                return False
            self._busy.add(job_id)
        reservation = ExitStack()
        reservation.callback(self._release, job_id)
        try:
            if isinstance(self.ws, Workspace):
                reservation.enter_context(self.ws.exclusive(job_id, "run"))
            thread = threading.Thread(
                target=self._run, args=(job_id, by, on_done, reservation, on_released), daemon=True
            )
            thread.start()
        except WorkspaceBusy:
            reservation.close()
            return False
        except BaseException:
            reservation.close()
            raise
        if wait:
            thread.join()
        return True

    def _release(self, job_id: str) -> None:
        with self._lock:
            self._busy.discard(job_id)

    def _run(
        self,
        job_id: str,
        by: str,
        on_done: Callable[[dict], None] | None,
        reservation: ExitStack,
        on_released: Callable[[], None] | None,
    ) -> None:
        try:
            with reservation:
                self._execute(job_id, by, on_done)
        finally:
            if on_released:
                on_released()

    def _execute(self, job_id: str, by: str, on_done: Callable[[dict], None] | None) -> None:
        t0 = time.perf_counter()
        try:
            if not self._run_slots.acquire(blocking=False):
                telemetry.REG.inc("mf_scheduler_overload_total", scheduler="run", action="queued")
                self.emit(job_id, "run_queued", by=by)
                self._run_slots.acquire()
            try:
                self.emit(job_id, "run_started", by=by)
                t0 = time.perf_counter()
                result = self.ws.tools(job_id).run_pipeline()
            finally:
                self._run_slots.release()
        except Exception as e:
            log.exception("run.crashed", extra={"job_id": job_id})
            result = {"error": f"internal error: {type(e).__name__}: {e}"}
        self.emit(
            job_id,
            "run_finished",
            ok=bool(result.get("ok")),
            text=str(result.get("text") or result.get("error", ""))[:500],
        )
        telemetry.observe_run(
            job_id,
            time.perf_counter() - t0,
            bool(result.get("ok")),
            trigger=by,
            error=None if result.get("ok") else str(result.get("error") or "")[:200] or None,
        )
        if on_done:
            on_done(result)
