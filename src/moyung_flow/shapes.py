"""The shape of a column: how its values spread between the smallest and the largest."""

from __future__ import annotations

from typing import Any

from moyung.nodes.base import quote

BINS = 12


def add_bins(con: Any, table: str, profile: dict[str, Any]) -> None:
    """Row counts in `BINS` equal steps from min to max, for number and date columns. Whole
    numbers that span fewer values than that get one step per value."""
    for col in profile["columns"]:
        if col.get("min") is None or "len_min" in col:
            continue
        q = quote(col["name"])
        kind = str(col["type"]).upper()
        if kind.startswith(("DATE", "TIMESTAMP")):
            value = f"epoch({q})"
        elif "q25" in col:
            value = f"CAST({q} AS DOUBLE)"
        else:
            continue
        lo, hi = col["min"], col["max"]
        if "INT" in kind and hi - lo < BINS:
            bins = [0] * (int(hi) - int(lo) + 1)
            for v, count in con.execute(
                f"SELECT {q}, count(*) FROM {quote(table)} WHERE {q} IS NOT NULL GROUP BY 1"
            ).fetchall():
                bins[int(v) - int(lo)] = count
            col["bins"] = bins
            continue
        counted = con.execute(
            f"WITH v AS (SELECT {value} AS x FROM {quote(table)}), "
            "f AS (SELECT x FROM v WHERE x IS NOT NULL AND isfinite(x)), "
            "r AS (SELECT min(x) AS lo, max(x) AS hi FROM f) "
            "SELECT CASE WHEN hi = lo THEN 0 "
            f"ELSE least({BINS - 1}, CAST(floor((x - lo) / (hi - lo) * {BINS}) AS INTEGER)) END, "
            "count(*) FROM f, r GROUP BY 1"
        ).fetchall()
        bins = [0] * BINS
        for i, count in counted:
            bins[i] = count
        col["bins"] = bins
