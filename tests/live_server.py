"""Backend for the live suite (web/playwright.live.config.ts): the real app, a fresh temp data
dir, and the REAL model from .env / the environment. Needs MOYUNG_FLOW_MODEL plus its key.
Not collected by pytest."""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import uvicorn

from moyung_flow.api import create_app
from moyung_flow.config import load_env

if __name__ == "__main__":
    load_env(Path(__file__).resolve().parents[1] / ".env")
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8766
    home = tempfile.mkdtemp(prefix="mf-live-")
    uvicorn.run(create_app(home), host="127.0.0.1", port=port, log_level="warning")
