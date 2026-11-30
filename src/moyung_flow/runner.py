"""Runs a pipeline off the request thread, one run per job at a time, and keeps an event log
the UI follows over SSE. A run only starts from a person's confirmation (see api.py)."""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from typing import Any

from moyung_flow.workspace import Workspace

LOG_KEEP = 500


class Runner:
    def __init__(self, ws: Workspace) -> None:
        self.ws = ws
        self._busy: set[str] = set()
        self._lock = threading.Lock()
        self._events: dict[str, list[dict]] = {}
        self._next_seq: dict[str, int] = {}
        self._cond = threading.Condition()

    def emit(self, job_id: str, kind: str, **data: Any) -> None:
        """Append an event. `seq` comes from a per-job counter that only grows, so it stays
        unique after the log is trimmed to its last `LOG_KEEP` events."""
        with self._cond:
            seq = self._next_seq.get(job_id, 0)
            self._next_seq[job_id] = seq + 1
            log = self._events.setdefault(job_id, [])
            log.append({"seq": seq, "kind": kind, "at": time.time(), **data})
            del log[:-LOG_KEEP]
            self._cond.notify_all()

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
    ) -> bool:
        """Start a run; False when one is already running for this job."""
        with self._lock:
            if job_id in self._busy:
                return False
            self._busy.add(job_id)
        thread = threading.Thread(target=self._run, args=(job_id, by, on_done), daemon=True)
        thread.start()
        if wait:
            thread.join()
        return True

    def _run(self, job_id: str, by: str, on_done: Callable[[dict], None] | None) -> None:
        self.emit(job_id, "run_started", by=by)
        try:
            result = self.ws.tools(job_id).run_pipeline()
        except Exception as e:  # noqa: BLE001
            result = {"error": f"internal error: {type(e).__name__}: {e}"}
        finally:
            with self._lock:
                self._busy.discard(job_id)
        self.emit(
            job_id,
            "run_finished",
            ok=bool(result.get("ok")),
            text=str(result.get("text") or result.get("error", ""))[:4000],
        )
        if on_done:
            on_done(result)
