from __future__ import annotations

import hashlib
import inspect
import threading
from collections.abc import Callable
from copy import deepcopy
from functools import wraps

from moyung.state import StateError

from moyung_flow.proposals import Staged
from moyung_flow.workspace import DirProvider

FILE_READS = frozenset({"workbook_map", "sheet_regions", "profile_region"})
SHARED_READS = FILE_READS | {"list_files", "get_spec", "node_catalog"}


class TurnReads:
    def __init__(self, staged: Staged, cancelled: Callable[[], bool]):
        self.staged = staged
        self.cancelled = cancelled
        self.stats = {"executed": 0, "reused": 0, "joined": 0}
        self._lock = threading.Lock()
        self._pending: dict[tuple, threading.Event] = {}
        self._ready: dict[tuple, dict] = {}

    def _snapshot(self, name: str, args: dict) -> tuple | None:
        tools = self.staged.tools
        job = tools.job
        store = getattr(job, "_store", None)
        if store is None:
            return None
        state = job.state
        if store.load(state.job_id) != job.state_json():
            raise StateError("job changed")
        stamp = (state.job_id, state.version, self.staged.working)
        if name not in FILE_READS:
            return stamp
        if not isinstance(tools.provider, DirProvider):
            return None
        for index, ref in enumerate(state.files, 1):
            file = args.get("file")
            if file in (ref.filename, ref.id) or str(file).upper() == f"F{index}":
                path = tools.provider.open(ref.id)
                with path.open("rb") as stream:
                    digest = hashlib.file_digest(stream, "sha256").hexdigest()
                if digest != ref.sha256:
                    raise StateError("file changed")
                return (*stamp, ref.id, digest)
        return None

    def file_current(self, file: str) -> bool:
        try:
            return self._snapshot("workbook_map", {"file": file}) is not None
        except (StateError, OSError):
            return False

    def wrap(self, name: str, fn: Callable) -> Callable:
        if name not in SHARED_READS:
            return fn
        signature = inspect.signature(fn)

        @wraps(fn)
        def read(*args, **kwargs):
            try:
                bound = signature.bind(*args, **kwargs)
            except TypeError:
                return fn(*args, **kwargs)
            bound.apply_defaults()
            values = bound.arguments
            if not all(type(v) in (int, str) for v in values.values()):
                return fn(*args, **kwargs)
            try:
                stamp = self._snapshot(name, values)
                if stamp is None:
                    return fn(*args, **kwargs)
                key = (name, tuple(values.items()), stamp)
                return self._read(
                    key, lambda: fn(*args, **kwargs), lambda: self._snapshot(name, values) == stamp
                )
            except (StateError, OSError):
                return {"error": "Bukti berubah atau tidak tersedia. Muat ulang pekerjaan."}

        return read

    def _read(self, key: tuple, load: Callable, current: Callable) -> dict:
        while not self.cancelled():
            with self._lock:
                if key in self._ready:
                    self.stats["reused"] += 1
                    return deepcopy(self._ready[key])
                pending = self._pending.get(key)
                if pending is None:
                    self._pending[key] = threading.Event()
                    self.stats["executed"] += 1
                    break
                self.stats["joined"] += 1
            while not pending.wait(0.05):
                if self.cancelled():
                    return {"error": "cancelled"}
            if not current():
                return {"error": "Bukti berubah. Muat ulang pekerjaan."}
        else:
            return {"error": "cancelled"}
        try:
            result = load()
            if self.cancelled():
                return {"error": "cancelled"}
            if not current():
                return {"error": "Bukti berubah. Muat ulang pekerjaan."}
            if (
                result.get("text")
                and "error" not in result
                and result.get("ok") is not False
                and not result.get("truncated")
                and not result.get("partial")
                and result.get("next_offset") is None
            ):
                with self._lock:
                    if len(self._ready) < 32:
                        self._ready[key] = deepcopy(result)
            return result
        finally:
            with self._lock:
                self._pending.pop(key).set()
