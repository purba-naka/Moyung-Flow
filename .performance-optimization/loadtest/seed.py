"""Seed a load-test server: scripts/seed_demo.py (3 projects) + N x 400-row projects with a
2-step spec (approved, so runs are allowed). The watch folder is configured by lt.py.

    uv run python .performance-optimization/loadtest/seed.py http://127.0.0.1:PORT [N=30]
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("seed_demo", ROOT / "scripts" / "seed_demo.py")
sd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sd)


def main() -> None:
    api = sys.argv[1].rstrip("/")
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 30
    sd.API = api
    sys.argv = [sys.argv[0], "--api", api]
    sd.main()
    existing = {j["id"] for j in sd.call("GET", "/api/jobs")}
    for i in range(n):
        jid = f"lt-{i:02d}"
        if jid in existing:
            continue
        sd.call("POST", "/api/jobs", {"id": jid, "title": f"Load test {i}"})
        sd.upload(jid, "penjualan.csv", sd.sales_csv(400, 100 + i), "penjualan")
        sd.save_spec(jid, sd.SALES_SPEC, "lt spec")
        sd.approve_blocking(jid)
    print("seeded", n + 3, "projects")


if __name__ == "__main__":
    main()
