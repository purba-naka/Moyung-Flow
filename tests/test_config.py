import os

from fastapi.testclient import TestClient

from moyung_flow.api import create_app
from moyung_flow.config import load_env, web_dist


def test_load_env_reads_values_and_never_overrides(tmp_path, monkeypatch):
    f = tmp_path / ".env"
    f.write_text(
        "# comment\n\nA_ONE=1\nexport A_TWO = \"two words\"\nA_THREE='x'\nA_KEEP=file\nnoequals\n",
        encoding="utf-8",
    )
    for k in ("A_ONE", "A_TWO", "A_THREE"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("A_KEEP", "shell")
    assert load_env(f) == f
    assert os.environ["A_ONE"] == "1"
    assert os.environ["A_TWO"] == "two words"
    assert os.environ["A_THREE"] == "x"
    assert os.environ["A_KEEP"] == "shell"
    for k in ("A_ONE", "A_TWO", "A_THREE"):
        monkeypatch.delenv(k)


def test_load_env_without_a_file_is_a_no_op(tmp_path):
    assert load_env(tmp_path / "missing.env") is None


def test_web_dist_needs_an_index(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_WEB", str(tmp_path))
    assert web_dist() is None
    (tmp_path / "index.html").write_text("<html>app</html>")
    assert web_dist() == tmp_path


def test_app_serves_the_built_web_and_keeps_api_routes(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>app</html>")
    c = TestClient(create_app(tmp_path / "home", web_dir=dist))
    assert "app" in c.get("/").text
    assert c.get("/api/jobs").json() == []
    assert c.get("/api/jobs/nope").status_code == 404


def test_app_without_a_build_still_serves_the_api(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_WEB", str(tmp_path / "none"))
    c = TestClient(create_app(tmp_path / "home"))
    assert c.get("/api/jobs").status_code == 200
    assert c.get("/").status_code == 404


import subprocess
import sys

import pytest

from moyung_flow.config import DEFAULT_MODEL, config_fix, config_problems, find_env, key_is_set


def _clean(monkeypatch):
    for k in ("MOYUNG_FLOW_ENV", "MOYUNG_FLOW_HOME", "MOYUNG_FLOW_MODEL", "LLM_MODEL"):
        monkeypatch.delenv(k, raising=False)


def test_find_env_explicit_path_is_used_alone(tmp_path, monkeypatch):
    _clean(monkeypatch)
    monkeypatch.chdir(tmp_path)
    (tmp_path / ".env").write_text("A=1")
    assert find_env(tmp_path / "other.env") is None
    assert find_env(tmp_path / ".env") == tmp_path / ".env"


def test_find_env_prefers_env_var_then_cwd_then_project_then_home(tmp_path, monkeypatch):
    _clean(monkeypatch)
    cwd, home, named = tmp_path / "cwd", tmp_path / "home", tmp_path / "named.env"
    cwd.mkdir()
    home.mkdir()
    monkeypatch.chdir(cwd)
    monkeypatch.setenv("MOYUNG_FLOW_HOME", str(home))
    (home / ".env").write_text("A=home")
    import moyung_flow.config as cfg

    monkeypatch.setattr(cfg, "_project_root", lambda: None)
    assert find_env() == home / ".env"
    (cwd / ".env").write_text("A=cwd")
    assert find_env() == cwd / ".env"
    named.write_text("A=named")
    monkeypatch.setenv("MOYUNG_FLOW_ENV", str(named))
    assert find_env() == named
    proj = tmp_path / "proj"
    proj.mkdir()
    (proj / ".env").write_text("A=proj")
    monkeypatch.delenv("MOYUNG_FLOW_ENV")
    (cwd / ".env").unlink()
    monkeypatch.setattr(cfg, "_project_root", lambda: proj)
    assert find_env() == proj / ".env"


def test_env_is_found_from_a_different_working_directory():
    """BUG-CFG-1: the repo .env must load no matter where the process was started."""
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    if not (root / ".env").is_file():
        pytest.skip("no project .env on this machine")
    code = "import os, tempfile; os.chdir(tempfile.gettempdir()); from moyung_flow.config import find_env; print(find_env())"
    env = {k: v for k, v in os.environ.items() if k not in ("MOYUNG_FLOW_ENV", "MOYUNG_FLOW_HOME")}
    out = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, check=False, text=True, env=env
    )
    assert out.stdout.strip() == str(root / ".env")


def test_litellm_is_kept_from_loading_its_own_dotenv():
    """BUG-CFG-2: litellm DEV mode loads a .env found above its install dir and can override
    the environment, so the model depended on import order. Config switches that off."""
    env = {k: v for k, v in os.environ.items() if k != "LITELLM_MODE"}
    code = "import moyung_flow.config, os; print(os.environ['LITELLM_MODE'])"
    out = subprocess.run(
        [sys.executable, "-c", code], capture_output=True, check=False, text=True, env=env
    )
    assert out.stdout.strip() == "PRODUCTION"
    kept = subprocess.run(
        [sys.executable, "-c", code],
        capture_output=True,
        check=False,
        text=True,
        env={**env, "LITELLM_MODE": "DEV"},
    )
    assert kept.stdout.strip() == "DEV"


@pytest.mark.parametrize(
    ("env", "needle"),
    [
        ({"LLM_MODEL": "claude-sonnet-5.5", "OPENAI_API_KEY": "k"}, "LLM_MODEL diabaikan"),
        ({}, "belum diisi; memakai bawaan " + DEFAULT_MODEL),
        (
            {"MOYUNG_FLOW_MODEL": "openai/claude-sonnet-5.", "OPENAI_API_KEY": "k"},
            "berakhir dengan '.'",
        ),
        ({"MOYUNG_FLOW_MODEL": " openai/x", "OPENAI_API_KEY": "k"}, "spasi"),
        ({"MOYUNG_FLOW_MODEL": "claude-sonnet-5", "OPENAI_API_KEY": "k"}, "tidak punya provider"),
        (
            {"MOYUNG_FLOW_MODEL": "anthropic/x", "OPENAI_API_KEY": "k"},
            "ANTHROPIC_API_KEY belum diisi",
        ),
        ({"MOYUNG_FLOW_MODEL": "openai/x"}, "OPENAI_API_KEY belum diisi"),
    ],
)
def test_config_problems_names_the_misconfiguration(env, needle):
    assert any(needle in p for p in config_problems(env)), config_problems(env)


def test_config_problems_is_empty_for_a_sound_setup():
    assert (
        config_problems({"MOYUNG_FLOW_MODEL": "openai/claude-sonnet-5", "OPENAI_API_KEY": "k"})
        == []
    )
    assert config_problems({"MOYUNG_FLOW_MODEL": "ollama/llama3"}) == []


@pytest.mark.parametrize(
    ("env", "lines"),
    [
        ({"MOYUNG_FLOW_MODEL": "openai/x", "OPENAI_API_KEY": "k"}, []),
        (
            {"MOYUNG_FLOW_MODEL": "gpt-6", "OPENAI_API_BASE": "u", "OPENAI_API_KEY": "k"},
            ["MOYUNG_FLOW_MODEL=openai/gpt-6"],
        ),
        (
            {"MOYUNG_FLOW_MODEL": "claude-x", "OPENAI_API_BASE": "u", "OPENAI_API_KEY": "k"},
            ["MOYUNG_FLOW_MODEL=openai/claude-x"],
        ),
        (
            {"MOYUNG_FLOW_MODEL": "claude-x"},
            ["MOYUNG_FLOW_MODEL=anthropic/claude-x", "ANTHROPIC_API_KEY="],
        ),
        (
            {"LLM_MODEL": "sonnet", "OPENAI_API_KEY": "k"},
            ["MOYUNG_FLOW_MODEL=openai/sonnet"],
        ),
        ({"MOYUNG_FLOW_MODEL": "openai/x."}, ["MOYUNG_FLOW_MODEL=openai/x", "OPENAI_API_KEY="]),
        ({"MOYUNG_FLOW_MODEL": "sesuatu"}, []),
        ({}, [f"MOYUNG_FLOW_MODEL={DEFAULT_MODEL}", "ANTHROPIC_API_KEY="]),
    ],
)
def test_config_fix_says_what_to_write_and_never_a_key(env, lines):
    assert config_fix(env) == lines
    # Written as told, with a key filled in, nothing is left to complain about.
    if lines:
        fixed = env | {k: v or "k" for k, _, v in (line.partition("=") for line in lines)}
        assert config_problems(fixed) == []


def test_key_is_set_follows_the_models_provider():
    only_openai = {"OPENAI_API_KEY": "k"}
    assert key_is_set("openai/x", only_openai) is True
    assert key_is_set("anthropic/x", only_openai) is False
    assert key_is_set("weird/x", only_openai) is True
    assert key_is_set("openai/x", {}) is False


def test_settings_reports_problems_and_a_provider_aware_key_flag(tmp_path, monkeypatch):
    _clean(monkeypatch)
    for k in ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-0123456789")
    monkeypatch.setenv("LLM_MODEL", "claude-sonnet-5")
    s = TestClient(create_app(tmp_path / "home")).get("/api/settings").json()
    assert s["model"]["MOYUNG_FLOW_MODEL"] == DEFAULT_MODEL
    assert s["model"]["api_key_set"] is False
    assert any("LLM_MODEL diabaikan" in p for p in s["problems"])
    assert any("ANTHROPIC_API_KEY" in p for p in s["problems"])
    monkeypatch.setenv("MOYUNG_FLOW_MODEL", "openai/claude-sonnet-5")
    ok = TestClient(create_app(tmp_path / "home2")).get("/api/settings").json()
    assert ok["model"]["api_key_set"] is True and ok["problems"] == []
    assert "sk-test-0123456789" not in str(ok)
