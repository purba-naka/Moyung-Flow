"""Sending to a warehouse, against one that lives in memory (fake_warehouse.py)."""

from __future__ import annotations

from pathlib import Path

import duckdb
import pytest
from fake_warehouse import FakeWarehouse
from moyung.engine import sha256_file
from moyung.load import Where

from moyung_flow import warehouse as wh

TOKEN = "dapi-super-secret-123"
ENV = {
    "DATABRICKS_SERVER_HOSTNAME": "https://dbc-1.cloud.databricks.com/",
    "DATABRICKS_HTTP_PATH": "/sql/1.0/warehouses/abc",
    "DATABRICKS_TOKEN": TOKEN,
    "SNOWFLAKE_ACCOUNT": "org-acc",
    "SNOWFLAKE_USER": "MOYUNG",
    "SNOWFLAKE_PASSWORD": "snow-pass-456",
    "SNOWFLAKE_WAREHOUSE": "COMPUTE_WH",
}
PLACES = {
    "databricks": Where(database="ws", schema_name="s", stage="/Volumes/ws/s/moyung"),
    "snowflake": Where(database="DB", schema_name="S", stage="@DB.S.MOYUNG"),
}
FULL = {"databricks": "ws.s.sales", "snowflake": "DB.S.sales"}
COLS = {
    "databricks": [("id", "BIGINT"), ("qty", "BIGINT")],
    "snowflake": [("id", "NUMBER(19,0)"), ("qty", "NUMBER(19,0)")],
}
BOTH = pytest.mark.parametrize("platform", ["databricks", "snowflake"])


def parquet(path: Path, rows: list[tuple[int, int]], more: str = "") -> Path:
    values = ", ".join(f"({a}, {b})" for a, b in rows)
    duckdb.connect().execute(
        f"COPY (SELECT id::BIGINT AS id, qty::BIGINT AS qty{more} FROM (VALUES {values}) "
        f"t(id, qty)) TO '{path.as_posix()}' (FORMAT PARQUET)"
    )
    return path


def job(tmp_path: Path, platform="databricks", mode="append", rows=((1, 10), (2, 20)), **over):
    file = parquet(tmp_path / "out.parquet", list(rows), over.pop("more", ""))
    folder = tmp_path / "send"
    folder.mkdir(exist_ok=True)
    given = {
        "platform": platform, "output": "sales", "table": "sales", "mode": mode,
        "keys": ["id"] if mode == "merge" else [], "where": PLACES[platform], "file": file,
        "sha256": sha256_file(file), "run": "v3_20261224T101500", "sent_at": "20261224T110000",
        "folder": folder,
    }  # fmt: skip
    return wh.Job(**{**given, **over})


def go(w: FakeWarehouse, j: wh.Job, recheck=lambda cols: None):
    said: list[str] = []
    return wh.send(j, recheck, said.append, ENV, w.connect), said


def stocked(platform: str, rows=((1, 1), (9, 9))) -> FakeWarehouse:
    w = FakeWarehouse(platform)
    w.put(FULL[platform], COLS[platform], [{"id": a, "qty": b} for a, b in rows])
    return w


def held(w: FakeWarehouse) -> list[tuple[int, int]]:
    return sorted((r["id"], r["qty"]) for r in w.rows(FULL[w.platform]))


# ---------------------------------------------------------------- the three modes


@BOTH
@pytest.mark.parametrize(
    ("mode", "want"),
    [
        ("append", [(1, 1), (1, 10), (2, 20), (9, 9)]),
        ("replace", [(1, 10), (2, 20)]),
        ("merge", [(1, 10), (2, 20), (9, 9)]),
    ],
)
def test_each_mode_leaves_the_right_rows_and_nothing_behind(tmp_path, platform, mode, want):
    w = stocked(platform)
    sent, said = go(w, job(tmp_path, platform, mode))
    assert (sent.rows, sent.again) == (2, False)
    assert held(w) == want
    assert set(w.tables) == {FULL[platform]}, "a scratch table was left behind"
    assert w.files == {}, "the uploaded file was left behind"
    assert list((tmp_path / "send").iterdir()) == []
    assert said[:2] == ["connect", "check"]


@BOTH
@pytest.mark.parametrize("mode", ["append", "replace", "merge"])
def test_a_table_that_does_not_exist_yet_is_made(tmp_path, platform, mode):
    w = FakeWarehouse(platform)
    seen = []
    sent, _ = go(w, job(tmp_path, platform, mode), seen.append)
    assert sent.rows == 2
    assert held(w) == [(1, 10), (2, 20)]
    assert seen == [[]]


@BOTH
def test_append_of_the_same_run_twice_does_not_double_the_rows(tmp_path, platform):
    w = stocked(platform)
    go(w, job(tmp_path, platform))
    sent, _ = go(w, job(tmp_path, platform, sent_at="20261224T120000"))
    assert sent.again
    assert held(w) == [(1, 1), (1, 10), (2, 20), (9, 9)]


@BOTH
def test_append_of_a_later_run_with_the_same_rows_is_added(tmp_path, platform):
    w = stocked(platform)
    go(w, job(tmp_path, platform))
    sent, _ = go(w, job(tmp_path, platform, run="v3_20270124T101500"))
    assert not sent.again
    assert len(held(w)) == 6


@BOTH
@pytest.mark.parametrize("mode", ["replace", "merge"])
def test_replace_and_merge_load_again_when_sent_again(tmp_path, platform, mode):
    w = FakeWarehouse(platform)
    go(w, job(tmp_path, platform, mode))
    w.rows(FULL[platform])[0]["qty"] = 999
    sent, _ = go(w, job(tmp_path, platform, mode, sent_at="20261224T120000"))
    assert not sent.again
    assert held(w) == [(1, 10), (2, 20)]


# ---------------------------------------------------------------- when it goes wrong


@BOTH
def test_append_whose_answer_got_lost_can_be_retried_safely(tmp_path, platform):
    w = stocked(platform)
    w.fault(r"^COPY INTO", "connection reset", dead=True, late=True)
    with pytest.raises(wh.SendError):
        go(w, job(tmp_path, platform))
    assert len(held(w)) == 4, "the rows did arrive"
    sent, _ = go(w, job(tmp_path, platform, sent_at="20261224T120000"))
    assert sent.again
    assert len(held(w)) == 4


@BOTH
@pytest.mark.parametrize("mode", ["append", "replace", "merge"])
@pytest.mark.parametrize("step", [r"^PUT", r"^COPY INTO"])
def test_a_failed_send_leaves_the_old_rows(tmp_path, platform, mode, step):
    w = stocked(platform)
    w.fault(step, "disk full")
    with pytest.raises(wh.SendError, match="disk full"):
        go(w, job(tmp_path, platform, mode))
    assert held(w) == [(1, 1), (9, 9)]
    assert set(w.tables) == {FULL[platform]}


def test_a_replace_that_loses_its_connection_is_put_right_over_a_new_one(tmp_path):
    w = stocked("databricks")
    w.fault(r"^COPY INTO", "connection reset", dead=True)
    with pytest.raises(wh.SendError, match="connection reset"):
        go(w, job(tmp_path, mode="replace"))
    assert held(w) == [(1, 1), (9, 9)]
    assert w.opened == 2


def test_when_the_old_rows_cannot_come_back_the_message_says_how_to_get_them(tmp_path):
    w = stocked("databricks")
    w.fault(r"^COPY INTO", "disk full")
    w.fault(r"^RESTORE", "not now", times=9)
    with pytest.raises(wh.SendError) as e:
        go(w, job(tmp_path, mode="replace"))
    assert "belum bisa dikembalikan" in e.value.text
    assert "RESTORE TABLE `ws`.`s`.`sales` TO VERSION AS OF 0" in e.value.text


def test_an_upload_that_fails_never_claims_the_table_was_harmed(tmp_path):
    w = stocked("databricks")
    w.fault(r"^PUT", "permission denied")
    w.fault(r"^RESTORE", "not now", times=9)
    with pytest.raises(wh.SendError) as e:
        go(w, job(tmp_path, mode="replace"))
    assert "dikembalikan" not in e.value.text
    assert "izin" in e.value.text
    assert not any(s.startswith("RESTORE") for s in w.log)


def test_replace_is_refused_while_there_is_no_way_back(tmp_path):
    w = stocked("databricks")
    w.fault(r"^DESCRIBE HISTORY", "no privilege")
    with pytest.raises(wh.SendError, match="Riwayat tabel tujuan"):
        go(w, job(tmp_path, mode="replace"))
    assert held(w) == [(1, 1), (9, 9)]
    assert not any(s.startswith(("PUT", "CREATE")) for s in w.log)


def test_snowflake_brings_the_table_back_when_its_shape_changed(tmp_path):
    w = stocked("snowflake")
    w.fault(r"^COPY INTO", "disk full")
    with pytest.raises(wh.SendError, match="disk full"):
        go(w, job(tmp_path, "snowflake", "replace", more=", 'x' AS note"))
    assert held(w) == [(1, 1), (9, 9)]
    assert w.tables["DB.S.sales"].columns == COLS["snowflake"]


@BOTH
@pytest.mark.parametrize("mode", ["replace", "merge"])
def test_too_few_rows_are_noticed_before_the_old_ones_are_touched(
    tmp_path, platform, mode, monkeypatch
):
    w = stocked(platform)
    monkeypatch.setattr(wh, "_loaded", lambda rows: 1)
    with pytest.raises(wh.SendError, match="Yang masuk 1 baris, padahal filenya berisi 2 baris"):
        go(w, job(tmp_path, platform, mode))
    assert held(w) == [(1, 1), (9, 9)]


@BOTH
@pytest.mark.parametrize("mode", ["append", "replace", "merge"])
def test_rows_are_counted_when_the_copy_does_not_say(tmp_path, platform, mode, monkeypatch):
    w = stocked(platform)
    monkeypatch.setattr(wh, "_loaded", lambda rows: None)
    assert go(w, job(tmp_path, platform, mode))[0].rows == 2


# ---------------------------------------------------------------- refusals


@BOTH
def test_the_recheck_decides_before_anything_is_uploaded(tmp_path, platform):
    w = stocked(platform)
    seen = []

    def refuse(cols):
        seen.append(cols)
        raise wh.SendError("Persetujuannya sudah dicabut.")

    with pytest.raises(wh.SendError, match="dicabut"):
        go(w, job(tmp_path, platform), refuse)
    assert seen == [[f"{n} {t}" for n, t in COLS[platform]]]
    assert not any(s.startswith(("PUT", "CREATE", "COPY")) for s in w.log)


@BOTH
def test_append_to_a_table_of_another_shape_is_refused(tmp_path, platform):
    w = stocked(platform)
    with pytest.raises(wh.SendError, match="does not fit"):
        go(w, job(tmp_path, platform, more=", 'x' AS note"))
    assert held(w) == [(1, 1), (9, 9)]


def test_a_file_that_changed_is_not_sent(tmp_path):
    w = stocked("databricks")
    j = job(tmp_path)
    parquet(j.file, [(5, 5)])
    with pytest.raises(wh.SendError, match="berubah"):
        go(w, j)
    assert w.opened == 0


def test_a_file_too_big_for_the_driver_is_refused_before_connecting(tmp_path, monkeypatch):
    w = stocked("databricks")
    monkeypatch.setitem(wh.MAX_BYTES, "databricks", 10)
    with pytest.raises(wh.SendError, match="Buat SQL saja"):
        go(w, job(tmp_path))
    assert w.opened == 0


def test_the_driver_gets_the_folder_and_the_file_spelled_the_same_way(tmp_path, monkeypatch):
    """Databricks' driver compares both as text and refuses the upload when they differ."""
    import os
    import sys
    from types import ModuleType

    given = {}
    fake = ModuleType("databricks")
    fake.sql = ModuleType("databricks.sql")
    fake.sql.connect = lambda **k: given.update(k)
    monkeypatch.setitem(sys.modules, "databricks", fake)
    monkeypatch.setattr(wh.socket, "getaddrinfo", lambda *a: [])
    j = job(tmp_path)
    roundabout = j.folder / ".." / j.folder.name
    wh.connect("databricks", ENV, roundabout)
    j.folder = roundabout
    src = wh._upload_sql(j, roundabout / "x.parquet").split("'")[1]
    allowed = os.path.abspath(given["staging_allowed_local_path"])
    assert os.path.commonpath([os.path.abspath(src), allowed]) == allowed
    assert given["server_hostname"] == "dbc-1.cloud.databricks.com"


@pytest.mark.parametrize(
    ("platform", "where", "missing"),
    [
        ("databricks", Where(database="ws", schema_name="s"), "Volume"),
        ("databricks", Where(stage="/Volumes/a/b/c"), "Catalog, Schema"),
        ("snowflake", Where(schema_name="S"), "Database"),
    ],
)
def test_an_incomplete_address_is_named(tmp_path, platform, where, missing):
    w = FakeWarehouse(platform)
    with pytest.raises(wh.SendError, match=f"Isi dulu: {missing}"):
        go(w, job(tmp_path, platform, where=where))
    assert w.opened == 0


@pytest.mark.parametrize("stage", ["/Volumes/a/../b", "/Volumes/a'; DROP TABLE x; --", "/Vol umes"])
def test_a_volume_path_cannot_smuggle_sql(tmp_path, stage):
    w = stocked("databricks")
    where = Where(database="ws", schema_name="s", stage=stage)
    with pytest.raises(wh.SendError, match="Lokasi file"):
        go(w, job(tmp_path, where=where))
    assert not any(s.startswith("PUT") for s in w.log)


# ---------------------------------------------------------------- secrets, settings, words


@BOTH
def test_secrets_never_leave_the_module(tmp_path, platform, caplog):
    secret = {"databricks": TOKEN, "snowflake": "snow-pass-456"}[platform]
    w = stocked(platform)
    w.fault(r"^COPY INTO", f"request failed with header Bearer {secret}")
    w.fault(r"^(RESTORE|ROLLBACK)", f"again {secret}", times=9)
    with pytest.raises(wh.SendError) as e:
        go(w, job(tmp_path, platform, "replace"))
    assert secret not in e.value.text + e.value.detail + caplog.text
    assert e.value.__cause__ is None
    w = FakeWarehouse(platform)
    w.fault("CONNECT", f"bad login {secret}")
    with pytest.raises(wh.SendError) as e:
        wh.test_connection(platform, {}, tmp_path, ENV, w.connect)
    assert secret not in e.value.text + e.value.detail
    assert secret not in str(wh.status(ENV))


def test_status_names_what_is_missing_and_never_a_value():
    by = {p["platform"]: p for p in wh.status({"DATABRICKS_TOKEN": TOKEN})}
    assert by["databricks"]["missing"] == ["DATABRICKS_SERVER_HOSTNAME", "DATABRICKS_HTTP_PATH"]
    assert not by["databricks"]["ready"]
    assert TOKEN not in str(by)
    assert "SNOWFLAKE_ROLE" not in by["snowflake"]["missing"]


@BOTH
def test_connection_test_looks_and_changes_nothing(tmp_path, platform):
    w = stocked(platform)
    at = PLACES[platform]
    address = {"database": at.database, "schema": at.schema_name, "stage": at.stage}
    got = wh.test_connection(platform, address, tmp_path, ENV, w.connect)
    assert got["ok"]
    assert [c["what"] for c in got["checks"]] == ["login", "schema", "stage"]
    assert "tester@example.com" in got["checks"][0]["text"]
    assert all(s.startswith(("SELECT", "SHOW", "LIST")) for s in w.log)


def test_connection_test_says_which_part_is_wrong(tmp_path):
    w = FakeWarehouse()
    w.fault(r"^LIST", "[VOLUME_DOES_NOT_EXIST] Volume does not exist")
    address = {"database": "ws", "schema": "s", "stage": "/Volumes/ws/s/moyung"}
    got = wh.test_connection("databricks", address, tmp_path, ENV, w.connect)
    assert not got["ok"]
    assert [c["ok"] for c in got["checks"]] == [True, True, False]
    assert "tidak ditemukan" in got["checks"][2]["text"]


def test_connection_test_without_a_login_never_connects(tmp_path):
    w = FakeWarehouse()
    with pytest.raises(wh.SendError, match="DATABRICKS_TOKEN"):
        wh.test_connection("databricks", {}, tmp_path, {}, w.connect)
    assert w.opened == 0


@pytest.mark.parametrize(
    ("raw", "words"),
    [
        ("Invalid access token.", "Login ditolak"),
        ("Provided token does not have required scopes: sql", "Izin token-nya kurang"),
        (
            "Received 404 - NOT_FOUND. The requested resource does not exist.",
            "DATABRICKS_HTTP_PATH",
        ),
        (
            "250001 (08001): Failed to login: Invalid Snowflake response. 404 Not Found",
            "Akun Snowflake-nya tidak ditemukan",
        ),
        ("250001 (08001): 390100: Incorrect username or password", "Login ditolak"),
        ("HTTPSConnectionPool: Max retries exceeded, getaddrinfo failed", "tidak bisa dihubungi"),
        ("[SCHEMA_NOT_FOUND] The schema `x` cannot be found", "tidak ditemukan"),
        ("[DELTA_MERGE_MULTIPLE_SOURCE_ROW] found", "kunci yang sama"),
        ("INSUFFICIENT_PERMISSIONS: User does not have CREATE", "tidak punya izin"),
        ("something new about column quota", "something new about column quota"),
        ("bad value 1390123 in column authentication", "bad value 1390123"),
    ],
)
def test_driver_errors_in_words(raw, words):
    assert words in wh.explain(RuntimeError(raw), {}).text
