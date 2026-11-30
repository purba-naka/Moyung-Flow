"""OpenAI-style tool schemas from Python signatures. moyung keeps tool parameters flat
(primitives, Literal enums, lists of primitives), so a small mapping covers every tool."""

from __future__ import annotations

import inspect
import typing
from collections.abc import Callable
from typing import Any, Literal, get_args, get_origin

_PRIMS = {str: "string", int: "integer", float: "number", bool: "boolean"}


def _json_type(hint: Any) -> dict:
    origin = get_origin(hint)
    if origin is Literal:
        values = list(get_args(hint))
        return {"type": _PRIMS.get(type(values[0]), "string"), "enum": values}
    if origin in (list, typing.List):  # noqa: UP006
        (item,) = get_args(hint) or (str,)
        return {"type": "array", "items": _json_type(item)}
    if origin in (typing.Union, getattr(__import__("types"), "UnionType", None)):
        args = [a for a in get_args(hint) if a is not type(None)]
        return _json_type(args[0]) if args else {"type": "string"}
    return {"type": _PRIMS.get(hint, "string")}


def tool_schema(fn: Callable[..., Any], name: str | None = None) -> dict:
    sig = inspect.signature(fn)
    hints = typing.get_type_hints(fn)
    props: dict[str, dict] = {}
    required: list[str] = []
    for pname, p in sig.parameters.items():
        if pname == "self" or p.kind in (p.VAR_POSITIONAL, p.VAR_KEYWORD):
            continue
        props[pname] = _json_type(hints.get(pname, str))
        if p.default is inspect.Parameter.empty:
            required.append(pname)
        else:
            props[pname]["default"] = p.default
    return {
        "type": "function",
        "function": {
            "name": name or fn.__name__,
            "description": inspect.cleandoc(fn.__doc__ or "")[:1024],
            "parameters": {"type": "object", "properties": props, "required": required},
        },
    }
