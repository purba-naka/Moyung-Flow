"""Simple automation: each job may name a folder to watch. A new file there is registered
under the job's role and sources are rebound. A clean rebind queues a run request; a drift
does not, because run_pipeline refuses until the drift is approved (it shows in Approvals).
Nothing runs on its own: the person still confirms each run."""

from __future__ import annotations

import hashlib
import logging
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from moyung_flow.workspace import TABLE_EXTENSIONS, Workspace

log = logging.getLogger("moyung_flow.watch")

Emit = Callable[..., Any]

LOG_KEEP = 500
BACKOFF_MAX_S = 600.0

# Test hook: counts file hashes (sha computations).
sha_count = 0


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def _sha(data: bytes) -> str:
    global sha_count
    sha_count += 1
    return hashlib.sha256(data).hexdigest()


def _files(folder: Path) -> list[Path]:
    return [
        p for p in sorted(folder.iterdir()) if p.is_file() and not p.name.startswith(("~$", "."))
    ]


def folder_state(cfg: dict[str, Any] | None) -> dict[str, Any]:
    """Whether the watched folder can still be read, and how many of its files are accepted. A
    folder that was moved or a drive that is gone makes every scan find nothing, silently."""
    name = (cfg or {}).get("folder")
    if not cfg or not name or not Path(name).is_dir():
        return {"found": False, "files": 0}
    allowed = tuple(e.lower() for e in cfg.get("extensions") or TABLE_EXTENSIONS)
    try:
        return {
            "found": True,
            "files": sum(p.name.lower().endswith(allowed) for p in _files(Path(name))),
        }
    except OSError:
        return {"found": False, "files": 0}


def scan_once(ws: Workspace, job_id: str, emit: Emit | None = None) -> list[dict]:
    """Look at the job's watch folder once; return what was picked up. Every file looked at
    goes to the job's scan log, including the ones skipped or refused."""
    meta = ws.read_meta(job_id)
    cfg = meta.get("watch") or {}
    folder, role = cfg.get("folder"), cfg.get("role")
    if not folder or not role or not Path(folder).is_dir():
        return []
    allowed = tuple(e.lower() for e in cfg.get("extensions") or TABLE_EXTENSIONS)
    seen = set(cfg.get("seen", []))
    stats: dict[str, str] = dict(cfg.get("stats") or {})
    new_stats: dict[str, str] = {}
    looked = 0
    picked: list[dict] = []
    log: list[dict] = []
    for path in _files(Path(folder)):
        st = path.stat()
        key = f"{st.st_size}:{st.st_mtime_ns}"
        new_stats[path.name] = key
        if stats.get(path.name) == key:
            continue  # same size and mtime as a file already hashed and handled
        data = path.read_bytes()
        digest = _sha(data)
        looked += 1
        if digest in seen:
            continue
        if not path.name.lower().endswith(allowed):
            log.append(
                {
                    "at": _now(),
                    "file": path.name,
                    "result": "refused",
                    "detail": f"extension not in {', '.join(allowed)}",
                }
            )
            continue
        # Only now: a file refused for its type has to be found again once that type is accepted.
        seen.add(digest)
        tools = ws.tools(job_id)
        file_id = ws.save_upload(job_id, path.name, data)
        added = tools.add_file(file_id, path.name, role)
        ws.cache.invalidate(job_id)
        if "error" in added:
            log.append(
                {
                    "at": _now(),
                    "file": path.name,
                    "result": "refused",
                    "detail": added["error"].splitlines()[0][:200],
                }
            )
            picked.append({"file": path.name, "add": added, "rebind": {}})
            continue
        rebind = tools.rebind_sources() if tools.job.state.history else {}
        ok = bool(rebind.get("ok", True)) and "error" not in rebind
        first = (rebind.get("text") or rebind.get("error") or "no spec yet").splitlines()[0]
        log.append(
            {
                "at": _now(),
                "file": path.name,
                "result": "ok" if ok else "drift",
                "detail": first[:200],
                "run_requested": ok and bool(tools.job.state.history),
            }
        )
        picked.append({"file": path.name, "add": added, "rebind": rebind, "ok": ok})

    registered = [e for e in log if e["result"] != "refused"]
    for e in registered[:-1]:
        if e.get("run_requested"):
            e["run_requested"] = False
            e["detail"] += "; replaced by a later file in this scan"

    def remember(m: dict) -> dict:
        m.setdefault("watch", {})["seen"] = sorted(seen)
        m["watch"]["last_scan"] = _now()
        m["watch"]["stats"] = new_stats
        m["scan_log"] = (m.get("scan_log", []) + log)[-LOG_KEEP:]
        for entry in log:
            if entry.get("run_requested"):
                m.setdefault("run_requests", []).append(
                    {
                        "reason": f"new file {entry['file']} in the watch folder",
                        "by": "watch",
                        "at": entry["at"],
                    }
                )
        return m

    if log or new_stats != stats or "last_scan" not in cfg:
        ws.update_meta(job_id, remember)
    if emit is not None:
        emit(
            job_id,
            "scan",
            new=len(picked),
            hashed=looked,
            files=len(new_stats),
            **({"changed": ["job", "gates"]} if picked else {}),
        )
    return picked


class Watcher:
    def __init__(self, ws: Workspace, interval: float = 60.0, emit: Emit | None = None) -> None:
        self.ws = ws
        self.interval = interval
        self.emit = emit
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._fails: dict[str, int] = {}
        self._skip_until: dict[str, float] = {}

    def start(self) -> None:
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def tick(self, now: float | None = None) -> None:
        """One pass over all jobs. A job whose scan failed is skipped for interval * 2^fails
        (capped at BACKOFF_MAX_S); one good scan resets it. Other jobs are unaffected."""
        now = time.monotonic() if now is None else now
        for job in self.ws.list():
            jid = job["id"]
            if self._skip_until.get(jid, 0.0) > now:
                continue
            try:
                scan_once(self.ws, jid, self.emit)
                self._fails.pop(jid, None)
                self._skip_until.pop(jid, None)
            except Exception:
                n = self._fails[jid] = self._fails.get(jid, 0) + 1
                self._skip_until[jid] = now + min(BACKOFF_MAX_S, self.interval * 2**n)
                log.exception("watch.scan_failed", extra={"job_id": jid})

    def _loop(self) -> None:
        while not self._stop.wait(self.interval):
            self.tick()
