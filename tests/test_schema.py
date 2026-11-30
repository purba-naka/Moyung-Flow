from __future__ import annotations

import typing
from typing import Literal, Optional

import pytest

from moyung_flow.schema import tool_schema
from moyung_flow.workspace import Workspace


def sample(
    text: str,
    count: int,
    ratio: float,
    flag: bool,
    mode: Literal["a", "b"],
    level: Literal[1, 2, 3],
    names: list[str],
    nums: list[int],
    bare: typing.List,  # noqa: UP006
    maybe: Optional[int] = None,  # noqa: UP045
    other: float | None = 1.5,
    untyped=7,
    *rest,
    **extra,
) -> dict:
    """Do a thing.

    More words."""
    return {}


def params():
    return tool_schema(sample)["function"]["parameters"]


@pytest.mark.parametrize(
    ("name", "expected"),
    [
        ("text", {"type": "string"}),
        ("count", {"type": "integer"}),
        ("ratio", {"type": "number"}),
        ("flag", {"type": "boolean"}),
        ("mode", {"type": "string", "enum": ["a", "b"]}),
        ("level", {"type": "integer", "enum": [1, 2, 3]}),
        ("names", {"type": "array", "items": {"type": "string"}}),
        ("nums", {"type": "array", "items": {"type": "integer"}}),
        ("bare", {"type": "array", "items": {"type": "string"}}),
        ("maybe", {"type": "integer", "default": None}),
        ("other", {"type": "number", "default": 1.5}),
        ("untyped", {"type": "string", "default": 7}),
    ],
)
def test_parameter_types_map_to_json_schema(name, expected):
    assert params()["properties"][name] == expected


def test_required_lists_only_parameters_without_defaults_and_skips_varargs():
    p = params()
    assert p["required"] == [
        "text",
        "count",
        "ratio",
        "flag",
        "mode",
        "level",
        "names",
        "nums",
        "bare",
    ]
    assert "rest" not in p["properties"] and "extra" not in p["properties"]
    assert p["type"] == "object"


def test_function_block_has_name_and_clean_description():
    f = tool_schema(sample)
    assert f["type"] == "function"
    assert f["function"]["name"] == "sample"
    assert f["function"]["description"] == "Do a thing.\n\nMore words."
    assert tool_schema(sample, "renamed")["function"]["name"] == "renamed"


def test_description_is_cut_at_1024_and_missing_doc_is_empty():
    def long_doc():
        pass

    long_doc.__doc__ = "x" * 5000
    assert len(tool_schema(long_doc)["function"]["description"]) == 1024

    def no_doc():
        pass

    assert tool_schema(no_doc)["function"]["description"] == ""
    assert tool_schema(no_doc)["function"]["parameters"] == {
        "type": "object",
        "properties": {},
        "required": [],
    }


def test_methods_skip_self():
    class T:
        def m(self, a: int) -> dict:
            return {}

    assert tool_schema(T().m)["function"]["parameters"]["required"] == ["a"]
    assert list(tool_schema(T.m)["function"]["parameters"]["properties"]) == ["a"]


@pytest.fixture(scope="module")
def agent_tools(tmp_path_factory):
    ws = Workspace(tmp_path_factory.mktemp("schema"))
    ws.create("j1")
    return ws.tools("j1").agent_tools()


def test_every_moyung_agent_tool_has_a_flat_valid_schema(agent_tools):
    flat = {"string", "integer", "number", "boolean"}
    for fn in agent_tools:
        f = tool_schema(fn)["function"]
        assert f["name"] == fn.__name__ and f["description"]
        assert len(f["description"]) <= 1024
        props = f["parameters"]["properties"]
        assert set(f["parameters"]["required"]) <= set(props)
        for spec in props.values():
            if spec["type"] == "array":
                assert spec["items"]["type"] in flat
            else:
                assert spec["type"] in flat
            if "enum" in spec:
                assert spec["enum"]


def test_plan_load_platform_is_an_enum(agent_tools):
    fn = next(f for f in agent_tools if f.__name__ == "plan_load")
    p = tool_schema(fn)["function"]["parameters"]
    assert p["properties"]["platform"]["enum"] == ["snowflake", "databricks", "bigquery"]
    assert p["properties"]["existing_columns"] == {
        "type": "array",
        "items": {"type": "string"},
        "default": [],
    }
    assert p["required"] == ["platform", "output"]
