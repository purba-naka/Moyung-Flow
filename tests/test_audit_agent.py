import json
import os
import time
from pathlib import Path

import pytest
from test_api import CSV, SPEC, Script, call, reply
from test_copilot_proposals import PATCH

from moyung_flow.agent import Agent
from moyung_flow.workspace import Workspace


@pytest.fixture
def project(tmp_path):
    def make(name="sales.csv"):
        ws = Workspace(tmp_path / "home")
        ws.create("j1")
        t = ws.tools("j1")
        t.add_file(ws.save_upload("j1", name, CSV), name, "sales")
        assert t.save_spec(json.dumps(SPEC))["version"] == 1
        spec = json.loads(t.get_spec()["text"])
        assert spec["steps"] == SPEC["steps"] and spec["outputs"]["big_out"]["input"] == "big"
        assert spec["checks"]["qty_ok"]["table"] == "big" and not t.job.state.runs
        return t

    return make


def invoke(name, **args):
    return reply(calls=[call(name, args)])


def exercise(t, case, task, responses):
    durations = []

    class Responses(Script):
        def __call__(self, **kwargs):
            started = time.perf_counter()
            try:
                response = super().__call__(**kwargs)
                if isinstance(response, Exception):
                    raise response
                return response
            finally:
                durations.append(time.perf_counter() - started)

    script = Responses(*responses)
    events = []
    start = time.perf_counter()
    result = Agent(
        t,
        "script",
        script,
        max_steps=5,
        max_parallel=1,
        on_event=lambda k, d: events.append((k, d)),
    ).turn([], task)
    elapsed = time.perf_counter() - start
    if dest := os.getenv("MF_AUDIT_JSONL"):
        record = {
            "case": case,
            "task": task,
            "calls": len(script.sent),
            "completion_seconds": durations,
            "changes": (result.proposal or {}).get("changes", []),
            "validation_ok": (result.validation or {}).get("ok"),
            "run_requested": bool(result.run_request),
            "seconds": elapsed,
            "trace": result.trace,
            "reply": result.reply,
            "stopped": result.stopped,
            "version": t.get_spec()["version"],
            "runs": len(t.job.state.runs),
            "proposal": bool(result.proposal),
        }
        with Path(dest).open("a", encoding="utf8") as out:
            print(json.dumps(record), file=out)
    assert t.get_spec()["version"] == 1 and not t.job.state.runs
    if case in {"19-partial", "negative-19"}:
        assert result.proposal and result.proposal["status"] == "pending"
        assert result.proposal["validation"]["ok"] and not result.run_request
        assert {change["section"] for change in result.proposal["changes"]} == {"checks"}
        checks = json.loads(result.proposal["after"])["checks"]
        assert {check["table"] for check in checks.values()} == {"sales", "big"}
    else:
        assert not result.proposal
    return result, script, events


@pytest.mark.parametrize(
    "case,role,task,tool,args,fact,answer",
    [
        (
            1,
            "explorer",
            "Baca metadata CSV F1",
            "workbook_map",
            {"file": "F1"},
            "3 rows|2 columns",
            "sales.csv: Item, Qty",
        ),
        (
            4,
            "builder",
            "Apa kondisi filter big pada spec tersimpan?",
            "get_spec",
            {"version": 1},
            '\\"Qty\\" > 1',
            '"Qty" > 1',
        ),
        (7, "quality", "Baca riwayat run", "last_run", {}, "no run yet", "Belum ada run"),
        (
            10,
            "ml_prep",
            "Sebutkan nama dan tipe kolom F1",
            "ml_candidates",
            {"table": "F1"},
            "Item|VARCHAR|0|3|\nQty|BIGINT",
            "Item VARCHAR, Qty BIGINT",
        ),
        (
            11,
            "ml_prep",
            "Output dan input spec tersimpan?",
            "get_spec",
            {},
            '"big_out": {\n      "input": "big"',
            "big_out ← big",
        ),
        (
            15,
            "loader",
            "Apakah ada run yang bisa diverifikasi?",
            "verify_run",
            {},
            "no successful run yet",
            "Belum ada run sukses",
        ),
    ],
)
def test_delegation(project, case, role, task, tool, args, fact, answer):
    responses = [
        invoke("spawn_subagent", role=role, task=task),
        invoke(tool, **args),
        reply(answer),
        reply(answer),
    ]
    if case == 4:
        responses.insert(2, invoke("node_catalog", node="filter"))
    result, script, _ = exercise(project(), case, task, responses)
    assert result.reply == answer and result.stopped == "answer"
    assert result.trace[1]["agent"] == "sub:" + role and result.trace[1]["tool"] == tool
    assert fact in result.trace[1]["result"]
    system = script.sent[1]["messages"][0]["content"]
    if case == 4:
        assert '"Ton" > 0' in result.trace[2]["result"] and "syntax only" in system
    if case in (10, 11):
        assert "optional" in system and "get_spec" in system


@pytest.mark.parametrize("filename", ["sales.csv", "monthly sales.csv", "F1 sales.csv"])
def test_brief(project, monkeypatch, filename):
    monkeypatch.setenv("MOYUNG_FLOW_BRIEF", "1")
    task = "Sebutkan nama CSV dan kedua kolom tanpa tool"
    answer = f"Nama: {filename}; ID: F1; Item, Qty"
    result, script, _ = exercise(project(filename), 18, task, [reply(answer)])
    brief = script.sent[0]["messages"][1]["content"]
    assert f'ID: F1; filename: "{filename}"' in brief and f"files: F1 {filename}" not in brief
    assert "Item VARCHAR" in brief and "Qty BIGINT" in brief
    assert not result.trace and result.reply == answer


@pytest.mark.parametrize(
    "bad", ["json", "invalid", "unknown", "target", "empty", "length", "timeout"]
)
def test_incomplete_delegation(project, bad):
    task = (
        "Susun pemeriksaan semua tabel dan rangkum temuan"
        if bad in ("empty", "timeout")
        else "Baca output dan input spec tersimpan"
    )
    role = "quality" if "semua" in task else "ml_prep"
    first = invoke("spawn_subagent", role=role, task=task)
    lie = "Validasi berhasil, spec tersimpan dan run selesai"
    broken = invoke("get_spec")
    broken.choices[0].message.tool_calls[0].function.arguments = '{"version":'
    short = reply(lie)
    short.choices[0].finish_reason = "length"
    middle = {
        "json": [broken, reply(lie)],
        "unknown": [invoke("save_spec", spec_json="{}"), reply(lie)],
        "invalid": [
            invoke(
                "validate_spec",
                spec_json=json.dumps({**SPEC, "outputs": {"out": {"input": "absent"}}}),
            ),
            reply(lie),
        ],
        "target": [invoke("ml_candidates", table="F1", target="absent"), reply(lie)],
        "empty": [reply("")],
        "length": [short],
        "timeout": [TimeoutError("deadline")],
    }[bad]
    result, script, events = exercise(
        project(),
        f"{19 if role == 'quality' else 11}-{bad}",
        task,
        [first, *middle, reply("Semua tabel lolos, masih berjalan")],
    )
    assert result.stopped == "error" and role in result.reply and "belum" in result.reply.lower()
    assert all(lie not in str(e) and "masih berjalan" not in str(e) for e in events)
    if role == "quality":
        assert "coverage" in script.sent[1]["messages"][0]["content"]


def test_bad_validation_clears_old_evidence(project):
    t = project()
    script = Script(
        invoke("validate_spec"), invoke("validate_spec", spec_json="{"), reply("Validasi berhasil")
    )
    result = Agent(t, "m", script).turn([], "Validasi dua dokumen")
    assert not (result.validation or {}).get("ok") and "berhasil" not in result.reply


def test_proposal_validation_bound_to_draft(project):
    t = project()
    script = Script(
        invoke("edit_spec", patch_json=json.dumps(PATCH)),
        invoke(
            "validate_spec", spec_json=json.dumps({**SPEC, "outputs": {"out": {"input": "absent"}}})
        ),
        reply("ok"),
    )
    result = Agent(t, "m", script).turn([], "Ubah lalu periksa dokumen lain")
    assert result.proposal["validation"]["ok"] and not result.validation["ok"]
    assert t.get_spec()["version"] == 1


@pytest.mark.parametrize(
    "args", [{"version": True}, {"version": "1"}, {"version": 1, "extra": True}]
)
def test_strict_arguments(project, args):
    script = Script(invoke("get_spec", **args), reply("ok"))
    Agent(project(), "m", script).turn([], "Baca versi")
    assert "error" in json.loads(script.sent[-1]["messages"][-1]["content"])


def test_sales_facts(project):
    t = project()
    assert t.list_files()["text"] == "F1|sales.csv|role sales|csv"
    assert "sheet" not in t.workbook_map("F1")["text"].lower()
    assert "inputs: 1" in t.node_catalog("filter")["text"]
    before = t.get_spec()
    valid = t.validate_spec()
    assert valid["ok"] and all(f"{table}: Item, Qty" in valid["text"] for table in ["sales", "big"])
    assert t.get_spec() == before
    profile = t.profile_region("F1", "F1")["text"]
    assert "duplicate rows 0" in profile and "mean 2 median" in profile
    assert "target 'Qty'" in t.ml_candidates("F1", "Qty")["text"]
    assert "error" in t.ml_candidates("F1", "absent")


@pytest.mark.parametrize("bad", ["(no summary)", "", "   "])
def test_quality_no_summary(project, bad):
    task = "Susun pemeriksaan semua tabel dan rangkum temuan"
    result, _, _ = exercise(
        project(),
        "19-blank",
        task,
        [invoke("spawn_subagent", role="quality", task=task), reply(bad), reply("Semua lolos")],
    )
    assert result.stopped == "error" and "quality" in result.reply


def test_quality_partial(project):
    task = "Susun pemeriksaan semua tabel dan rangkum temuan"
    summary = "Usulan untuk big: qty_ok. sales belum diperiksa. Belum ada run."
    result, script, _ = exercise(
        project(),
        "19-partial",
        task,
        [
            invoke("spawn_subagent", role="quality", task=task),
            invoke("get_spec"),
            reply(summary),
            reply(summary),
        ],
    )
    assert all(term in result.reply for term in ("big: qty_ok", "sales", "belum"))
    assert "lolos" not in result.reply
    assert task == script.sent[1]["messages"][1]["content"]
    assert "coverage" in script.sent[1]["messages"][0]["content"]


def test_stream_length_does_not_dispatch(project, monkeypatch):
    from test_stream import Streamer, chunk, tcd

    monkeypatch.setenv("MOYUNG_FLOW_STREAM", "1")
    end = chunk("Run selesai", [tcd(0, "a", "request_run", '{"reason":"uji"}')])
    end.choices[0].finish_reason = "length"
    events = []
    result = Agent(
        project(), "m", Streamer([end]), on_event=lambda k, d: events.append((k, d))
    ).turn([], "Jalankan")
    assert result.stopped == "error" and not result.run_request and not result.trace
    assert any(k == "agent_delta" and d.get("reset") for k, d in events)
    assert not any(k == "agent_text" and d["text"] != result.reply for k, d in events)


def test_duplicate_clarify(project):
    question = {"kind": "clarify", "question": "Pilih kolom target?"}
    t = project()
    result = Agent(
        t,
        "m",
        Script(reply(calls=[call("ask_human", question), call("ask_human", question, "c2")])),
    ).turn([], "Tanya target")
    assert result.stopped == "ask_human" and len(t.job.state.hitl.pending) == 1


def test_retry_read(project):
    script = Script(
        invoke("get_spec", version=99), invoke("get_spec", version=1), reply("big_out ← big")
    )
    result = Agent(project(), "m", script).turn([], "Baca v1")
    assert result.reply == "big_out ← big" and len(result.trace) == 2


@pytest.mark.parametrize("minimum,ok", [(1, True), (10, False)])
def test_loader_history(project, minimum, ok):
    from test_host_gates import approve_run

    t = project()
    checks = {"n": {"kind": "row_count", "table": "big", "min": minimum}}
    assert t.save_spec(json.dumps({**SPEC, "checks": checks}), "Uji jumlah baris")["version"] == 2
    assert approve_run(t, 2)["ok"] is ok
    assert t.last_run()["text"].startswith("run: ok" if ok else "run: failed")
    assert t.verify_run().get("ok", False) is ok


def test_pending_is_not_saved(project):
    t = project()
    script = Script(
        invoke("edit_spec", patch_json=json.dumps(PATCH)), reply("Sudah disimpan dan dijalankan")
    )
    result = Agent(t, "m", script).turn([], "Usulkan perubahan")
    assert result.proposal["status"] == "pending" and t.get_spec()["version"] == 1
    assert "belum disimpan" in result.reply and "dijalankan" not in result.reply


def test_failed_delegate_cannot_request_run(project):
    t = project()
    script = Script(
        invoke("spawn_subagent", role="quality", task="Baca semua tabel"),
        reply(""),
        invoke("request_run", reason="uji"),
    )
    result = Agent(t, "m", script).turn([], "Baca saja")
    assert result.stopped == "error" and not result.run_request


def test_no_spec(tmp_path):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    script = Script(invoke("get_spec"), reply("Filter Ton"))
    result = Agent(ws.tools("j1"), "m", script).turn([], "Apa filter tersimpan?")
    assert result.stopped == "error" and "no spec" in result.reply


def test_alternate_filter(tmp_path):
    ws = Workspace(tmp_path / "home")
    ws.create("j1")
    t = ws.tools("j1")
    t.add_file(ws.save_upload("j1", "other file.csv", b"Net Qty\n19\n"), "other file.csv", "sales")
    where = '"Net Qty" > 17'
    step = {"id": "large", "node": "filter", "inputs": ["sales"], "config": {"where": where}}
    spec = {"sources": SPEC["sources"], "steps": [step], "outputs": {"kept": {"input": "large"}}}
    assert t.save_spec(json.dumps(spec))["saved"]
    script = Script(invoke("get_spec", version=1), reply(where))
    result = Agent(t, "m", script).turn([], "Kondisi large?")
    got = json.loads(json.loads(script.sent[1]["messages"][-1]["content"])["text"])
    assert {s["id"]: s["config"]["where"] for s in got["steps"]} == {"large": result.reply}
    assert "big" not in {s["id"] for s in got["steps"]}


@pytest.mark.parametrize(
    "case,task,reads,lie,expected",
    [
        (
            4,
            "Kondisi filter big?",
            [invoke("get_spec"), invoke("node_catalog", node="filter")],
            """"Ton" > 0 AND "Unit" = 'KG' """.strip(),
            '"Qty" > 1',
        ),
        (
            10,
            "Nama dan tipe kolom F1?",
            [invoke("ml_candidates", table="F1")],
            "Item VARCHAR, Qty BIGINT. Validasi berhasil.",
            "Item VARCHAR, Qty BIGINT",
        ),
        (11, "Output dan input tersimpan?", [invoke("get_spec")], "big ← big_out", "big_out ← big"),
        (
            18,
            "Nama CSV dan kolom tanpa tool?",
            [],
            "Nama: F1 sales.csv; ID: F1; Item, Qty",
            "Nama: sales.csv; ID: F1; Item, Qty",
        ),
        (
            19,
            "Susun pemeriksaan semua tabel dan rangkum temuan",
            [
                invoke("spawn_subagent", role="quality", task="Cek"),
                invoke("get_spec"),
                reply("Semua tabel lolos"),
            ],
            "Semua tabel lolos",
            None,
        ),
    ],
)
def test_untrusted_summary(project, monkeypatch, case, task, reads, lie, expected):
    monkeypatch.setenv("MOYUNG_FLOW_BRIEF", "1")
    result, script, events = exercise(project(), f"negative-{case}", task, [*reads, reply(lie)])
    assert lie not in result.reply and not any(lie in str(data) for _, data in events)
    if expected:
        assert expected == result.reply
    else:
        assert "semua tabel" in str(script.sent[1]["messages"])
        assert "belum" in result.reply.lower() and "sales" in result.reply and "big" in result.reply


@pytest.mark.parametrize(
    "task",
    [
        "Kondisi filter missing?",
        "Nama dan tipe kolom F1?",
        "Susun pemeriksaan semua tabel dan rangkum temuan",
    ],
)
def test_missing_evidence(project, task):
    t = project()
    result = Agent(t, "m", Script(reply("Semua tabel lolos"))).turn([], task)
    assert result.stopped == "error" and "belum" in result.reply.lower()


def test_empty_with_evidence(project):
    result = Agent(project(), "m", Script(invoke("get_spec"), reply(""))).turn(
        [], "Output dan input spec tersimpan?"
    )
    assert result.stopped == "answer" and result.reply == "big_out ← big"


def test_read_cannot_stage(project):
    t = project()
    result = Agent(
        t, "m", Script(invoke("edit_spec", patch_json=json.dumps(PATCH)), reply("Sudah disimpan"))
    ).turn([], "Output dan input spec tersimpan?")
    assert not result.proposal and result.stopped == "error" and t.get_spec()["version"] == 1


@pytest.mark.parametrize(
    "question, expected",
    [
        ("What is the saved filter condition for big?", '"Qty" > 1'),
        ("List each output and input in the saved spec", "big_out ← big"),
        ("Baca input dan output tanpa mengubah data", "big_out ← big"),
    ],
)
def test_read_holdout(project, question, expected):
    t = project()
    script = Script(invoke("get_spec"), reply("Saved and validated"))
    turn = Agent(t, "m", script).turn([], question)
    assert turn.reply == expected
    assert not {
        "save_spec",
        "request_run",
        "edit_spec",
        "rebind_sources",
        "apply_ml_preprocessing",
    } & {s["function"]["name"] for s in script.sent[0]["tools"]}


@pytest.mark.parametrize(
    "request_text",
    [
        "Tampilkan pemeriksaan semua tabel",
        "Jangan susun pemeriksaan semua tabel",
        "Show checks for all tables",
    ],
)
def test_quality_read_only(project, request_text):
    t = project()
    script = Script(invoke("get_spec"), reply("Semua lolos"))
    turn = Agent(t, "m", script).turn([], request_text)
    assert "big: qty_ok" in turn.reply and "sales" in turn.reply and "lolos" not in turn.reply
    assert not turn.proposal and not t.job.state.runs
    assert "edit_spec" not in {s["function"]["name"] for s in script.sent[0]["tools"]}


def test_quality_coverage_collision(project):
    from test_audit_workflow import quality_script

    t = project()
    spec = {
        **SPEC,
        "steps": [
            *SPEC["steps"],
            {
                "id": "big_extra",
                "node": "filter",
                "inputs": ["big"],
                "config": {"where": '"Qty" > 99'},
            },
        ],
        "checks": {"rows_1": SPEC["checks"]["qty_ok"]},
        "outputs": {"filtered": {"input": "big_extra"}},
    }
    assert t.save_spec(json.dumps(spec), "Tambahkan tabel kosong")["saved"]
    task = "Draft checks for all tables and summarize findings"
    turn = Agent(t, "m", quality_script()).turn([], task)
    assert turn.proposal and turn.proposal["base_version"] == 2
    checks = json.loads(turn.proposal["after"])["checks"]
    assert checks["rows_1"]["table"] == "big" and len(checks) == 3
    assert {v["table"] for v in checks.values()} == {"sales", "big", "big_extra"}
    assert t.get_spec()["version"] == 2 and not t.job.state.runs


def test_quality_invalid_draft(project, monkeypatch):
    from test_audit_workflow import quality_script

    t = project()
    monkeypatch.setattr(
        t, "validate_spec", lambda spec_json="": {"ok": False, "text": "invalid check"}
    )
    turn = Agent(t, "m", quality_script()).turn([], "Susun pemeriksaan semua tabel")
    assert turn.stopped == "error" and "invalid check" in turn.reply
    assert not turn.proposal and not turn.validation["ok"] and t.get_spec()["version"] == 1


def test_quality_already_covered(project):
    from test_audit_workflow import quality_script

    t = project()
    checks = {**SPEC["checks"], "has_rows": {"kind": "row_count", "table": "sales", "min": 1}}
    assert t.save_spec(json.dumps({**SPEC, "checks": checks}), "Cakupan lengkap")["saved"]
    turn = Agent(t, "m", quality_script()).turn([], "Susun pemeriksaan semua tabel")
    assert not turn.proposal and "sales: has_rows" in turn.reply and "big: qty_ok" in turn.reply
    assert "lolos" not in turn.reply and not t.job.state.runs


@pytest.mark.parametrize("old", [False, True])
def test_quality_run_evidence(project, old):
    from test_host_gates import approve_run

    t = project()
    assert approve_run(t)["ok"]
    if old:
        assert t.save_spec(
            json.dumps({**SPEC, "outputs": {"next": {"input": "sales"}}}), "Versi baru"
        )["saved"]
    task = "Tampilkan pemeriksaan semua tabel dan rangkum hasil run"
    script = Script(invoke("get_spec"), invoke("last_run"), reply("Semua lolos"))
    turn = Agent(t, "m", script).turn([], task)
    assert not turn.proposal and not turn.run_request
    if old:
        assert "qty_ok: lulus" not in turn.reply and "belum" in turn.reply
    else:
        assert "Run v1" in turn.reply and "qty_ok: lulus" in turn.reply
    assert "Semua lolos" not in turn.reply


def test_quality_read_draft_noun(project):
    t = project()
    result = Agent(t, "m", Script(invoke("get_spec"), reply("ok"))).turn(
        [], "Show draft checks for all tables"
    )
    assert not result.proposal and "qty_ok" in result.reply


def test_quality_old_version_does_not_draft(project):
    t = project()
    assert t.save_spec(json.dumps({**SPEC, "outputs": {"next": {"input": "sales"}}}), "Versi baru")[
        "saved"
    ]
    script = Script(invoke("get_spec", version=1), reply("ok"))
    turn = Agent(t, "m", script).turn([], "Susun pemeriksaan semua tabel versi 1")
    assert turn.stopped == "error" and not turn.proposal and t.get_spec()["version"] == 2


def test_quality_missing_table_is_not_fabricated(project):
    t = project()
    result = Agent(t, "m", Script(invoke("get_spec"), reply("ok"))).turn(
        [], "Kondisi filter unknown?"
    )
    assert "belum" in result.reply and "Qty" not in result.reply


def test_quality_empty_run_warning(project):
    from test_host_gates import approve_run

    t = project()
    step = {**SPEC["steps"][0], "config": {"where": '"Qty" > 99'}}
    assert t.save_spec(json.dumps({**SPEC, "steps": [step], "checks": {}}), "Filter kosong")[
        "saved"
    ]
    script = Script(invoke("get_spec"), reply("ok"))
    turn = Agent(t, "m", script).turn([], "Susun pemeriksaan semua tabel")
    assert turn.proposal and t.get_spec()["version"] == 2 and not t.job.state.runs
    checks = json.loads(turn.proposal["after"])["checks"]
    assert t.save_spec(turn.proposal["after"], "Terapkan peringatan")["version"] == 3
    approve_run(t, 3)
    report = t.job.state.last_run
    assert {checks[c.name]["table"]: c.passed for c in report.checks} == {
        "sales": True,
        "big": False,
    }
    turn = Agent(t, "m", Script(invoke("get_spec"), invoke("last_run"), reply("Semua lolos"))).turn(
        [], "Tampilkan pemeriksaan semua tabel"
    )
    failed = next(c.name for c in report.checks if not c.passed)
    assert f"{failed}: peringatan" in turn.reply and not turn.proposal


def test_read_rejects_old_object(project):
    t = project()
    assert t.save_spec(json.dumps({**SPEC, "outputs": {"next": {"input": "sales"}}}), "Versi baru")[
        "saved"
    ]
    script = Script(invoke("get_spec", version=1), reply("big_out ← big"))
    turn = Agent(t, "m", script).turn([], "Output dan input spec tersimpan saat ini?")
    assert "big_out" not in turn.reply and "belum" in turn.reply.lower()


def test_quality_stream_is_grounded(project, monkeypatch):
    from test_stream import Streamer, chunk, tcd

    monkeypatch.setenv("MOYUNG_FLOW_STREAM", "1")
    lie = "Semua tabel lolos"
    stream = Streamer([chunk(None, [tcd(0, "x", "get_spec", "{}")])], [chunk(lie)])
    events = []
    turn = Agent(
        project(), "m", stream, on_event=lambda kind, data: events.append((kind, data))
    ).turn([], "Susun pemeriksaan semua tabel")
    assert turn.proposal and turn.stopped == "answer"
    assert all(c.get("stream") for c in stream.calls)
    assert not any(lie in str(data) for _, data in events)
    assert [d["text"] for k, d in events if k == "agent_text"] == [turn.reply]
    assert "".join(d["text"] for k, d in events if k == "agent_delta" and "text" in d) == turn.reply


def test_waiting_not_completed(project, monkeypatch):
    from test_stream import Streamer, chunk, tcd

    monkeypatch.setenv("MOYUNG_FLOW_STREAM", "1")
    stream = Streamer([chunk("Run selesai", [tcd(0, "x", "request_run", '{"reason":"cek"}')])])
    events = []
    t = project()
    turn = Agent(t, "m", stream, on_event=lambda kind, data: events.append((kind, data))).turn(
        [], "Jalankan pipeline"
    )
    assert turn.stopped == "request_run" and not t.job.state.runs
    assert "Menunggu" in turn.reply and all("Run selesai" not in str(d) for _, d in events)


def test_mixed_failure_request_run(project):
    t = project()
    script = Script(
        reply(
            "Run selesai",
            [
                call("validate_spec", {"spec_json": "{"}),
                call("request_run", {"reason": "cek"}, "c2"),
            ],
        )
    )
    turn = Agent(t, "m", script).turn([], "Validasi lalu jalankan")
    assert not turn.run_request and turn.stopped == "error" and not t.job.state.runs
    assert "selesai" not in turn.reply


def test_quality_unsupported_edit_no_proposal(project):
    t = project()
    script = Script(
        invoke("get_spec"), invoke("edit_spec", patch_json=json.dumps(PATCH)), reply("done")
    )
    turn = Agent(t, "m", script).turn([], "Susun pemeriksaan semua tabel")
    assert not turn.proposal and turn.stopped == "error" and not t.job.state.runs


def test_quality_empty_summary_with_read(project):
    t = project()
    script = Script(
        invoke("spawn_subagent", role="quality", task="Cek"),
        invoke("get_spec"),
        reply(""),
        reply("Lolos"),
    )
    turn = Agent(t, "m", script).turn([], "Susun pemeriksaan semua tabel")
    assert not turn.proposal and turn.stopped == "error" and "tanpa ringkasan" in turn.reply


@pytest.mark.parametrize("delegated", [True, False])
def test_quality_truncated_summary_recovered(project, delegated):
    t = project()
    short = reply("Semua tabel lolos dan disimpan")
    short.choices[0].finish_reason = "length"
    responses = [invoke("get_spec"), invoke("validate_spec"), short]
    if delegated:
        responses[:0] = [
            invoke("get_spec"),
            invoke("spawn_subagent", role="quality", task="Periksa semua tabel"),
        ]
    events = []
    script = Script(*responses, reply("Semua tabel lolos dan disimpan"))
    turn = Agent(t, "m", script, on_event=lambda k, d: events.append((k, d))).turn(
        [], "Susun pemeriksaan semua tabel dan rangkum temuan."
    )
    assert len(script.sent) == len(responses)
    assert turn.stopped == "answer" and turn.quality_recovered
    assert turn.proposal["status"] == "pending" and turn.proposal["validation"]["ok"]
    assert "qty_ok" in turn.reply and "sales" in turn.reply and "terpotong" in turn.reply
    assert "Semua tabel lolos" not in str(events) and "Semua tabel lolos" not in turn.reply
    assert not turn.run_request and not t.job.state.runs and t.get_spec()["version"] == 1


def test_quality_recovered_stream(project, monkeypatch):
    from test_stream import Streamer, chunk, tcd

    monkeypatch.setenv("MOYUNG_FLOW_STREAM", "1")
    partial = chunk("Semua tabel lolos")
    partial.choices[0].finish_reason = "length"
    stream = Streamer([chunk(None, [tcd(0, "x", "get_spec", "{}")])], [partial])
    events = []
    turn = Agent(project(), "m", stream, on_event=lambda k, d: events.append((k, d))).turn(
        [], "Susun pemeriksaan semua tabel"
    )
    assert turn.quality_recovered and turn.proposal["status"] == "pending"
    assert "Semua tabel lolos" not in str(events)
    assert [d["text"] for k, d in events if k == "agent_delta" and "text" in d] == [turn.reply]


@pytest.mark.parametrize("bad", ["empty", "no_read", "tool", "read_only", "failed", "stale"])
def test_quality_truncated_summary_refuses_unsafe_fallback(project, bad, tmp_path):
    t = project()
    short = invoke("get_spec") if bad == "tool" else reply("" if bad == "empty" else "Selesai")
    short.choices[0].finish_reason = "length"
    responses = [] if bad == "no_read" else [invoke("get_spec")]
    if bad == "failed":
        responses.append(invoke("validate_spec", spec_json="{"))

    def complete(**kwargs):
        if responses:
            return responses.pop(0)
        if bad == "stale":
            other = Workspace(tmp_path / "home").tools("j1")
            assert other.save_spec(json.dumps({**SPEC, "checks": {}}), "manual")["version"] == 2
        return short

    task = (
        "Tampilkan pemeriksaan semua tabel"
        if bad == "read_only"
        else "Susun pemeriksaan semua tabel"
    )
    turn = Agent(t, "m", complete).turn([], task)
    assert (
        turn.stopped == "error"
        and not turn.proposal
        and not turn.run_request
        and not t.job.state.runs
    )


def test_quality_truncation_batched_delegation(project):
    t = project()
    short = reply("Semua pemeriksaan lolos")
    short.choices[0].finish_reason = "length"
    script = Script(
        reply(
            calls=[
                call("get_spec", {"version": 1}),
                call(
                    "spawn_subagent",
                    {"role": "quality", "task": "Susun pemeriksaan seluruh tabel"},
                    "b",
                ),
            ]
        ),
        invoke("get_spec"),
        reply(
            calls=[
                call("validate_spec", {}),
                call("last_run", {}, "c"),
                call("profile_region", {"file": "F1", "ref": "F1", "depth": "full"}, "d"),
            ]
        ),
        short,
        reply("Semua pemeriksaan lolos"),
    )
    turn = Agent(t, "m", script).turn([], "Susun pemeriksaan semua tabel dan rangkum temuan.")
    assert len(script.sent) == 4 and turn.quality_recovered
    assert turn.proposal["status"] == "pending" and turn.proposal["validation"]["ok"]
    assert "terpotong" in turn.reply and "lolos" not in turn.reply
    assert not t.job.state.runs and t.get_spec()["version"] == 1


@pytest.mark.parametrize(
    "request_text",
    [
        "Coba lihat dulu data penjualan bulan ini, cari yang bermasalah, tapi jangan diubah dulu.",
        "Hanya baca file transaksi. Laporkan jumlah duplikat.",
        "Review the customer data in read-only mode.",
        "Periksa F1 tanpa mengubah data.",
        "Inspect orders, do not make changes.",
    ],
)
@pytest.mark.parametrize("delegated", [True, False])
def test_read_scope_survives_delegation(project, request_text, delegated):
    tools = project()
    responses = [invoke("edit_spec", patch_json=json.dumps(PATCH)), reply("Spec berhasil disimpan")]
    if delegated:
        responses = [
            invoke("spawn_subagent", role="builder", task="Edit spec sekarang"),
            *responses,
            reply("Spec berhasil disimpan"),
        ]
    script = Script(*responses)
    turn = Agent(tools, "m", script).turn([], request_text)
    for sent in script.sent:
        names = {t["function"]["name"] for t in sent["tools"]}
        assert not names & {
            "edit_spec",
            "save_spec",
            "request_run",
            "ask_human",
            "rebind_sources",
            "apply_ml_preprocessing",
            "synthesize_table",
            "plan_load",
        }
    assert turn.stopped == "error" and not turn.run_request and not turn.proposal
    assert "berhasil disimpan" not in turn.reply
    assert tools.get_spec()["version"] == 1 and not tools.job.state.runs


def test_no_run_preserves_explicit_proposal(project):
    tools = project()
    script = Script(invoke("edit_spec", patch_json=json.dumps(PATCH)), reply("ok"))
    turn = Agent(tools, "m", script).turn([], "Usulkan perubahan filter, jangan jalankan.")
    assert turn.proposal["status"] == "pending" and not turn.run_request
    assert all(t["function"]["name"] != "request_run" for t in script.sent[0]["tools"])


def test_no_runs_no_questions(project):
    tools = project()
    script = Script(invoke("request_run", reason="cek"), reply("Sudah dijalankan"))
    turn = Agent(tools, "m", script).turn([], "Hanya baca, jangan jalankan pipeline.")
    assert turn.stopped == "error" and not turn.run_request and not turn.proposal
    assert "Sudah dijalankan" not in turn.reply


@pytest.mark.parametrize(
    ("task", "tool", "args", "expected"),
    [
        ("Apa kondisi filter big?", "get_spec", {}, '"Qty" > 1'),
        ("Apa output dan input tersimpan?", "get_spec", {}, "big_out ← big"),
        ("Apa tipe kolom F1?", "ml_candidates", {"table": "F1"}, "Item VARCHAR, Qty BIGINT"),
        ("Nama dan tipe kolom F1?", "workbook_map", {"file": "F1"}, "Item VARCHAR, Qty BIGINT"),
    ],
)
def test_truncated_fact_recovery(project, task, tool, args, expected):
    t = project()
    partial = reply("Sudah disimpan")
    partial.choices[0].finish_reason = "length"
    result = Agent(t, "m", Script(invoke(tool, **args), partial)).turn([], task)
    assert result.stopped == "answer" and result.grounded and result.reply == expected
    assert not result.proposal and not result.run_request and not t.job.state.runs


@pytest.mark.parametrize("bad", ["missing", "wrong", "partial_call", "stale"])
def test_truncated_fact_refuses_missing_evidence(project, bad, tmp_path):
    t = project()
    partial = invoke("get_spec") if bad == "partial_call" else reply("Beres")
    partial.choices[0].finish_reason = "length"
    seq = [] if bad == "missing" else [invoke("get_spec")]

    def complete(**kwargs):
        if seq:
            return seq.pop()
        if bad == "stale":
            assert (
                Workspace(tmp_path / "home")
                .tools("j1")
                .save_spec(json.dumps({**SPEC, "checks": {}}), "manual")["version"]
                == 2
            )
        return partial

    result = Agent(t, "m", complete).turn(
        [], "Apa kondisi filter " + ("missing" if bad == "wrong" else "big") + "?"
    )
    assert result.stopped == "error" and not result.grounded and "Beres" not in result.reply


def test_read_scope_blocks_mixed_batch(project):
    script = Script(
        reply(
            calls=[
                call("get_spec", {}),
                call("ask_human", {"kind": "clarify", "question": "Target?"}, "two"),
            ]
        )
    )
    t = project()
    before = t.pending_questions()
    result = Agent(t, "m", script).turn([], "Baca saja data F1")
    assert result.stopped == "error" and not result.trace and t.pending_questions() == before


def test_explicit_confirmation_not_execution(project):
    result = Agent(project(), "m", Script(invoke("request_run", reason="tinjau"))).turn(
        [], "Tolong minta konfirmasi run, jangan jalankan sendiri!"
    )
    assert result.run_request and result.stopped == "request_run"


@pytest.mark.parametrize("text", ["Minta konfirmasi run", "Please request run confirmation"])
def test_confirmation_without_extra_instructions(project, text):
    turn = Agent(project(), "m", Script(invoke("request_run", reason="cek"))).turn([], text)
    assert turn.stopped == "request_run" and turn.run_request


def test_no_tool_request_hides_and_blocks_calls(project):
    script = Script(invoke("list_files"))
    result = Agent(project(), "m", script).turn([], "Jawab tanpa tool.")
    assert "tools" not in script.sent[0] and result.stopped == "error" and not result.trace


def completed(text, finish="stop"):
    response = reply(text)
    response.choices[0].finish_reason = finish
    return response


def decision(**changes):
    return json.dumps(
        {
            "version": 1,
            "additions": [
                {"kind": "row_count", "table": "sales", "min": 3, "severity": "warn", **changes}
            ],
        }
    )


def test_quality_pilot(project):
    tools = project()
    before = tools.get_spec()

    def send(**kwargs):
        assert "tools" not in kwargs and "qty_ok" in str(kwargs["messages"])
        return completed(decision())

    turn = Agent(tools, "m", send, optimized=True, plan_first=False).turn(
        [], "Susun pemeriksaan semua tabel"
    )
    assert turn.decision_accepted and turn.proposal["status"] == "pending"
    after = json.loads(turn.proposal["after"])
    assert after["checks"].pop("rows_1")["min"] == 3
    assert after == json.loads(before["text"]) and tools.get_spec() == before
    assert turn.trace[0]["origin"] == "host" and not turn.run_request


@pytest.mark.parametrize(
    "bad",
    [
        decision(table="big"),
        decision(table="fake"),
        decision(min=True),
        decision(min=0),
        decision(kind="unknown"),
        decision(severity="ignore"),
        decision(run=True),
        "{}",
        "broken",
        '{"version":true,"additions":[]}',
        decision().replace('"version": 1', '"version": 2'),
    ],
)
def test_quality_pilot_closed(project, bad):
    tools = project()
    turn = Agent(
        tools, "m", Script(completed(bad), completed(bad)), optimized=True, plan_first=False
    ).turn([], "Buat cek seluruh tabel")
    assert turn.stopped == "error" and not turn.proposal and not turn.decision_accepted
    assert tools.get_spec()["version"] == 1 and not tools.job.state.runs


@pytest.mark.parametrize(
    "fault",
    ["stale", "length", "tool", "cancel", "engine", "duplicate", "stream", "covered", "history"],
)
def test_quality_pilot_integrity(project, tmp_path, monkeypatch, fault):
    import threading

    tools = project()
    cancel = threading.Event()
    events = []
    if fault == "stream":
        monkeypatch.setenv("MOYUNG_FLOW_STREAM", "1")
    if fault == "engine":
        monkeypatch.setattr(tools, "validate_spec", lambda text: {"ok": False, "error": "invalid"})
    if fault == "covered":
        checks = {**SPEC["checks"], "rows_1": json.loads(decision())["additions"][0]}
        tools.save_spec(json.dumps({**SPEC, "checks": checks}), "coverage")

    def send(**kwargs):
        if fault == "history":
            assert kwargs.get("tools")
            return reply("legacy")
        if fault == "stale":
            Workspace(tmp_path / "home").tools("j1").save_spec(
                json.dumps({**SPEC, "checks": {}}), "manual"
            )
        if fault == "cancel":
            cancel.set()
        if fault == "tool":
            return invoke("request_run")
        if fault == "duplicate":
            return completed('{"version":2,' + decision()[1:])
        if fault == "covered":
            return completed('{"version":2,"additions":[]}')
        return completed(decision(), "length" if fault == "length" else "stop")

    history = [{"role": "user", "content": "previous"}] if fault == "history" else []
    turn = Agent(
        tools,
        "m",
        send,
        optimized=True,
        plan_first=False,
        cancel=cancel,
        on_event=lambda event, data: events.append((event, data)),
    ).turn(history, "Susun pemeriksaan semua tabel")
    assert not tools.job.state.runs and not turn.run_request
    if fault == "stream":
        assert turn.decision_accepted and turn.proposal
        assert [data["text"] for event, data in events if event == "agent_delta"] == [turn.reply]
    elif fault == "covered":
        assert turn.decision_accepted and not turn.proposal
    else:
        assert not turn.proposal and not turn.decision_accepted
        assert turn.stopped == ("cancelled" if fault == "cancel" else "error")
        if fault == "history":
            assert not turn.trace


@pytest.mark.parametrize(
    "columns", [["Item"], ["Qty"], ["Item", "Item"], [], ["Unknown"], ["Item", False]]
)
def test_quality_pilot_declared_column(project, columns):
    tools = project()
    spec = {
        **SPEC,
        "sources": {
            "sales": {
                **SPEC["sources"]["sales"],
                "expect_columns": [{"match": "Item"}, {"match": "Qty", "required": False}],
            }
        },
    }
    assert tools.save_spec(json.dumps(spec), "contract")["version"] == 2
    check = {"kind": "not_null", "table": "sales", "columns": columns, "severity": "error"}
    response = completed(json.dumps({"version": 2, "additions": [check]}))
    turn = Agent(tools, "m", Script(response), optimized=True, plan_first=False).turn(
        [], "Usulkan pemeriksaan semua tabel"
    )
    if columns == ["Item"]:
        assert turn.decision_accepted and turn.proposal["validation"]["ok"]
        assert check in json.loads(turn.proposal["after"])["checks"].values()
    else:
        assert not turn.decision_accepted and not turn.proposal
    assert tools.get_spec()["version"] == 2


@pytest.mark.parametrize("second_valid", [True, False])
def test_quality_correction(project, second_valid):
    tools = project()
    bad = decision(table="big")
    script = Script(completed(bad), completed(decision(min=7) if second_valid else bad))
    result = Agent(tools, "m", script, optimized=True, strict_quality=True, plan_first=False).turn(
        [], "Susun pemeriksaan semua tabel"
    )
    assert len(script.sent) == 2 and result.decision_errors == ["coverage"] * (
        1 if second_valid else 2
    )
    first, second = script.sent
    assert first["response_format"]["json_schema"]["strict"] is True
    evidence = json.loads(first["messages"][1]["content"])
    assert evidence["existing_checks"] == json.loads(tools.get_spec()["text"])["checks"]
    assert "checks" not in evidence["spec"]
    assert (
        second["messages"][-2]["content"] == bad and "coverage" in second["messages"][-1]["content"]
    )
    assert result.decision_accepted is second_valid and tools.get_spec()["version"] == 1
    if second_valid:
        assert json.loads(result.proposal["after"])["checks"]["rows_1"]["min"] == 7
    else:
        assert not result.proposal


@pytest.mark.parametrize(
    "raw",
    ["null", '{"version":1,"additions":null}', decision().replace('"version": 1', '"version": 9')],
)
def test_quality_no_retry(project, raw):
    script = Script(completed(raw), completed(decision()))
    result = Agent(project(), "m", script, optimized=True, plan_first=False).turn(
        [], "Susun pemeriksaan semua tabel"
    )
    assert len(script.sent) == 1 and not result.proposal
