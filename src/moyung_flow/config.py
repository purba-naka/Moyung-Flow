"""Startup config: a minimal .env loader and the location of the built web app."""

from __future__ import annotations

import os
from pathlib import Path


def load_env(path: str | Path | None = None) -> Path | None:
    """Read KEY=VALUE lines from .env into os.environ without overriding what is already set."""
    f = Path(path or os.environ.get("MOYUNG_FLOW_ENV") or ".env")
    if not f.is_file():
        return None
    for raw in f.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key, val = key.strip().removeprefix("export ").strip(), val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
            val = val[1:-1]
        if key:
            os.environ.setdefault(key, val)
    return f


def web_dist() -> Path | None:
    """The built React app: MOYUNG_FLOW_WEB, else web/dist next to the source tree."""
    env = os.environ.get("MOYUNG_FLOW_WEB")
    cand = Path(env) if env else Path(__file__).resolve().parents[2] / "web" / "dist"
    return cand if (cand / "index.html").is_file() else None
