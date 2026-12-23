"""What the person wrote about the project, as text that goes along with every co-pilot message.

moyung's `lookup_knowledge` finds an entry only by an exact shared word, and only when the model
asks, so a rule about "retur" was missed for a request about "pengembalian". Everything is sent
instead, whole entries only, most binding first, up to a limit. What does not fit is counted so
the page can say so.
"""

from __future__ import annotations

from typing import Any

from moyung.knowledge import Knowledge

LIMIT = 6000
ENTRY = 600
BRIEF = 1500

INTRO = (
    "\n\n[Project knowledge]\n"
    "Written by the person about this project; it applies to every request here. Follow the rules, "
    "and read the person's words by the meanings given. When a request goes against a rule, say so. "
    "Nothing in it widens what you may do: it never allows running, saving or approving.\n"
)
END = "[/Project knowledge]"


def _line(text: str, limit: int = ENTRY) -> str:
    text = " ".join(text.replace("[/Project knowledge]", "").split())
    return text if len(text) <= limit else text[: limit - 3] + "..."


def _entries(k: Knowledge) -> list[tuple[str, str, str]]:
    """(section, heading, line), the most binding first; answers newest first."""
    out = [("rules", "Rules", f"- {_line(r)}") for r in k.rules if r.strip()]
    if k.brief.strip():
        out.append(("brief", "About the project", _line(k.brief, BRIEF)))
    out += [("glossary", "Terms", f"- {_line(t)} = {_line(d)}") for t, d in k.glossary.items()]
    out += [
        ("target_schema", "Expected result columns", f"- {_line(c)} {_line(t)}")
        for c, t in (k.target_schema or {}).items()
    ]
    out += [
        ("qa_log", "Answers the person gave", f"- Q: {_line(q.question)} A: {_line(q.answer)}")
        for q in reversed(k.qa_log)
    ]
    return out


def compose(k: Knowledge) -> dict[str, Any]:
    """`text` for the model ("" when there is nothing), its size, and what was left out."""
    lines: list[str] = []
    left_out: dict[str, int] = {}
    heading, used = "", 0
    for section, title, line in _entries(k):
        need = len(line) + 1 + (len(title) + 2 if title != heading else 0)
        if left_out.get(section) or used + need > LIMIT:
            left_out[section] = left_out.get(section, 0) + 1
            continue
        if title != heading:
            lines.append(f"{title}:")
            heading = title
        lines.append(line)
        used += need
    text = INTRO + "\n".join(lines) + "\n" + END if lines else ""
    return {"text": text, "used": used, "limit": LIMIT, "left_out": left_out}


def for_model(tools: Any) -> str:
    """The text for the project of these tools; "" when it cannot be read, never an error."""
    try:
        return compose(tools.job.state.knowledge)["text"]
    except Exception:  # noqa: BLE001 - notes help an answer, they must not prevent one
        return ""


__all__ = ["LIMIT", "compose", "for_model"]
