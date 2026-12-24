"""Backend for the Playwright suite: the real app on a fresh temp data dir, with a scripted
LLM so agent tests are deterministic and need no key. Not collected by pytest.

The fake model reads the last user message:
- contains "ubah spec": proposes a filter change with edit_spec, validates it, answers.
- contains "spec rusak": proposes a change that fails validation (the agent answers with the reason).
- contains "cek spec": calls validate_spec on the saved spec and answers.
- contains "minta run": calls list_files, then request_run, then stops.
- contains "tanya": calls ask_human (clarify) and stops.
- contains "sub-agent": spawns an explorer sub-agent that calls list_files.
- contains "alirkan": answers "Jawaban mengalir pelan" as a slow token stream when stream=True.
- otherwise: calls job_summary, then answers with markdown that quotes the result.
"""

from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from types import SimpleNamespace as NS

import uvicorn
from fake_warehouse import FakeWarehouse

from moyung_flow.api import create_app


def _call(name: str, args: dict, cid: str) -> NS:
    return NS(id=cid, function=NS(name=name, arguments=json.dumps(args)))


def _reply(text: str = "", calls: list | None = None) -> NS:
    return NS(
        choices=[NS(message=NS(content=text, tool_calls=calls or []))], usage=NS(total_tokens=42)
    )


STREAM_WORDS = ["Jawaban ", "mengalir ", "pelan ", "sekali ", "ke ", "layar."]


def _slow_stream():
    for w in STREAM_WORDS:
        time.sleep(0.5)
        yield NS(choices=[NS(delta=NS(content=w, tool_calls=None))], usage=None)


def fake_completion(**kw) -> NS:
    msgs = kw["messages"]
    users = [m for m in msgs if m["role"] == "user"]
    last_user = users[-1]["content"].lower() if users else ""
    if "alirkan" in last_user:
        return _slow_stream() if kw.get("stream") else _reply("".join(STREAM_WORDS))
    tool_msgs = [m for m in msgs if m["role"] == "tool"]
    after_user = msgs[max(i for i, m in enumerate(msgs) if m["role"] == "user") :]
    done = [m for m in after_user if m["role"] == "tool"]
    system = msgs[0]["content"]
    if "sub-agent of Moyung Flow" in system:
        if not done:
            return _reply(calls=[_call("list_files", {}, "s1")])
        return _reply("**explorer**: file terdaftar sudah dipetakan")
    if "sub-agent" in last_user:
        if not done:
            return _reply(
                calls=[_call("spawn_subagent", {"role": "explorer", "task": "petakan file"}, "c1")]
            )
        return _reply("Sub-agent selesai memetakan file.")
    if "ubah spec" in last_user:
        patch = {
            "steps": [
                {
                    "id": "big",
                    "node": "filter",
                    "inputs": ["sales"],
                    "config": {"where": '"Qty" > 2'},
                }
            ]
        }
        if not done:
            return _reply(
                calls=[
                    _call(
                        "edit_spec",
                        {"patch_json": json.dumps(patch), "note": "naikkan ambang"},
                        "e1",
                    )
                ]
            )
        if len(done) == 1:
            return _reply(calls=[_call("validate_spec", {}, "e2")])
        return _reply("Saya usulkan ambang Qty > 2 pada langkah big.")
    if "spec rusak" in last_user:
        bad = {
            "steps": [
                {"id": "big", "node": "filter", "inputs": ["tidak_ada"], "config": {"where": "x"}}
            ]
        }
        if not done:
            return _reply(calls=[_call("edit_spec", {"patch_json": json.dumps(bad)}, "b1")])
        return _reply("Usulan saya ditolak validator; spec tidak diubah.")
    if "cek spec" in last_user:
        if not done:
            return _reply(calls=[_call("validate_spec", {}, "v1")])
        return _reply("Spec yang tersimpan valid.")
    if "minta run" in last_user:
        if not done:
            return _reply(calls=[_call("list_files", {}, "c1")])
        return _reply(
            "Saya minta run.", [_call("request_run", {"reason": "cek hasil filter"}, "c2")]
        )
    if "tanya" in last_user:
        return _reply(
            calls=[
                _call(
                    "ask_human",
                    {"kind": "choose", "question": "Satuan qty?", "options": ["ton", "kg"]},
                    "c1",
                )
            ]
        )
    if not done:
        return _reply(calls=[_call("job_summary", {}, "c1")])
    first = json.loads(tool_msgs[-1]["content"]).get("text", "").splitlines()[0]
    return _reply(f"Ringkasan:\n- **job**: `{first[:60]}`\n- selesai")


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    home = tempfile.mkdtemp(prefix="mf-e2e-")
    # A Databricks that lives in memory: sends really move rows, to nowhere. A table called T_GAGAL
    # always fails, with the token in the driver's message, which must never reach the page.
    os.environ |= {
        "DATABRICKS_SERVER_HOSTNAME": "e2e.cloud.databricks.com",
        "DATABRICKS_HTTP_PATH": "/sql/1.0/warehouses/e2e",
        "DATABRICKS_TOKEN": "dapi-e2e-rahasia",
        "DATABRICKS_CATALOG": "workspace",
        "DATABRICKS_SCHEMA": "default",
        "DATABRICKS_VOLUME": "/Volumes/workspace/default/moyung",
    }
    warehouse = FakeWarehouse()
    warehouse.pause = 0.12
    warehouse.fault(r"COPY INTO .*T_GAGAL", "disk full for Bearer dapi-e2e-rahasia", times=999)
    app = create_app(home, completion=fake_completion, warehouse_opener=warehouse.connect)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
