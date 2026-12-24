"""Sends an output to a warehouse: the host's half of moyung's load plan.

moyung writes the plan (the SQL of every step) and holds the approvals; it never connects. This
module holds the connection, runs the steps in order, undoes what it can when one fails, and
reports how many rows really arrived. A send only starts from a person's click (see api.py).

Credentials come from the environment (.env) and stay in this module: they are never part of an
answer, a log line, a saved state or a prompt, and `scrub` takes them out of driver errors.

Two facts of the platforms shape this code:
- Databricks COPY INTO skips a file it has loaded before *even if its contents changed*, and moyung
  names the file after the output. So every run gets a file name of its own.
- The same run sent twice in append mode is skipped by both platforms. That is what makes a retry
  after a lost connection safe, so an append keeps one name per run on purpose.
"""

from __future__ import annotations

import importlib.util
import logging
import os
import re
import shutil
import socket
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.request import getproxies

from moyung.engine import sha256_file
from moyung.load import LoadPlan, Where, file_columns, plan_load, profile
from moyung.nodes.base import Column

log = logging.getLogger("moyung_flow.warehouse")


class SendError(Exception):
    """Why a send or a test stopped, in words for the person; `detail` is the driver's own text."""

    def __init__(self, text: str, detail: str = "") -> None:
        super().__init__(text)
        self.text = text
        self.detail = detail


# ---------------------------------------------------------------- settings


@dataclass(frozen=True, slots=True)
class Setting:
    env: str
    what: str
    example: str = ""
    secret: bool = False
    optional: bool = False
    """Filled in per project when it is not set here."""


@dataclass(frozen=True, slots=True)
class Platform:
    key: str
    name: str
    module: str
    extra: str
    login: tuple[Setting, ...]
    address: tuple[Setting, Setting, Setting]
    proven: bool = False
    """A send to a real account has been seen to work, not only one to the stand-in of the tests."""


PLATFORMS: dict[str, Platform] = {
    p.key: p
    for p in (
        Platform(
            "databricks",
            "Databricks",
            "databricks.sql",
            "databricks",
            (
                Setting(
                    "DATABRICKS_SERVER_HOSTNAME",
                    "Server hostname",
                    "dbc-a1b2c3d4-e5f6.cloud.databricks.com",
                ),
                Setting("DATABRICKS_HTTP_PATH", "HTTP path", "/sql/1.0/warehouses/a1b2c3d4e5f6"),
                Setting("DATABRICKS_TOKEN", "Access token", secret=True),
            ),
            (
                Setting("DATABRICKS_CATALOG", "Catalog", "workspace", optional=True),
                Setting("DATABRICKS_SCHEMA", "Schema", "default", optional=True),
                Setting(
                    "DATABRICKS_VOLUME",
                    "Volume",
                    "/Volumes/workspace/default/moyung",
                    optional=True,
                ),
            ),
        ),
        Platform(
            "snowflake",
            "Snowflake",
            "snowflake.connector",
            "snowflake",
            (
                Setting("SNOWFLAKE_ACCOUNT", "Account", "orgsaya-akun123"),
                Setting("SNOWFLAKE_USER", "User", "MOYUNG"),
                Setting("SNOWFLAKE_PASSWORD", "Password atau access token", secret=True),
                Setting("SNOWFLAKE_WAREHOUSE", "Warehouse", "COMPUTE_WH"),
                Setting("SNOWFLAKE_ROLE", "Role", "SYSADMIN", optional=True),
            ),
            (
                Setting("SNOWFLAKE_DATABASE", "Database", "ANALYTICS", optional=True),
                Setting("SNOWFLAKE_SCHEMA", "Schema", "SALES", optional=True),
                Setting("SNOWFLAKE_STAGE", "Stage", "@ANALYTICS.SALES.MOYUNG", optional=True),
            ),
        ),
    )
}


def _has_driver(module: str) -> bool:
    try:
        return importlib.util.find_spec(module) is not None
    except ModuleNotFoundError:
        return False


def status(
    env: Mapping[str, str] | None = None, has_driver: Callable[[str], bool] | None = None
) -> list[dict[str, Any]]:
    """What each platform still needs before it can be used. No value of a secret is in it."""
    env = os.environ if env is None else env
    out = []
    for p in PLATFORMS.values():
        missing = [s.env for s in p.login if not s.optional and not env.get(s.env)]
        driver = (has_driver or _has_driver)(p.module)
        out.append(
            {
                "platform": p.key,
                "name": p.name,
                "ready": driver and not missing,
                "driver": driver,
                "proven": p.proven,
                "install": f"uv sync --extra {p.extra}",
                "missing": missing,
                "settings": [
                    {
                        "env": s.env,
                        "what": s.what,
                        "example": s.example,
                        "secret": s.secret,
                        "optional": s.optional,
                        "set": bool(env.get(s.env)),
                    }
                    for s in (*p.login, *p.address)
                ],
                "address": {
                    k: env.get(s.env, "")
                    for k, s in zip(("database", "schema", "stage"), p.address, strict=True)
                },
            }
        )
    return out


def scrub(text: str, env: Mapping[str, str] | None = None) -> str:
    """Takes every secret of every platform out of a text, whatever a driver put in it."""
    env = os.environ if env is None else env
    for p in PLATFORMS.values():
        for s in p.login:
            value = env.get(s.env, "").strip()
            if s.secret and len(value) > 4:
                text = text.replace(value, "<rahasia>")
    return text


# ---------------------------------------------------------------- connection


class Link:
    """One open DB-API connection. Rows come back as dicts with lower-case keys."""

    def __init__(self, con: Any) -> None:
        self.con = con

    def run(self, sql: str) -> list[dict[str, Any]]:
        cur = self.con.cursor()
        try:
            cur.execute(sql)
            if not cur.description:
                return []
            names = [str(d[0]).lower() for d in cur.description]
            return [dict(zip(names, row, strict=True)) for row in cur.fetchall()]
        finally:
            cur.close()

    def close(self) -> None:
        try:
            self.con.close()
        except Exception:  # noqa: BLE001 - the work is done; a failed goodbye changes nothing
            log.warning("warehouse.close_failed")


def _connect_databricks(env: Mapping[str, str], folder: Path) -> Any:
    from databricks import sql

    host = re.sub(r"^https?://|/.*$", "", env["DATABRICKS_SERVER_HOSTNAME"].strip())
    # The driver asks a name that does not exist again and again for minutes. Behind a proxy only
    # the proxy may be able to look it up.
    if not getproxies().get("https"):
        socket.getaddrinfo(host, 443)
    return sql.connect(
        server_hostname=host,
        http_path=env["DATABRICKS_HTTP_PATH"].strip(),
        access_token=env["DATABRICKS_TOKEN"].strip(),
        # The only folder a PUT may read from: it holds the one file being sent. The driver compares
        # the paths as text, so a short Windows name (GGNPG~1) has to be spelled out here too.
        staging_allowed_local_path=str(folder.resolve()),
        # Long enough for a sleeping warehouse to wake up; the driver's own limit is 15 minutes.
        _retry_stop_after_attempts_duration=300.0,
    )


def _connect_snowflake(env: Mapping[str, str], folder: Path) -> Any:
    import snowflake.connector

    return snowflake.connector.connect(
        account=env["SNOWFLAKE_ACCOUNT"].strip(),
        user=env["SNOWFLAKE_USER"].strip(),
        password=env["SNOWFLAKE_PASSWORD"].strip(),
        warehouse=env["SNOWFLAKE_WAREHOUSE"].strip(),
        role=env.get("SNOWFLAKE_ROLE", "").strip() or None,
        login_timeout=30,
        autocommit=True,
    )


Connect = Callable[[str, Mapping[str, str], Path], Any]


def connect(platform: str, env: Mapping[str, str], folder: Path) -> Any:
    """Opens the real driver. `folder` is the only place files may be sent from."""
    return {"databricks": _connect_databricks, "snowflake": _connect_snowflake}[platform](
        env, folder
    )


_KNOWN: tuple[tuple[str, str], ...] = (
    (
        r"required scopes?|insufficient.?scope",
        "Izin token-nya kurang. Buat token baru dengan scope sql, Full access (bukan BI Tools).",
    ),
    (
        r"404 - not_found",
        "Alamat warehouse-nya tidak ditemukan. Periksa DATABRICKS_HTTP_PATH di .env.",
    ),
    (
        r"failed to login: invalid snowflake response.*404",
        "Akun Snowflake-nya tidak ditemukan. Periksa SNOWFLAKE_ACCOUNT di .env.",
    ),
    (
        (
            r"invalid access token|incorrect username or password|authentication.{0,20}(fail|error)"
            r"|failed to authenticate|unauthorized|\b401\b|programmatic access token is invalid"
            r"|\b390\d{3}\b"
        ),
        "Login ditolak. Periksa token atau password di .env, mungkin sudah kedaluwarsa.",
    ),
    (
        (
            r"getaddrinfo|name or service not known|failed to resolve|nodename nor servname"
            r"|max retries exceeded|connection refused|\b290\d{3}\b|250001.*could not connect"
        ),
        "Servernya tidak bisa dihubungi. Periksa alamat server di .env dan koneksi internet.",
    ),
    (
        (
            r"quota.{0,40}exceed|exceed.{0,40}(quota|limit)|resource_exhausted|warehouse.*suspended"
            r"|no active warehouse"
        ),
        "Warehouse sedang tidak bisa dipakai: kuotanya habis atau sedang berhenti.",
    ),
    (
        (
            r"insufficient.?privileges|insufficient_permissions|permission.?denied"
            r"|does not have.*(privilege|permission)|not authorized to|\b403\b"
        ),
        "Akun ini tidak punya izin untuk melakukannya. Minta izin menulis ke schema dan stage-nya.",
    ),
    (
        (
            r"schema_not_found|no_such_catalog|catalog '.*' (was )?not found|schema '.*' does not exist"
            r"|database '.*' does not exist"
        ),
        "Catalog, database, atau schema tujuannya tidak ditemukan.",
    ),
    (
        (
            r"volume.*(does not exist|not found)|stage '.*' does not exist|no such.*volume"
            r"|volume_does_not_exist"
        ),
        "Tempat menaruh filenya (volume atau stage) tidak ditemukan.",
    ),
    (
        r"delta_merge_.*multiple_source_row|duplicate row detected during dml|\b100090\b",
        (
            "Ada baris dengan kunci yang sama lebih dari sekali di file ini, jadi tidak bisa "
            "diperbarui. Buang baris gandanya dulu di Alur."
        ),
    ),
)


def explain(e: BaseException, env: Mapping[str, str] | None = None) -> SendError:
    """A driver's error in words. What is not recognised is shown as the driver wrote it."""
    if isinstance(e, SendError):
        return e
    detail = scrub(" ".join(str(e).split()), env)[:600]
    if isinstance(e, ImportError):
        return SendError("Driver-nya belum terpasang.", detail)
    low = detail.lower()
    for pattern, words in _KNOWN:
        if re.search(pattern, low):
            return SendError(words, detail)
    return SendError(detail[:300] or type(e).__name__, detail)


# ---------------------------------------------------------------- test


_LOGIN = {
    "databricks": "SELECT current_user() AS who",
    "snowflake": "SELECT CURRENT_USER() AS who",
}


def test_connection(
    platform: str,
    address: Mapping[str, str],
    folder: Path,
    env: Mapping[str, str] | None = None,
    opener: Connect = connect,
) -> dict[str, Any]:
    """Logs in, then looks at the schema and the place for files. Changes nothing."""
    env = os.environ if env is None else env
    p = PLATFORMS[platform]
    if missing := [s.env for s in p.login if not s.optional and not env.get(s.env)]:
        raise SendError(f"Belum diisi di .env: {', '.join(missing)}.")
    checks: list[dict[str, Any]] = []
    try:
        link = Link(opener(platform, env, folder))
    except Exception as e:  # noqa: BLE001 - every driver has its own error types
        raise explain(e, env) from None
    try:
        try:
            who = str((link.run(_LOGIN[platform]) or [{}])[0].get("who") or "")
        except Exception as e:  # noqa: BLE001
            raise explain(e, env) from None
        checks.append({"what": "login", "ok": True, "text": f"Masuk sebagai {who}"})
        prof = profile(platform)
        db, schema, stage = (address.get(k, "").strip() for k in ("database", "schema", "stage"))
        looks: list[tuple[str, str, str]] = []
        if db and schema:
            where = prof.path(db, schema)
            show = "SHOW TABLES IN" if platform == "databricks" else "SHOW TABLES IN SCHEMA"
            looks.append(("schema", f"{show} {where}", f"{db}.{schema} ditemukan"))
        if stage:
            looks.append(("stage", _list_sql(platform, stage), f"{stage} bisa dibaca"))
        for what, sql, good in looks:
            try:
                link.run(sql)
                checks.append({"what": what, "ok": True, "text": good})
            except Exception as e:  # noqa: BLE001
                bad = explain(e, env)
                checks.append({"what": what, "ok": False, "text": bad.text, "detail": bad.detail})
    finally:
        link.close()
    return {"ok": all(c["ok"] for c in checks), "checks": checks}


_STAGE = re.compile(r"@?[A-Za-z0-9_$./~%-]+")


def _safe_stage(stage: str) -> str:
    """A stage or volume path that can stand in SQL. moyung checks Snowflake's; Databricks' too."""
    clean = stage.strip().rstrip("/")
    if not _STAGE.fullmatch(clean) or any(x in clean for x in ("--", "//", "..")):
        raise SendError(
            "Lokasi file hanya boleh berisi huruf, angka, dan tanda _ $ . / ~ % -, tanpa // atau .."
        )
    return clean


def _list_sql(platform: str, stage: str) -> str:
    clean = _safe_stage(stage)
    return f"LIST '{clean}' LIMIT 1" if platform == "databricks" else f"LIST {clean}/__moyung__"


# ---------------------------------------------------------------- send


@dataclass(slots=True)
class Job:
    """One output on its way to one table."""

    platform: str
    output: str
    table: str
    mode: str
    keys: list[str]
    where: Where
    file: Path
    sha256: str
    run: str
    """Names the run the file came from; part of the file's name."""
    sent_at: str
    folder: Path
    rows: int = 0
    phases: list[str] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class Sent:
    rows: int
    """Rows of the file that are in the table now."""
    again: bool = False
    """The platform had this very file already, so nothing was added."""


def remote_name(job: Job) -> str:
    """An append keeps one name per run, so a retry is skipped instead of doubled. The other modes
    replace what is there, so each send is loaded whatever came before it."""
    stem = re.sub(r"[^A-Za-z0-9_]+", "_", job.output).strip("_") or "output"
    when = job.run if job.mode == "append" else f"{job.run}_{job.sent_at}"
    return f"{stem}__{re.sub(r'[^A-Za-z0-9_]+', '', when)}_{job.sha256[:8]}.parquet"


def _missing_table(e: BaseException) -> bool:
    text = str(e).lower()
    return getattr(e, "errno", None) == 2003 or "table_or_view_not_found" in text


def describe(link: Link, platform: str, fq: str) -> list[Column] | None:
    """The target table's columns, or None when there is no such table yet."""
    try:
        rows = link.run(f"DESCRIBE TABLE {fq}")
    except Exception as e:
        if _missing_table(e):
            return None
        raise
    out: list[Column] = []
    for r in rows:
        name = str(r.get("col_name") if platform == "databricks" else r.get("name") or "")
        kind = str(r.get("data_type") if platform == "databricks" else r.get("type") or "")
        # Databricks lists partition and other details after the columns, from an empty line on.
        if not name or name == "None" or name.startswith("#"):
            break
        out.append(Column(name, kind))
    return out


def _count(link: Link, fq: str) -> int:
    return int(link.run(f"SELECT COUNT(*) AS n FROM {fq}")[0]["n"])


def _loaded(rows: list[dict[str, Any]]) -> int | None:
    """Rows a COPY says it added; None when its answer does not say."""
    if any("rows_loaded" in r for r in rows):
        return sum(int(r.get("rows_loaded") or 0) for r in rows)
    for key in ("num_inserted_rows", "num_affected_rows"):
        if rows and rows[0].get(key) is not None:
            return int(rows[0][key])
    if rows and "0 files processed" in str(rows[0].get("status", "")).lower():
        return 0
    return None


MAX_BYTES = {"databricks": 2 * 1024**3}
"""Databricks' driver reads the whole file into memory to upload it."""


def need_size(job: Job) -> None:
    most, size = MAX_BYTES.get(job.platform), job.file.stat().st_size
    if most and size > most:
        raise SendError(
            f"File ini {size / 1024**3:.1f} GB. Lewat sini paling besar {most // 1024**3} GB. "
            "Pilih Buat SQL saja, lalu unggah filenya sendiri."
        )


def need_address(job: Job) -> None:
    at = PLATFORMS[job.platform].address
    given = (job.where.database, job.where.schema_name, job.where.stage)
    # Snowflake has a stage of the user's own to fall back on; Databricks has nothing like it.
    needed = 3 if job.platform == "databricks" else 2
    empty = [s.what for s, v in list(zip(at, given, strict=True))[:needed] if not v.strip()]
    if empty:
        raise SendError(f"Tujuannya belum lengkap. Isi dulu: {', '.join(empty)}.")


def _upload_sql(job: Job, local: Path) -> str:
    """Databricks' plan leaves the upload to the host; its driver takes a PUT for it."""
    src = local.resolve().as_posix().replace("'", "''")
    return f"PUT '{src}' INTO '{_safe_stage(job.where.stage)}/{local.name}' OVERWRITE"


def send(
    job: Job,
    recheck: Callable[[list[str]], None],
    say: Callable[[str], None],
    env: Mapping[str, str] | None = None,
    opener: Connect = connect,
) -> Sent:
    """Loads the file and returns what arrived, or raises SendError with the table as it was, as far
    as the platform allows (the message says so when it does not).

    `recheck` gets the table's columns and must ask moyung for the plan again: it raises when an
    approval is gone, the file changed, or the table does not fit. `say` hears each phase begin.
    """
    env = os.environ if env is None else env
    need_address(job)
    need_size(job)
    local = job.folder / remote_name(job)
    shutil.copyfile(job.file, local)
    if sha256_file(local) != job.sha256:
        raise SendError("File hasilnya berubah saat akan dikirim. Jalankan ulang pipeline-nya.")
    cols, job.rows = file_columns(str(local))
    p = profile(job.platform)
    fq = p.path(job.where.database, job.where.schema_name, job.table)

    def phase(name: str) -> None:
        if not job.phases or job.phases[-1] != name:
            job.phases.append(name)
            say(name)

    link: Link | None = None
    try:
        phase("connect")
        link = Link(opener(job.platform, env, job.folder))
        phase("check")
        existing = describe(link, job.platform, fq)
        # moyung reads the last word as the type, so a type may not hold a space.
        recheck([f"{c.name} {c.type.replace(' ', '')}" for c in existing or []])
        plan = plan_load(
            job.platform,
            job.output,
            str(local.resolve()),
            job.table,
            job.mode,  # type: ignore[arg-type]
            job.keys,
            cols,
            job.where,
            tuple(existing) if existing else None,
        )
        try:
            return _run_plan(
                link,
                job,
                plan,
                local,
                existing is not None,
                phase,
                lambda: Link(opener(job.platform, env, job.folder)),
                env,
            )
        finally:
            _tidy(link, job, local)
    except SendError:
        raise
    except Exception as e:  # noqa: BLE001 - every driver has its own error types
        log.warning("warehouse.send_failed", extra={"platform": job.platform})
        raise explain(e, env) from None
    finally:
        if link is not None:
            link.close()
        local.unlink(missing_ok=True)


def _run_plan(
    link: Link,
    job: Job,
    plan: LoadPlan,
    local: Path,
    existed: bool,
    phase: Callable[[str], None],
    reopen: Callable[[], Link],
    env: Mapping[str, str],
) -> Sent:
    p = profile(job.platform)
    at = (job.where.database, job.where.schema_name)
    fq = p.path(*at, job.table)
    # A merge fills a scratch table first; the other modes copy into the table itself.
    filled = p.path(*at, f"{job.table}__load") if job.mode == "merge" else fq
    if existed and job.mode == "append" and _had_it(link, job, fq, local.name):
        return Sent(job.rows, again=True)
    before = _count(link, fq) if existed and job.mode == "append" else 0
    # The step that throws the old rows away before the new ones are in.
    rebuild = f"CREATE OR REPLACE TABLE {fq} (" if existed else None
    version = None
    if job.platform == "databricks" and any(
        rebuild and s.sql.startswith(rebuild) for s in plan.steps
    ):
        version = _version(link, fq)
    rebuilt = False
    added: int | None = None
    try:
        for step in plan.steps:
            phase("copy" if step.sql in ("BEGIN", "COMMIT") else step.kind)
            sql = step.sql or _upload_sql(job, local)
            risky = rebuild is not None and sql.startswith(rebuild)
            # Restoring a version twice does no harm, so an unclear answer counts as rebuilt there.
            rebuilt = rebuilt or (risky and version is not None)
            rows = link.run(sql)
            rebuilt = rebuilt or risky
            if step.kind == "copy" and sql.startswith("COPY INTO"):
                added = _loaded(rows)
                if added is None:
                    added = _count(link, filled) - before
                if job.mode == "append" and added == 0 and job.rows > 0:
                    return Sent(job.rows, again=True)
                # Before the COMMIT or the MERGE: the old rows are still what people see.
                if added != job.rows:
                    raise SendError(
                        f"Yang masuk {added} baris, padahal filenya berisi {job.rows} baris."
                        + (" Baris itu sudah ada di tabel." if job.mode == "append" else ""),
                        f"platform {job.platform}, tabel {fq}",
                    )
        if job.mode == "replace":
            phase("count")
            if (now := _count(link, fq)) != job.rows:
                raise SendError(
                    f"Tabelnya sekarang berisi {now} baris, padahal filenya {job.rows} baris."
                )
        return Sent(job.rows)
    except Exception as e:
        _undo(link, job, plan, fq, version, rebuilt, explain(e, env), reopen)
        raise


def _had_it(link: Link, job: Job, fq: str, name: str) -> bool:
    """Snowflake may take a file that was uploaded again for a new one, because an upload is
    encrypted afresh each time. Its history of loads knows the name. Databricks goes by the name."""
    if job.platform != "snowflake":
        return False
    db = profile("snowflake").path(job.where.database)
    table = fq.replace("'", "''")
    try:
        rows = link.run(
            f"SELECT COUNT(*) AS n FROM TABLE({db}.INFORMATION_SCHEMA.COPY_HISTORY("
            f"TABLE_NAME => '{table}', START_TIME => DATEADD(day, -13, CURRENT_TIMESTAMP()))) "
            f"WHERE ENDSWITH(FILE_NAME, '{name}') AND STATUS = 'Loaded'"
        )
        return bool(rows) and int(rows[0]["n"]) > 0
    except Exception:  # noqa: BLE001 - COPY INTO has a check of its own; this one is the second
        log.warning("warehouse.history_unreadable")
        return False


def _version(link: Link, fq: str) -> int:
    """The version to go back to. Without one, a failed replace would lose the old rows for good."""
    try:
        return int(link.run(f"DESCRIBE HISTORY {fq} LIMIT 1")[0]["version"])
    except Exception as e:  # noqa: BLE001
        raise SendError(
            "Riwayat tabel tujuan tidak bisa dibaca, jadi isi lamanya tidak bisa dikembalikan kalau "
            "pengiriman gagal. Tabelnya belum diubah.",
            scrub(str(e))[:300],
        ) from None


def _undo(
    link: Link,
    job: Job,
    plan: LoadPlan,
    fq: str,
    version: int | None,
    rebuilt: bool,
    why: SendError,
    reopen: Callable[[], Link],
) -> None:
    """Puts the table back as far as the platform allows. Raises when the old rows are not back."""

    def quietly(on: Link, *sqls: str) -> bool:
        try:
            for sql in sqls:
                on.run(sql)
            return True
        except Exception:  # noqa: BLE001 - the first error is the one to report
            log.warning("warehouse.undo_failed", extra={"platform": plan.platform})
            return False

    if any(s.sql == "BEGIN" for s in plan.steps):
        quietly(link, "ROLLBACK")
    for s in plan.steps:
        if s.kind == "cleanup":
            quietly(link, s.sql)
    if not rebuilt:
        return
    if version is not None:
        back = [f"RESTORE TABLE {fq} TO VERSION AS OF {version}"]
    else:
        aside = profile(job.platform).path(
            job.where.database, job.where.schema_name, f"{job.table}__failed_{job.sha256[:8]}"
        )
        back = [f"ALTER TABLE {fq} RENAME TO {aside}", f"UNDROP TABLE {fq}"]
    if quietly(link, *back):
        return
    # The likely reason to be here is a lost connection; a new one can still put things right.
    try:
        fresh = reopen()
    except Exception:  # noqa: BLE001
        fresh = None
    if fresh is not None:
        try:
            if quietly(fresh, *back):
                return
        finally:
            fresh.close()
    raise SendError(
        f"{why.text} Isi tabel yang lama juga belum bisa dikembalikan otomatis. Jalankan sendiri: "
        f"{'; '.join(back)}",
        why.detail,
    ) from None


def _tidy(link: Link, job: Job, local: Path) -> None:
    """The uploaded file has done its work. Leaving it there costs storage, not correctness."""
    try:
        at = f"{_safe_stage(job.where.stage)}/{local.name}" if job.where.stage else ""
        if job.platform == "databricks":
            link.run(f"REMOVE '{at}'")
        else:
            link.run(f"REMOVE {at or '@~/' + local.name}")
    except Exception:  # noqa: BLE001
        log.warning("warehouse.tidy_failed", extra={"platform": job.platform})
