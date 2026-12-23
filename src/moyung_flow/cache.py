"""Display-only caches (gates, drift, profile) and `single_flight`.

Hard rule: nothing that gates a run or a load reads these. `run_pipeline` and `plan_load` ask
moyung directly and compute fresh; the cache only saves the UI from recomputing what it showed
a moment ago. Correctness first: a key covers everything a gate depends on (the job's state
file, the uploaded files, a per-job generation bumped on every mutating route), so a stale
display cannot outlive an upload, spec save, approval or policy change.
"""

from __future__ import annotations

import json
import threading
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import Any


class LRU:
    """Thread-safe LRU bounded by entry count and (estimated) bytes."""

    def __init__(self, max_entries: int, max_bytes: int) -> None:
        self.max_entries, self.max_bytes = max_entries, max_bytes
        self._d: OrderedDict[Any, tuple[Any, int]] = OrderedDict()
        self._bytes = 0
        self._lock = threading.Lock()

    def get(self, key: Any) -> Any | None:
        with self._lock:
            hit = self._d.get(key)
            if hit is None:
                return None
            self._d.move_to_end(key)
            return hit[0]

    def put(self, key: Any, value: Any, size: int) -> None:
        if size > self.max_bytes:
            return
        with self._lock:
            old = self._d.pop(key, None)
            if old:
                self._bytes -= old[1]
            self._d[key] = (value, size)
            self._bytes += size
            while len(self._d) > self.max_entries or self._bytes > self.max_bytes:
                _, (_, s) = self._d.popitem(last=False)
                self._bytes -= s

    def drop_where(self, pred: Callable[[Any], bool]) -> None:
        with self._lock:
            for k in [k for k in self._d if pred(k)]:
                self._bytes -= self._d.pop(k)[1]

    def __len__(self) -> int:
        return len(self._d)


class _Flight:
    __slots__ = ("done", "error", "value")

    def __init__(self) -> None:
        self.done = threading.Event()
        self.value: Any = None
        self.error: BaseException | None = None


_flights: dict[Any, _Flight] = {}
_flights_lock = threading.Lock()


def single_flight(key: Any, fn: Callable[[], Any]) -> Any:
    """Concurrent callers with the same key share one computation; later callers wait for the
    leader's result (or its exception)."""
    with _flights_lock:
        f = _flights.get(key)
        leader = f is None
        if leader:
            f = _flights[key] = _Flight()
    if not leader:
        f.done.wait()
        if f.error is not None:
            raise f.error
        return f.value
    try:
        f.value = fn()
        return f.value
    except BaseException as e:
        f.error = e
        raise
    finally:
        with _flights_lock:
            _flights.pop(key, None)
        f.done.set()


def _stat(p: Path) -> tuple[int, int] | None:
    try:
        st = p.stat()
    except OSError:
        return None
    return (st.st_size, st.st_mtime_ns)


class DisplayCache:
    """Per-workspace gates cache plus the profile cache. See module docstring."""

    def __init__(self, state_dir: Path, jobs_dir: Path) -> None:
        self.state_dir, self.jobs_dir = state_dir, jobs_dir
        self.gates = LRU(256, 64 * 1024 * 1024)
        self.profiles = LRU(64, 32 * 1024 * 1024)
        self.tables = LRU(128, 32 * 1024 * 1024)
        self._gen: dict[str, int] = {}
        self._lock = threading.Lock()

    # -- invalidation -------------------------------------------------------------------
    def invalidate(self, job_id: str) -> None:
        with self._lock:
            self._gen[job_id] = self._gen.get(job_id, 0) + 1
        self.gates.drop_where(lambda k: k[0] == job_id)

    # -- keys ---------------------------------------------------------------------------
    def key(self, job_id: str) -> tuple:
        """Job id, generation, state file (size, mtime: carries spec version, approvals,
        policy, binds, last run) and each uploaded file's (name, size, mtime)."""
        with self._lock:
            gen = self._gen.get(job_id, 0)
        files = self.jobs_dir / job_id / "files"
        try:
            entries = sorted(files.iterdir())
        except OSError:
            entries = []
        return (
            job_id,
            gen,
            _stat(self.state_dir / f"job-{job_id}.json"),
            tuple((p.name, _stat(p)) for p in entries),
        )

    # -- gates --------------------------------------------------------------------------
    def cached_gates(self, job_id: str, compute: Callable[[], dict], fresh: bool = False) -> dict:
        key = self.key(job_id)  # taken before the read: a racing write only makes it older
        if not fresh:
            hit = self.gates.get(key)
            if hit is not None:
                return hit
            value = single_flight(("gates", *key), compute)
        else:
            value = compute()
        self.gates.drop_where(lambda k: k[0] == job_id and k != key)
        self.gates.put(key, value, len(json.dumps(value, default=str)) + 200)
        return value

    def persist_key(self, job_id: str) -> list:
        """The process-independent part of the key, stored with the blocking summary."""
        return json.loads(json.dumps(self.key(job_id)[2:]))

    def blocking(
        self, job_id: str, compute: Callable[[], dict], persisted: dict | None
    ) -> tuple[int, dict | None]:
        """Blocking-gate count for the list: (count, summary to persist or None). A summary
        stored in flow.json counts only while its key still matches the files on disk."""
        key = self.persist_key(job_id)
        if persisted and persisted.get("key") == key:
            return int(persisted["blocking"]), None
        value = self.cached_gates(job_id, compute)
        n = sum(1 for g in value["gates"] if g.get("blocking"))
        return n, {"key": key, "blocking": n}
