"""Sends an output to a warehouse off the request thread, one at a time per job. A send only starts
from a person's click (see api.py): no model, folder watch or finished run can start one.

What was approved is asked twice, both times from moyung itself: before the thread starts, so a
refusal is an answer to the click, and again once the target table is known, right before anything
is uploaded. The outcome is recorded either way.
"""

from __future__ import annotations

import logging
import tempfile
import threading
import time
from collections.abc import Callable
from contextlib import ExitStack
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from moyung.load import Where

from moyung_flow import warehouse
from moyung_flow.warehouse import SendError
from moyung_flow.workspace import Workspace, WorkspaceBusy

log = logging.getLogger("moyung_flow.sending")


class Refused(Exception):
    """moyung does not allow this send; the text is its own."""


class Occupied(Exception):
    """A run or another send of this job is going on."""


class Sender:
    def __init__(
        self,
        ws: Workspace,
        settled: Callable[[str], None],
        moved: Callable[[str], None],
        opener: warehouse.Connect | None = None,
    ) -> None:
        """`moved` hears that a send entered another phase; `settled` that it is over and the job
        is free. `opener` replaces the real drivers in tests."""
        self.ws = ws
        self._settled, self._moved = settled, moved
        self._opener = opener or warehouse.connect
        self._bundled = opener is not None
        self._lock = threading.Lock()
        self._testing = threading.Lock()
        self._now: dict[str, dict[str, Any]] = {}

    def platforms(self) -> list[dict[str, Any]]:
        return warehouse.status(has_driver=(lambda _: True) if self._bundled else None)

    def now(self, job_id: str) -> dict[str, Any] | None:
        """The send that is going on, for the job's page."""
        with self._lock:
            at = self._now.get(job_id)
            return dict(at) if at else None

    def _ready(self, platform: str) -> dict[str, Any]:
        p = next((p for p in self.platforms() if p["platform"] == platform), None)
        if p is None:
            raise SendError(f"Pengiriman langsung ke {platform} belum didukung.")
        if p["missing"]:
            raise SendError(f"Belum diisi di .env: {', '.join(p['missing'])}.")
        if not p["driver"]:
            raise SendError(f"Driver {p['name']} belum terpasang. Jalankan: {p['install']}")
        return p

    def test(self, platform: str, address: dict[str, str]) -> dict[str, Any]:
        p = self._ready(platform)
        given = {k: address.get(k, "").strip() or v for k, v in p["address"].items()}
        if not self._testing.acquire(blocking=False):
            raise Occupied("Tes koneksi lain masih berjalan.")
        try:
            with tempfile.TemporaryDirectory(prefix="moyung-test-") as tmp:
                return warehouse.test_connection(platform, given, Path(tmp), opener=self._opener)
        finally:
            self._testing.release()

    def start(self, job_id: str, platform: str, output: str, address: dict[str, str]) -> None:
        p = self._ready(platform)
        at = {k: address.get(k, "").strip() or v for k, v in p["address"].items()}
        with self._lock:
            if job_id in self._now:
                raise Occupied("Pengiriman lain dari proyek ini masih berjalan.")
            self._now[job_id] = {
                "output": output,
                "platform": platform,
                "phase": "check",
                "at": datetime.now(UTC).isoformat(timespec="seconds"),
            }
        hold = ExitStack()
        hold.callback(self._forget, job_id)
        try:
            # The lock a run takes: the file must stay what was approved until it is on its way.
            hold.enter_context(self.ws.exclusive(job_id, "run"))
            job = self._prepare(job_id, platform, output, at)
            threading.Thread(
                target=self._work, args=(job_id, job, at, hold), daemon=True, name="send"
            ).start()
        except WorkspaceBusy:
            hold.close()
            raise Occupied("Pipeline sedang berjalan. Tunggu sampai selesai.") from None
        except BaseException:
            hold.close()
            raise

    def _forget(self, job_id: str) -> None:
        with self._lock:
            self._now.pop(job_id, None)

    def _plan(self, job_id: str, job: warehouse.Job, at: dict[str, str], columns: list[str]) -> Any:
        tools = self.ws.tools(job_id)
        got = tools.plan_load(
            job.platform, job.output, at["database"], at["schema"], at["stage"], columns
        )
        if "error" in got:
            raise Refused(str(got["error"]))
        return tools

    def _prepare(
        self, job_id: str, platform: str, output: str, at: dict[str, str]
    ) -> warehouse.Job:
        blank = warehouse.Job(
            platform=platform,
            output=output,
            table="",
            mode="",
            keys=[],
            where=Where(database=at["database"], schema_name=at["schema"], stage=at["stage"]),
            file=Path(),
            sha256="",
            run="",
            sent_at=datetime.now(UTC).strftime("%Y%m%dT%H%M%S"),
            folder=Path(),
        )
        tools = self._plan(job_id, blank, at, [])
        s = tools.job.state
        load = s.history.current.spec.outputs[output].load
        stat = next(o for o in s.last_run.outputs if o.name == output)
        blank.table, blank.mode, blank.keys = load.table, load.mode, list(load.keys)
        blank.file, blank.sha256 = Path(tools._abs(stat.path)), stat.sha256
        blank.run = f"{s.last_run.ref}_{s.runs[-1].at}"
        warehouse.need_address(blank)
        warehouse.need_size(blank)
        return blank

    def _work(self, job_id: str, job: warehouse.Job, at: dict[str, str], hold: ExitStack) -> None:
        t0 = time.perf_counter()

        def say(phase: str) -> None:
            with self._lock:
                self._now[job_id]["phase"] = phase
            self._moved(job_id)

        def recheck(columns: list[str]) -> None:
            try:
                self._plan(job_id, job, at, columns)
            except Refused as e:
                raise SendError(str(e)) from None

        try:
            with hold:
                rows, note, status = 0, "", "failed"
                try:
                    with tempfile.TemporaryDirectory(
                        prefix="moyung-send-", ignore_cleanup_errors=True
                    ) as tmp:
                        job.folder = Path(tmp)
                        sent = warehouse.send(job, recheck, say, opener=self._opener)
                    rows, status = sent.rows, "ok"
                    if sent.again:
                        note = "File ini sudah pernah masuk, jadi tidak ditambahkan lagi."
                except Exception as e:  # noqa: BLE001 - whatever it was, the person must hear of it
                    bad = warehouse.explain(e)
                    # moyung keeps a note as one line; the page splits it at the bars again.
                    note = " | ".join(x.strip() for x in bad.text.splitlines() if x.strip())
                    log.warning("load.failed", extra={"job_id": job_id, "detail": bad.detail})
                self._record(job_id, job, at, status, rows, note)
                log.info(
                    "load.finished",
                    extra={
                        "job_id": job_id,
                        "outcome": status,
                        "platform": job.platform,
                        "seconds": round(time.perf_counter() - t0, 3),
                    },
                )
        finally:
            self._settled(job_id)

    def _record(
        self, job_id: str, job: warehouse.Job, at: dict[str, str], status: str, rows: int, note: str
    ) -> None:
        """moyung records a result under the plan made last. The co-pilot may have planned another
        output meanwhile, so a refusal is answered by planning this one again."""
        tools = self.ws.tools(job_id)
        for again in (True, False):
            planned = tools.job.state.planned
            if planned and (planned.output, planned.platform) == (job.output, job.platform):
                got = tools.record_load(job.output, status, rows, note)
                if "error" not in got:
                    return
            if again:
                try:
                    tools = self._plan(job_id, job, at, [])
                except Refused:
                    break
        log.error("load.not_recorded", extra={"job_id": job_id, "outcome": status, "rows": rows})
