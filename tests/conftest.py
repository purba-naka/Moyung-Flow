"""Every test starts from a clean model configuration and leaves none behind.

`load_env` writes straight into os.environ (by design, for the real app), so a test that calls
`main()` used to leak the developer's own .env into every later test. Results then depended on
the machine: green with a local .env, red in CI. Snapshot the environment around each test and
drop the variables that choose the model or hold its key.
"""

from __future__ import annotations

import os

import pytest

_CONFIG_VARS = (
    "MOYUNG_FLOW_MODEL",
    "LLM_MODEL",
    "MOYUNG_FLOW_ENV",
    "OPENAI_API_KEY",
    "OPENAI_API_BASE",
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
)


@pytest.fixture(autouse=True)
def _hermetic_config_env():
    saved = dict(os.environ)
    for name in _CONFIG_VARS:
        os.environ.pop(name, None)
    # Scripted tests assert exact messages and tool lists; brief and synth have their own tests.
    os.environ["MOYUNG_FLOW_BRIEF"] = "0"
    os.environ["MOYUNG_FLOW_SYNTH"] = "0"
    yield
    os.environ.clear()
    os.environ.update(saved)
