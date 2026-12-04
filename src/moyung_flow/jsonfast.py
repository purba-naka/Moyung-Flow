"""orjson-backed JSON (W4-7). Same meaning as stdlib json for what the API returns.

Differences: NaN/Infinity become null (stdlib JSONResponse would raise), non-str keys are
stringified, and anything orjson cannot encode (ints beyond 64 bit, odd types) falls back to
the stdlib path, so a response never fails because of the faster encoder.
Set MOYUNG_FLOW_ORJSON=0 to turn it off.
"""

from __future__ import annotations

import json
import os
from typing import Any

from fastapi.responses import JSONResponse

try:
    import orjson
except ImportError:  # pragma: no cover - orjson is a normal dependency
    orjson = None  # type: ignore[assignment]

_OPTS = (orjson.OPT_NON_STR_KEYS | orjson.OPT_SERIALIZE_NUMPY) if orjson else 0


def enabled() -> bool:
    return orjson is not None and os.environ.get("MOYUNG_FLOW_ORJSON", "1").lower() not in (
        "0",
        "false",
        "no",
        "off",
    )


class FastJSONResponse(JSONResponse):
    def render(self, content: Any) -> bytes:
        if enabled():
            try:
                return orjson.dumps(content, option=_OPTS)
            except (TypeError, orjson.JSONEncodeError):
                pass
        return super().render(content)


def loads(raw: bytes | str) -> Any:
    return orjson.loads(raw) if enabled() else json.loads(raw)


def dumps_indented(obj: Any) -> str:
    if enabled():
        try:
            return orjson.dumps(obj, option=orjson.OPT_INDENT_2 | _OPTS).decode()
        except (TypeError, orjson.JSONEncodeError):
            pass
    return json.dumps(obj, ensure_ascii=False, indent=1)
