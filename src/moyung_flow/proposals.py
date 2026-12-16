"""Spec changes the co-pilot proposes. The co-pilot never saves a spec: during a turn its
`save_spec` and `edit_spec` write to an in-memory copy, `get_spec` and `validate_spec` read that
copy, and at the end of the turn what changed becomes one proposal the person applies or rejects.
The saved spec stays exactly as it was until the person presses Apply.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from typing import Any

from moyung.pipeline import SpecError, dump_spec, parse_spec, patch_spec
from moyung.tools import JobTools

from moyung_flow.schema import QUALITY_QUESTIONS

SECTIONS = ("sources", "steps", "outputs", "checks", "excluded", "ml")
_PREFIX = {"sources": "src", "steps": "step", "outputs": "out", "checks": "check"}


def spec_changes(before: str, after: str) -> list[dict]:
    """Which parts of the spec differ: one entry per source, step, output, check or section."""
    a = json.loads(before) if before.strip() else {}
    b = json.loads(after) if after.strip() else {}
    out: list[dict] = []
    for section in SECTIONS:
        old, new = _named(a.get(section), section), _named(b.get(section), section)
        for name in [*old, *(n for n in new if n not in old)]:
            was, now = old.get(name), new.get(name)
            if was == now:
                continue
            kind = "added" if was is None else "removed" if now is None else "changed"
            prefix = _PREFIX.get(section)
            out.append(
                {
                    "section": section,
                    "name": name,
                    "change": kind,
                    "before": was,
                    "after": now,
                    "node_id": f"{prefix}:{name}" if prefix else None,
                }
            )
    return out


def _named(value: Any, section: str) -> dict[str, Any]:
    if value is None:
        return {}
    if section == "steps":
        return {str(s["id"]): s for s in value if isinstance(s, dict) and "id" in s}
    if section == "ml":
        return {"ml": value}
    return dict(value)


def _validation(result: dict) -> dict:
    return {
        "ok": result.get("ok") is True and "error" not in result,
        "text": str(result.get("error") or result.get("text", "")),
    }


def _unique_fields(pairs: list[tuple[str, Any]]) -> dict:
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate field")
    return result


def _valid_check(check: dict, spec: dict) -> bool:
    fields = {"kind", "table", "severity"}
    if check.get("kind") == "row_count":
        return (
            check.keys() == fields | {"min"}
            and type(check["min"]) is int
            and 0 < check["min"] <= 2**63 - 1
        )
    if check.get("kind") != "not_null" or check.keys() != fields | {"columns"}:
        return False
    source = spec.get("sources", {}).get(check["table"], {})
    declared = {
        col["match"]
        for col in source.get("expect_columns", [])
        if col.get("match") and col.get("required", True)
    }
    cols = check["columns"]
    return (
        isinstance(cols, list)
        and bool(cols)
        and all(isinstance(c, str) and c in declared for c in cols)
        and len(set(cols)) == len(cols)
    )


class Staged:
    """One turn's working copy of the spec and the wrappers that keep the model on it."""

    def __init__(self, tools: JobTools) -> None:
        self.tools = tools
        self.base_version: int | None = None
        self.before = ""
        if tools.job.state.history is not None:
            got = tools.get_spec()
            self.base_version = got.get("version")
            self.before = got.get("text", "")
        self.working: str | None = None
        self.notes: list[str] = []
        self.clarification: str | None = None
        self.validation: dict | None = None
        self._draft_validation: dict | None = None

    def wrap(self, name: str, fn: Callable[..., dict]) -> Callable[..., dict]:
        wrapper = getattr(self, f"_{name}", None)
        return wrapper(fn) if wrapper else fn

    def _current(self) -> str:
        return self.working if self.working is not None else self.before

    def _stage(self, text: str, note: str) -> dict:
        check = self.tools.validate_spec(text)
        self.validation = _validation(check)
        if not self.validation["ok"]:
            why = str(check.get("text") or check.get("error") or "")
            return {"saved": False, "proposed": False, "text": "not proposed\n" + _tail(why)}
        self.working = text
        self._draft_validation = self.validation
        if note.strip():
            self.notes.append(note.strip())
        return {
            "saved": False,
            "proposed": True,
            "text": (
                "proposed, NOT saved: the person decides with Apply or Reject. get_spec and "
                "validate_spec now show your proposal.\n" + _tail(str(check.get("text", "")))
            ),
        }

    def stage_profile_checks(self, additions: list[dict]) -> bool:
        if self.working is not None or not additions:
            return False
        spec = json.loads(self.before)
        checks = spec.setdefault("checks", {})
        for item in additions:
            if any(
                old.get("table") == item["table"]
                and old.get("kind") == item["kind"]
                and set(old.get("columns", [])) == set(item["columns"])
                for old in checks.values()
            ):
                return False
            name = "profile_" + item["kind"]
            index = 1
            while f"{name}_{index}" in checks:
                index += 1
            checks[f"{name}_{index}"] = item
        return self._stage(json.dumps(spec, ensure_ascii=False), "Explorer + Quality")["proposed"]

    def stage_workflow(self, patch: dict, check: dict) -> bool:
        if self.working is not None or not self.before:
            return False
        spec = json.loads(self.before)
        if not _valid_check(check, spec) or check.get("severity") not in ("warn", "error"):
            return False
        spec.setdefault("steps", []).extend(patch["steps"])
        spec.setdefault("outputs", {}).update(patch["outputs"])
        checks = spec.setdefault("checks", {})
        name = "rows_" + check["table"]
        if name in checks:
            return False
        checks[name] = check
        note = "Builder + Quality"
        if any(o.get("load") for o in patch["outputs"].values()):
            note += " + Loader (bersyarat)"
        return self._stage(json.dumps(spec, ensure_ascii=False), note)["proposed"]

    def compile_checks(self, raw: str) -> str | None:
        if self.working is not None or not self.before or not isinstance(raw, str):
            return "invalid"
        try:
            decision = json.loads(raw, object_pairs_hook=_unique_fields)
        except (ValueError, RecursionError):
            return "invalid"
        if (
            not isinstance(decision, dict)
            or decision.keys() != {"version", "additions"}
            or type(decision["version"]) is not int
            or decision["version"] != self.base_version
        ):
            return "contract"
        spec = json.loads(self.before)
        checks = spec.setdefault("checks", {})
        missing = set(spec.get("sources", {})) | {step["id"] for step in spec.get("steps", [])}
        missing.difference_update(check.get("table") for check in checks.values())
        additions = decision["additions"]
        if isinstance(additions, dict) and additions.keys() == {"clarify"}:
            reason = additions["clarify"]
            if not isinstance(reason, str) or reason not in QUALITY_QUESTIONS:
                return "contract"
            self.clarification = reason
            return None
        if additions is None:
            return "insufficient"
        if not isinstance(additions, list) or len(additions) != len(missing):
            return "coverage"
        index = 1
        for check in additions:
            if (
                not isinstance(check, dict)
                or not isinstance(check.get("table"), str)
                or check["table"] not in missing
            ):
                return "coverage"
            if check.get("severity") not in ("warn", "error") or not _valid_check(check, spec):
                return "parameters"
            missing.remove(check["table"])
            prefix = "rows" if check["kind"] == "row_count" else "required"
            while f"{prefix}_{index}" in checks:
                index += 1
            checks[f"{prefix}_{index}"] = check
        if not additions:
            return None
        staged = self._stage(
            json.dumps(spec, ensure_ascii=False, indent=2),
            "Pemeriksaan yang diusulkan model",
        )["proposed"]
        return None if staged else "validation"

    def propose_missing_checks(self, version: int) -> dict:
        if version != self.base_version or not self.before or self.working is not None:
            return {"error": "Versi spec berbeda atau draft sudah berubah. Baca ulang spec."}
        spec = json.loads(self.before)
        tables = [*spec.get("sources", {}), *(step["id"] for step in spec.get("steps", []))]
        checks = spec.setdefault("checks", {})
        covered = {check.get("table") for check in checks.values()}
        missing = [table for table in tables if table not in covered]
        if not missing:
            return {"proposed": False}
        index = 1
        for table in missing:
            while f"rows_{index}" in checks:
                index += 1
            checks[f"rows_{index}"] = {
                "kind": "row_count",
                "table": table,
                "min": 1,
                "severity": "warn",
            }
        note = "Peringatan jika tabel yang belum memiliki pemeriksaan kosong"
        result = self._stage(json.dumps(spec, ensure_ascii=False, indent=2), note)
        if not result["proposed"]:
            return {"error": result["text"]}
        return {"proposed": True, "tables": missing}

    def _edit_spec(self, original: Callable[..., dict]) -> Callable[..., dict]:
        def edit_spec(patch_json: str, note: str = "") -> dict:
            if not self._current().strip():
                return {"error": "no spec saved yet; use save_spec for the first version"}
            try:
                spec = patch_spec(parse_spec(self._current()), patch_json)
            except SpecError as e:
                return {"error": str(e)}
            return self._stage(dump_spec(spec), note)

        edit_spec.__doc__ = (original.__doc__ or "") + _NOTE
        return edit_spec

    def _save_spec(self, original: Callable[..., dict]) -> Callable[..., dict]:
        def save_spec(spec_json: str, note: str = "") -> dict:
            try:
                spec = parse_spec(spec_json)
            except SpecError as e:
                return {"error": str(e)}
            if not spec.sources and not spec.steps:
                return {"error": "the spec has no sources and no steps; nothing was proposed"}
            return self._stage(dump_spec(spec), note)

        save_spec.__doc__ = (original.__doc__ or "") + _NOTE
        return save_spec

    def _get_spec(self, original: Callable[..., dict]) -> Callable[..., dict]:
        def get_spec(version: int = 0) -> dict:
            if version == 0 and self.working is not None:
                return {"version": self.base_version, "text": self.working, "proposed": True}
            return original(version)

        get_spec.__doc__ = original.__doc__
        return get_spec

    def _validate_spec(self, original: Callable[..., dict]) -> Callable[..., dict]:
        def validate_spec(spec_json: str = "") -> dict:
            if not spec_json and self.working is not None:
                spec_json = self.working
            result = original(spec_json)
            self.validation = _validation(result)
            if self.working is not None and spec_json == self.working:
                self._draft_validation = self.validation
            return result

        validate_spec.__doc__ = original.__doc__
        return validate_spec

    def proposal(self) -> dict | None:
        """What this turn changed, as a record the chat keeps; None when nothing changed."""
        if self.working is None or self.working == self.before:
            return None
        return {
            "id": uuid.uuid4().hex[:10],
            "status": "pending",
            "base_version": self.base_version,
            "note": "; ".join(self.notes),
            "before": self.before,
            "after": self.working,
            "changes": spec_changes(self.before, self.working),
            "validation": self._draft_validation,
        }


VALIDATE_TABLES = 4


def _tail(report: str) -> str:
    """Every problem line, but only the last few table listings: the model needs what is wrong
    and the columns of what it just built, not every table of a long pipeline again."""
    lines = report.splitlines()
    tables = [i for i, ln in enumerate(lines) if _is_table(ln)]
    cut = len(tables) - VALIDATE_TABLES
    if cut <= 0:
        return report
    hidden = set(tables[:cut])
    out = [ln for i, ln in enumerate(lines) if i not in hidden]
    out.insert(1, f"  ({cut} earlier tables not shown)")
    return "\n".join(out)


def _is_table(line: str) -> bool:
    """`  name: col, col` (a table and its columns), not `  steps.x: problem`."""
    if not line.startswith("  ") or line.startswith("   "):
        return False
    name, sep, _ = line.strip().partition(": ")
    return bool(sep) and "." not in name and " " not in name


_NOTE = (
    "\nIn this app the change is only PROPOSED: it is not saved. The person sees the "
    "difference and applies or rejects it."
)
