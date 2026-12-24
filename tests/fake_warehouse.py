"""A warehouse that lives in memory: enough of Databricks and Snowflake to prove a send.

It keeps real rows, so a test can see whether rows were doubled, lost or left half done. It copies
the habits that make sending hard: COPY INTO skips a file name it knows, a Databricks replace
empties the table before the new rows are in, and a connection can die between two statements.
It proves the host's logic, not that the SQL is accepted by a real account.
"""

from __future__ import annotations

import copy
import re
import time
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import duckdb

NAME = r"((?:[`\"][^`\"]+[`\"]\.?)+)"


class Table:
    def __init__(self, columns: list[tuple[str, str]], rows: list[dict] | None = None) -> None:
        self.columns = columns
        self.rows = rows or []

    def snap(self) -> Table:
        return Table(list(self.columns), copy.deepcopy(self.rows))


def plain(name: str) -> str:
    return name.replace("`", "").replace('"', "")


class FakeWarehouse:
    def __init__(self, platform: str = "databricks") -> None:
        self.platform = platform
        self.tables: dict[str, Table] = {}
        self.history: dict[str, list[Table]] = {}
        self.dropped: dict[str, list[Table]] = {}
        self.known_files: dict[str, set[str]] = {}
        self.files: dict[str, list[dict]] = {}
        self.uploads: dict[str, int] = {}
        self.log: list[str] = []
        self.opened = 0
        self.faults: list[dict[str, Any]] = []
        self.login: dict[str, str] = {}
        self.pause = 0.0

    def fault(self, pattern: str, message: str, times: int = 1, dead: bool = False, late=False):
        """The next `times` statements that match fail. `dead` ends the connection with it; `late`
        does the work first, like an answer that never came back."""
        self.faults.append(
            {"re": re.compile(pattern), "msg": message, "n": times, "dead": dead, "late": late}
        )

    def connect(self, platform: str, env: Mapping[str, str], folder: Path) -> FakeConnection:
        assert platform == self.platform
        self.opened += 1
        self.login = dict(env)
        self.folder = Path(folder)
        if self.faults and self.faults[0]["re"].pattern == "CONNECT":
            raise RuntimeError(self.faults.pop(0)["msg"])
        return FakeConnection(self)

    def rows(self, name: str) -> list[dict]:
        return self.tables[name].rows

    def keep(self, name: str) -> None:
        self.history.setdefault(name, []).append(self.tables[name].snap())

    def put(self, name: str, columns: list[tuple[str, str]], rows: list[dict]) -> None:
        self.tables[name] = Table(columns, rows)
        self.keep(name)


class FakeConnection:
    def __init__(self, w: FakeWarehouse) -> None:
        self.w = w
        self.dead = False
        self.closed = False
        self.before: dict[str, Table] | None = None

    def cursor(self) -> FakeCursor:
        return FakeCursor(self)

    def close(self) -> None:
        self.closed = True


class FakeCursor:
    def __init__(self, con: FakeConnection) -> None:
        self.con = con
        self.description: list[tuple] | None = None
        self._rows: list[tuple] = []

    def close(self) -> None:
        pass

    def fetchall(self) -> list[tuple]:
        return self._rows

    def answer(self, names: list[str], *rows: tuple) -> None:
        self.description = [(n,) for n in names]
        self._rows = list(rows)

    def execute(self, sql: str) -> None:
        w = self.con.w
        if self.con.dead:
            raise RuntimeError("connection is closed")
        w.log.append(sql)
        time.sleep(w.pause)
        for f in w.faults:
            if f["re"].pattern != "CONNECT" and f["n"] > 0 and f["re"].search(sql):
                f["n"] -= 1
                if f["late"]:
                    self._do(sql)
                if f["dead"]:
                    self.con.dead = True
                raise RuntimeError(f["msg"])
        self._do(sql)

    def _do(self, sql: str) -> None:
        w = self.con.w
        one = " ".join(sql.split())

        def m(pattern: str) -> re.Match | None:
            return re.match(pattern, one)

        def there(name: str) -> Table:
            if name not in w.tables:
                raise RuntimeError(f"[TABLE_OR_VIEW_NOT_FOUND] The table {name} cannot be found.")
            return w.tables[name]

        if re.match(r"SELECT current_user\(\)", one, re.IGNORECASE):
            self.answer(["WHO"], ("tester@example.com",))
        elif one.startswith(("SHOW TABLES", "LIST ")):
            self.answer(["name"])
        elif x := m(r"PUT '([^']+)' (?:INTO '([^']+)'|(\S+))"):
            src = Path(x[1].removeprefix("file://"))
            assert src.parent.resolve() == w.folder.resolve(), "a file from outside the folder"
            at = x[2] or f"{x[3]}/{src.name}"
            cur = duckdb.connect().execute(f"SELECT * FROM read_parquet('{src.as_posix()}')")
            names = [d[0] for d in cur.description]
            w.uploads[at] = w.uploads.get(at, 0) + 1
            w.files[at] = [dict(zip(names, r, strict=True)) for r in cur.fetchall()]
        elif x := m(r"REMOVE '?([^' ]+)'?"):
            w.files.pop(x[1], None)
        elif x := m(rf"DESCRIBE TABLE {NAME}"):
            t = there(plain(x[1]))
            names = ["col_name", "data_type"] if w.platform == "databricks" else ["name", "type"]
            self.answer(names, *t.columns)
        elif x := m(rf"DESCRIBE HISTORY {NAME}"):
            self.answer(["version"], (len(w.history[plain(x[1])]) - 1,))
        elif x := m(rf"RESTORE TABLE {NAME} TO VERSION AS OF (\d+)"):
            w.tables[plain(x[1])] = w.history[plain(x[1])][int(x[2])].snap()
            w.keep(plain(x[1]))
        elif "COPY_HISTORY" in one:
            name = re.search(r"ENDSWITH\(FILE_NAME, '([^']+)'\)", one)[1]
            table = plain(re.search(r"TABLE_NAME => '([^']+)'", one)[1])
            hits = [f for f in w.known_files.get(table, ()) if f.split("#")[0].endswith(name)]
            self.answer(["N"], (len(hits),))
        elif x := m(rf"SELECT COUNT\(\*\) AS n FROM {NAME}"):
            self.answer(["n"], (len(there(plain(x[1])).rows),))
        elif x := m(rf"CREATE (OR REPLACE )?(?:TRANSIENT )?TABLE (IF NOT EXISTS )?{NAME} (.*)"):
            name = plain(x[3])
            if x[2] and name in w.tables:
                return
            if x[1] and name in w.tables:
                w.dropped.setdefault(name, []).append(w.tables[name])
            if like := re.match(rf"LIKE {NAME}", x[4]):
                cols = list(there(plain(like[1])).columns)
            else:
                body = (
                    x[4][1 : x[4].rindex(")")]
                    if "USING" not in x[4]
                    else x[4].split(") USING")[0][1:]
                )
                cols = re.findall(r"[`\"]([^`\"]+)[`\"] ([A-Z0-9_]+(?:\([^)]*\))?)", body)
            w.put(name, [tuple(c) for c in cols], [])
        elif x := m(rf"COPY INTO {NAME} FROM '?([^' ]+)'?"):
            name, src = plain(x[1]), x[2]
            known = w.known_files.setdefault(name, set())
            # Snowflake encrypts each upload afresh, so the same file sent again can count as new.
            mark = src if w.platform == "databricks" else f"{src}#{w.uploads.get(src)}"
            skip = mark in known and "FORCE = TRUE" not in one
            if src not in w.files and not skip:
                raise RuntimeError(f"no such file {src}")
            rows = [] if skip else w.files[src]
            there(name).rows += copy.deepcopy(rows)
            known.add(mark)
            w.keep(name)
            if w.platform == "databricks":
                self.answer(["num_affected_rows", "num_inserted_rows"], (len(rows), len(rows)))
            elif skip:
                self.answer(["status"], ("Copy executed with 0 files processed.",))
            else:
                self.answer(["file", "status", "rows_loaded"], (src, "LOADED", len(rows)))
        elif x := m(rf"MERGE INTO {NAME} t USING {NAME} s ON (.*?) WHEN"):
            into, new = there(plain(x[1])), there(plain(x[2]))
            keys = re.findall(r"t\.[`\"]([^`\"]+)[`\"] =", x[3])
            ids = [tuple(r[k] for k in keys) for r in new.rows]
            if len(set(ids)) < len(ids):
                raise RuntimeError("[DELTA_MULTIPLE_SOURCE_ROW_MATCHING_TARGET_ROW_IN_MERGE]")
            fresh = dict(zip(ids, new.rows, strict=True))
            into.rows = [r for r in into.rows if tuple(r[k] for k in keys) not in fresh]
            into.rows += copy.deepcopy(new.rows)
            w.keep(plain(x[1]))
        elif x := m(rf"DROP TABLE IF EXISTS {NAME}"):
            if (t := w.tables.pop(plain(x[1]), None)) is not None:
                w.dropped.setdefault(plain(x[1]), []).append(t)
        elif x := m(rf"ALTER TABLE {NAME} RENAME TO {NAME}"):
            w.tables[plain(x[2])] = w.tables.pop(plain(x[1]))
        elif x := m(rf"UNDROP TABLE {NAME}"):
            w.tables[plain(x[1])] = w.dropped[plain(x[1])].pop()
        elif x := m(rf"TRUNCATE TABLE {NAME}"):
            there(plain(x[1])).rows = []
        elif one == "BEGIN":
            self.con.before = {k: t.snap() for k, t in w.tables.items()}
        elif one == "COMMIT":
            self.con.before = None
        elif one == "ROLLBACK":
            if self.con.before is not None:
                w.tables, self.con.before = self.con.before, None
        else:
            raise AssertionError(f"the fake warehouse does not know: {one[:120]}")
