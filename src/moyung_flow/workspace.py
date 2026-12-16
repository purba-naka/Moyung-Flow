"""Where jobs live on disk, and how a request gets a `JobTools` for one job.

root/state/job-<id>.json      moyung FileStore (spec, history, runs, approvals)
root/jobs/<id>/files/<fid>    uploaded files, opened by the provider
root/jobs/<id>/out/           pipeline outputs
root/jobs/<id>/flow.json      app data moyung does not keep (chat, run requests, layout)
"""

from __future__ import annotations

import re
import sqlite3
import time
import uuid
from contextlib import closing, contextmanager
from pathlib import Path
from typing import Any

from moyung.state import FileStore, Job, StateError
from moyung.tools import JobTools

from moyung_flow import jsonfast
from moyung_flow.cache import DisplayCache

JOB_ID = re.compile(r"[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?")
SAFE_NAME = re.compile(r"[^A-Za-z0-9._ ()-]")
TABLE_EXTENSIONS = (".xlsx", ".xlsm", ".csv", ".tsv", ".parquet", ".json", ".jsonl")
MAX_STEM = 100


class WorkspaceBusy(Exception):
    pass


class WorkspaceError(Exception):
    pass


class UploadError(ValueError):
    """A file the workspace will not store: the person can fix it (rename, convert)."""


def upload_name(filename: str) -> str:
    """The one rule for an uploaded file's stored name, used by the upload API and the watch
    folder alike: a table format moyung reads, path parts and odd characters dropped, the stem
    cut to `MAX_STEM` so the name fits every filesystem. The extension is kept: moyung picks
    the reader by it."""
    name = SAFE_NAME.sub("_", Path(filename.replace("\\", "/")).name).strip()
    stem, dot, ext = name.rpartition(".")
    if not dot or f".{ext.lower()}" not in TABLE_EXTENSIONS:
        raise UploadError(
            f"{filename!r} is not a table file; use one of {', '.join(TABLE_EXTENSIONS)}"
        )
    return f"{(stem.strip() or 'file')[:MAX_STEM]}.{ext.lower()}"


class DirProvider:
    """moyung FileProvider: a file id is the name of a file in one directory."""

    def __init__(self, directory: Path) -> None:
        self.dir = directory

    def open(self, file_id: str) -> Path:
        path = (self.dir / file_id).resolve()
        if path.parent != self.dir.resolve() or not path.is_file():
            raise StateError(f"no uploaded file {file_id!r}")
        return path


class Workspace:
    def __init__(self, root: str | Path) -> None:
        self.root = Path(root)
        self.store = FileStore(self.root / "state")
        (self.root / "state").mkdir(parents=True, exist_ok=True)
        (self.root / "jobs").mkdir(parents=True, exist_ok=True)
        self.cache = DisplayCache(self.root / "state", self.root / "jobs")

    def job_dir(self, job_id: str) -> Path:
        if not JOB_ID.fullmatch(job_id):
            raise WorkspaceError(
                f"bad job id {job_id!r}: use 1-64 lowercase letters, digits, '-' or '_'"
            )
        return self.root / "jobs" / job_id

    def create(self, job_id: str, title: str = "") -> dict:
        d = self.job_dir(job_id)
        if d.exists():
            raise WorkspaceError(f"job {job_id!r} already exists")
        (d / "files").mkdir(parents=True)
        (d / "out").mkdir()
        self.write_meta(job_id, {"title": title or job_id, "chat": [], "run_requests": []})
        Job.open(job_id, self.store).update(lambda s: s)
        return {"id": job_id, "title": title or job_id}

    def job_ids(self) -> list[str]:
        return [
            d.name
            for d in sorted((self.root / "jobs").iterdir())
            if d.is_dir() and JOB_ID.fullmatch(d.name)
        ]

    def list(self) -> list[dict]:
        return [{"id": j, "title": self.read_meta(j).get("title", j)} for j in self.job_ids()]

    def exists(self, job_id: str) -> bool:
        return self.job_dir(job_id).is_dir()

    def tools(self, job_id: str) -> JobTools:
        if not self.exists(job_id):
            raise WorkspaceError(f"no job {job_id!r}")
        d = self.job_dir(job_id)
        return JobTools(Job.open(job_id, self.store), DirProvider(d / "files"), d / "out")

    def save_upload(self, job_id: str, filename: str, data: bytes) -> str:
        """Store the bytes under a fresh id and return it. The name follows `upload_name`;
        a file that is not a table raises UploadError and nothing is written."""
        file_id = f"{uuid.uuid4().hex[:8]}-{upload_name(filename)}"
        (self.job_dir(job_id) / "files" / file_id).write_bytes(data)
        self.cache.invalidate(job_id)
        return file_id

    def read_meta(self, job_id: str) -> dict[str, Any]:
        path = self.job_dir(job_id) / "flow.json"
        if not path.exists():
            return {"chat": [], "run_requests": []}
        return jsonfast.loads(path.read_bytes())

    def write_meta(self, job_id: str, meta: dict[str, Any]) -> None:
        path = self.job_dir(job_id) / "flow.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(jsonfast.dumps_indented(meta), encoding="utf-8")
        for attempt in range(10):
            try:
                tmp.replace(path)
                return
            except PermissionError:
                if attempt == 9:
                    raise
                time.sleep(0.01)

    @contextmanager
    def exclusive(self, job_id: str, scope: str):
        path = self.job_dir(job_id) / f".{scope}.sqlite3"
        reserve_run = scope == "run"
        with closing(
            sqlite3.connect(
                path, timeout=0 if reserve_run else 15, check_same_thread=not reserve_run
            )
        ) as connection:
            try:
                connection.execute("BEGIN IMMEDIATE")
            except sqlite3.OperationalError as exc:
                if exc.sqlite_errorcode not in (sqlite3.SQLITE_BUSY, sqlite3.SQLITE_LOCKED):
                    raise
                raise WorkspaceBusy from exc
            yield

    def update_meta(self, job_id: str, fn: Any) -> dict[str, Any]:
        with self.exclusive(job_id, "metadata"):
            meta = fn(self.read_meta(job_id))
            self.write_meta(job_id, meta)
            return meta
