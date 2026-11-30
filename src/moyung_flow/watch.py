"""Simple automation: each job may name a folder to watch. A new file there is registered
under the job's role, sources are rebound, and a run request is queued for the person.
Nothing runs on its own: the person still confirms each run."""

from __future__ import annotations

import hashlib
import threading
from pathlib import Path

from moyung_flow.workspace import Workspace


def scan_once(ws: Workspace, job_id: str) -> list[dict]:
    """Look at the job's watch folder once; return what was picked up."""
    meta = ws.read_meta(job_id)
    cfg = meta.get("watch") or {}
    folder, role = cfg.get("folder"), cfg.get("role")
    if not folder or not role or not Path(folder).is_dir():
        return []
    seen = set(cfg.get("seen", []))
    picked = []
    for path in sorted(Path(folder).iterdir()):
        if not path.is_file() or path.name.startswith(("~$", ".")):
            continue
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if digest in seen:
            continue
        seen.add(digest)
        tools = ws.tools(job_id)
        file_id = ws.save_upload(job_id, path.name, data)
        added = tools.add_file(file_id, path.name, role)
        rebind = tools.rebind_sources() if "error" not in added else {}
        picked.append({"file": path.name, "add": added, "rebind": rebind})

    def remember(m: dict) -> dict:
        m.setdefault("watch", {})["seen"] = sorted(seen)
        for p in picked:
            if "error" not in p["add"]:
                m.setdefault("run_requests", []).append(
                    {"reason": f"new file {p['file']} in the watch folder", "by": "watch"}
                )
        return m

    if picked:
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
                except Exception:  # noqa: BLE001, S112
                    continue
