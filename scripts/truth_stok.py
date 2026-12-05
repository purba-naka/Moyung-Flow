"""Expected numbers for the stok-pupuk hard case, read with openpyxl only (no moyung).

Total stok fisik (on hand) UREA (col D) and NPK (col H) per sheet (date) per PROVINSI, over the
YYYY-MM-DD sheets, without "... Total" rows. Used by live_cobuild.py --truth to check that a
co-build pipeline gives the right numbers, not only a valid spec.
"""

from __future__ import annotations

import re
from collections import defaultdict

import openpyxl

DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _num(v: object) -> float:
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return float(v)
    if isinstance(v, str):
        t = v.strip().replace(".", "").replace(",", ".") if "," in v else v.strip()
        try:
            return float(t)
        except ValueError:
            return 0.0
    return 0.0


def expected(path: str, skip: tuple[str, ...] = ()) -> dict[tuple[str, str, str], float]:
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    out: dict[tuple[str, str, str], float] = defaultdict(float)
    for ws in wb.worksheets:
        if not DATE.match(ws.title) or ws.title in skip:
            continue
        for row in ws.iter_rows(min_row=3, max_col=8, values_only=True):
            prov, kab = row[0], row[1]
            if not isinstance(prov, str) or not prov.strip():
                continue
            if "total" in prov.casefold() or (isinstance(kab, str) and "total" in kab.casefold()):
                continue
            out[(ws.title, prov.strip(), "UREA")] += _num(row[3])
            out[(ws.title, prov.strip(), "NPK")] += _num(row[7])
    return dict(out)
