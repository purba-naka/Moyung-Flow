"""Simple automation: each job may name a folder to watch. A new file there is registered
under the job's role and sources are rebound. A clean rebind queues a run request; a drift
does not, because run_pipeline refuses until the drift is approved (it shows in Approvals).
Nothing runs on its own: the person still confirms each run."""

from __future__ import annotations

import hashlib
import logging
import threading
import time
from pathlib import Path

from moyung_flow.workspace import TABLE_EXTENSIONS, Workspace

log = logging.getLogger("moyung_flow.watch")

LOG_KEEP = 200


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def scan_once(ws: Workspace, job_id: str) -> list[dict]:
    """Look at the job's watch folder once; return what was picked up. Every file looked at
    goes to the job's scan log, including the ones skipped or refused."""
    meta = ws.read_meta(job_id)
    cfg = meta.get("watch") or {}
    folder, role = cfg.get("folder"), cfg.get("role")
    if not folder or not role or not Path(folder).is_dir():
        return []
    allowed = tuple(e.lower() for e in cfg.get("extensions") or TABLE_EXTENSIONS)
    seen = set(cfg.get("seen", []))
    picked: list[dict] = []
    log: list[dict] = []
    for path in sorted(Path(folder).iterdir()):
        if not path.is_file() or path.name.startswith(("~$", ".")):
            continue
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if digest in seen:
            continue
        seen.add(digest)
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

    ws.update_meta(job_id, remember)
    return picked


class Watcher:
    def __init__(self, ws: Workspace, interval: float = 60.0) -> None:
        self.ws = ws
        self.interval = interval
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()

    def _loop(self) -> None:
        while not self._stop.wait(self.interval):
            for job in self.ws.list():
                try:
                    scan_once(self.ws, job["id"])
                except Exception:
                    log.exception("watch.scan_failed", extra={"job_id": job["id"]})
                    continue
