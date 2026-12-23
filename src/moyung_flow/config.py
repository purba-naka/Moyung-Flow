"""Startup config: a minimal .env loader, a check that the model setting makes sense, and the
location of the built web app."""

from __future__ import annotations

import os
from collections.abc import Mapping
from pathlib import Path

# litellm loads the first .env it finds above its own install dir when it is imported, and in
# DEV mode lets that file override the environment. That made the model name depend on import
# order and on where the venv sits. Config comes from `load_env` only, so switch that off
# before litellm is ever imported.
os.environ.setdefault("LITELLM_MODE", "PRODUCTION")

DEFAULT_MODEL = "anthropic/claude-sonnet-4-5"

PROVIDER_KEYS: dict[str, tuple[str, ...]] = {
    "openai": ("OPENAI_API_KEY",),
    "anthropic": ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"),
    "gemini": ("GEMINI_API_KEY", "GOOGLE_API_KEY"),
    "mistral": ("MISTRAL_API_KEY",),
    "groq": ("GROQ_API_KEY",),
    "deepseek": ("DEEPSEEK_API_KEY",),
    "openrouter": ("OPENROUTER_API_KEY",),
}


def _project_root() -> Path | None:
    root = Path(__file__).resolve().parents[2]
    return root if (root / "pyproject.toml").is_file() else None


def find_env(path: str | Path | None = None) -> Path | None:
    """The .env to read. An explicit `path` is used alone. Otherwise the first that exists of:
    MOYUNG_FLOW_ENV, ./.env, the project root's .env, then $MOYUNG_FLOW_HOME/.env."""
    if path:
        f = Path(path)
        return f if f.is_file() else None
    candidates: list[Path] = []
    if os.environ.get("MOYUNG_FLOW_ENV"):
        candidates.append(Path(os.environ["MOYUNG_FLOW_ENV"]))
    candidates.append(Path.cwd() / ".env")
    if root := _project_root():
        candidates.append(root / ".env")
    candidates.append(
        Path(os.environ.get("MOYUNG_FLOW_HOME", Path.home() / ".moyung-flow")) / ".env"
    )
    return next((c for c in candidates if c.is_file()), None)


def load_env(path: str | Path | None = None) -> Path | None:
    """Read KEY=VALUE lines from .env into os.environ without overriding what is already set."""
    f = find_env(path)
    if f is None:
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


def effective_model(env: Mapping[str, str] | None = None) -> str:
    env = os.environ if env is None else env
    return env.get("MOYUNG_FLOW_MODEL") or DEFAULT_MODEL


def key_is_set(model: str, env: Mapping[str, str] | None = None) -> bool:
    """Whether the key for this model's provider exists. An unknown provider counts as set when
    any known key is, since its variable name cannot be guessed."""
    env = os.environ if env is None else env
    keys = PROVIDER_KEYS.get(model.split("/", 1)[0])
    if keys is None:
        keys = tuple(k for ks in PROVIDER_KEYS.values() for k in ks)
    return any(env.get(k) for k in keys)


def config_problems(env: Mapping[str, str] | None = None) -> list[str]:
    """Reasons the co-pilot will not work as set up, in plain words. Empty when it looks fine."""
    env = os.environ if env is None else env
    problems: list[str] = []
    model = env.get("MOYUNG_FLOW_MODEL", "")
    if not model:
        if env.get("LLM_MODEL"):
            problems.append(
                "LLM_MODEL diabaikan: aplikasi hanya membaca MOYUNG_FLOW_MODEL, "
                f"dengan bentuk provider/model, misalnya openai/{env['LLM_MODEL'].strip()}."
            )
        else:
            problems.append(f"MOYUNG_FLOW_MODEL belum diisi; memakai bawaan {DEFAULT_MODEL}.")
    eff = model or DEFAULT_MODEL
    if eff != eff.strip():
        problems.append(f"Nama model {eff!r} diawali atau diakhiri spasi.")
    elif eff.endswith((".", ",", "/", ";")):
        problems.append(f"Nama model {eff!r} berakhir dengan {eff[-1]!r}; kemungkinan salah ketik.")
    elif "/" not in eff:
        problems.append(f"Nama model {eff!r} tidak punya provider; bentuknya provider/model.")
    provider = eff.strip().split("/", 1)[0]
    keys = PROVIDER_KEYS.get(provider)
    if keys and not any(env.get(k) for k in keys):
        problems.append(
            f"Kunci {keys[0]} belum diisi, padahal model {eff} memakai provider {provider}."
        )
    return problems


_MODEL_NAMES = (
    ("claude", "anthropic"),
    ("gpt", "openai"),
    ("gemini", "gemini"),
    ("mistral", "mistral"),
)


def config_fix(env: Mapping[str, str] | None = None) -> list[str]:
    """The .env lines that would solve `config_problems`, as far as they can be known. A key is
    named without a value. Empty when nothing is wrong or the provider cannot be told."""
    env = os.environ if env is None else env
    if not config_problems(env):
        return []
    was = env.get("MOYUNG_FLOW_MODEL", "")
    name = (was or env.get("LLM_MODEL") or DEFAULT_MODEL).strip().rstrip(".,/;")
    if "/" not in name:
        known = next((p for start, p in _MODEL_NAMES if name.lower().startswith(start)), None)
        # A gateway speaks the OpenAI protocol, whatever model is behind it.
        provider = "openai" if env.get("OPENAI_API_BASE") or env.get("LLM_MODEL") else known
        if provider is None:
            return []
        name = f"{provider}/{name}"
    lines = [] if name == was else [f"MOYUNG_FLOW_MODEL={name}"]
    keys = PROVIDER_KEYS.get(name.split("/", 1)[0])
    if keys and not any(env.get(k) for k in keys):
        lines.append(f"{keys[0]}=")
    return lines


def web_dist() -> Path | None:
    """The built React app: MOYUNG_FLOW_WEB, else web/dist next to the source tree."""
    env = os.environ.get("MOYUNG_FLOW_WEB")
    cand = Path(env) if env else Path(__file__).resolve().parents[2] / "web" / "dist"
    return cand if (cand / "index.html").is_file() else None
