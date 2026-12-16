import json
import threading
from functools import wraps

import pytest
from test_api import CSV, SPEC, Script, call, reply
from test_audit_agent import completed

from moyung_flow import factual
from moyung_flow.agent import Agent
from moyung_flow.workspace import Workspace

FILTER = "Apa kondisi filter big pada spec tersimpan?"
OUTPUTS = "Tampilkan input setiap output"
CSV_Q = "Sebutkan nama CSV dan kolom F1"
TYPES = "Apa tipe kolom F1?"
COLS = [{"name": "Item", "type": "VARCHAR"}, {"name": "Qty", "type": "BIGINT"}]
GOOD = {
    FILTER: {"kind": "filter", "step": "big", "condition": '"Qty" > 1'},
    OUTPUTS: {"kind": "outputs", "mappings": [{"output": "big_out", "input": "big"}]},
    CSV_Q: {"kind": "csv", "file_id": "F1", "filename": "sales.csv", "columns": ["Item", "Qty"]},
    TYPES: {"kind": "types", "file_id": "F1", "columns": COLS},
}


@pytest.fixture
def project(tmp_path):
    ws = Workspace(tmp_path)
    ws.create("job")
    tools = ws.tools("job")
    tools.add_file(ws.save_upload("job", "sales.csv", CSV), "sales.csv", "sales")
    assert tools.save_spec(json.dumps(SPEC))["version"] == 1
    return ws, tools


def agent(tools, send, **kw):
    return Agent(
        tools, "m", send, focused_reads=True, evidence_first_facts=True, plan_first=False, **kw
    )


@pytest.mark.parametrize(
    "prompt,expected",
    [
        (FILTER, '"Qty" > 1'),
        (OUTPUTS, "big_out ← big"),
        (CSV_Q, "Nama: sales.csv; ID: F1; Item, Qty"),
        (TYPES, "Item VARCHAR, Qty BIGINT"),
    ],
)
def test_one_completion_model_answer_accepted(project, prompt, expected):
    _, tools = project
    raw = json.dumps(GOOD[prompt])
    script = Script(completed(raw))
    turn = agent(tools, script).turn([], prompt)
    assert len(script.sent) == 1 and "tools" not in script.sent[0]
    assert "response_format" not in script.sent[0]
    assert turn.reply == expected and turn.grounded and turn.decision_accepted
    assert turn.raw_decision == raw and turn.model_decision == GOOD[prompt]
    assert [(t["tool"], t["origin"]) for t in turn.trace] == [
        ("workbook_map" if prompt in {CSV_Q, TYPES} else "get_spec", "host")
    ]
    assert not turn.proposal and not turn.run_request and turn.stopped == "answer"
    assert "Nama:" not in script.sent[0]["messages"][1]["content"]


def test_prompt_carries_evidence_not_formatted_answer(project):
    _, tools = project
    script = Script(completed(json.dumps(GOOD[OUTPUTS])))
    agent(tools, script).turn([], OUTPUTS)
    payload = json.loads(script.sent[0]["messages"][1]["content"])
    assert payload["evidence"]["outputs"] == {"big_out": {"input": "big", "format": "parquet"}}
    assert "←" not in script.sent[0]["messages"][1]["content"]
    assert "checks" not in payload["evidence"]


@pytest.mark.parametrize(
    "prompt,bad,error",
    [
        (FILTER, {**GOOD[FILTER], "condition": '"Qty" > 2'}, "mismatch"),
        (FILTER, {**GOOD[FILTER], "step": "other"}, "mismatch"),
        (FILTER, {**GOOD[FILTER], "extra": 1}, "format"),
        (
            OUTPUTS,
            {"kind": "outputs", "mappings": [{"output": "big_out", "input": "sales"}]},
            "mismatch",
        ),
        (
            OUTPUTS,
            {"kind": "outputs", "mappings": [{"output": "big_out", "input": "big"}] * 2},
            "mismatch",
        ),
        (OUTPUTS, {"kind": "outputs", "mappings": [{"output": ["x"], "input": "big"}]}, "format"),
        (CSV_Q, {**GOOD[CSV_Q], "columns": ["Qty", "Item"]}, "mismatch"),
        (CSV_Q, {**GOOD[CSV_Q], "file_id": "F2"}, "mismatch"),
        (CSV_Q, {**GOOD[CSV_Q], "filename": "F1"}, "mismatch"),
        (CSV_Q, {**GOOD[FILTER]}, "kind"),
        (CSV_Q, {"kind": "unknown"}, "unknown"),
        (TYPES, {**GOOD[TYPES], "columns": COLS[::-1]}, "mismatch"),
        (TYPES, {**GOOD[TYPES], "columns": [COLS[0], {"name": "Qty", "type": "TEXT"}]}, "mismatch"),
        (TYPES, {**GOOD[TYPES], "columns": ["Item", "Qty"]}, "format"),
        (TYPES, {**GOOD[TYPES], "file_id": "F2"}, "mismatch"),
    ],
)
def test_wrong_model_answer_not_replaced(project, prompt, bad, error):
    _, tools = project
    turn = agent(tools, Script(completed(json.dumps(bad)))).turn([], prompt)
    assert turn.stopped == "error" and not turn.grounded and not turn.decision_accepted
    assert turn.decision_errors == [error] and "tidak cocok" in turn.reply
    assert GOOD[prompt].get("condition", "@@") not in turn.reply


@pytest.mark.parametrize(
    "raw,error",
    [
        ("Kondisinya Qty > 1", "format"),
        ('{"kind":"filter","kind":"filter"}', "format"),
        ("[]", "format"),
    ],
)
def test_unparseable_decisions(project, raw, error):
    _, tools = project
    turn = agent(tools, Script(completed(raw))).turn([], FILTER)
    assert turn.decision_errors == [error] and turn.stopped == "error"


def test_fenced_json_accepted_and_raw_kept(project):
    _, tools = project
    raw = "```json\n" + json.dumps(GOOD[FILTER]) + "\n```"
    turn = agent(tools, Script(completed(raw))).turn([], FILTER)
    assert turn.decision_accepted and turn.raw_decision == raw


@pytest.mark.parametrize("mode", ["length", "tool_calls", "missing_finish"])
def test_incomplete_completion_rejected(project, mode):
    _, tools = project
    raw = json.dumps(GOOD[FILTER])
    response = completed(raw, "length" if mode == "length" else "stop")
    if mode == "tool_calls":
        response.choices[0].message.tool_calls = [call("get_spec", {})]
    if mode == "missing_finish":
        response = reply(raw)
    turn = agent(tools, Script(response)).turn([], FILTER)
    assert turn.stopped == "error" and turn.decision_errors == ["incomplete"]
    assert len(turn.trace) == 1


@pytest.mark.parametrize("mode", ["spec", "file"])
def test_evidence_changed_during_completion(project, mode):
    ws, tools = project
    prompt = FILTER if mode == "spec" else CSV_Q

    def send(**kwargs):
        if mode == "spec":
            ws.tools("job").save_spec(json.dumps({**SPEC, "checks": {}}), "changed")
        else:
            tools.provider.open(tools.job.state.files[0].id).write_bytes(
                CSV.replace(b"pen", b"pin")
            )
        return completed(json.dumps(GOOD[prompt]))

    turn = agent(tools, send).turn([], prompt)
    assert turn.stopped == "error" and turn.decision_errors == ["stale"] and not turn.grounded


@pytest.mark.parametrize("mode", ["partial", "missing", "offset_file"])
def test_insufficient_evidence_skips_model(project, monkeypatch, mode):
    _, tools = project
    prompt = FILTER
    if mode == "partial":
        original = tools.get_spec

        @wraps(original)
        def partial(version=0):
            return {**original(version), "truncated": True}

        monkeypatch.setattr(tools, "get_spec", partial)
    elif mode == "missing":
        prompt = "Apa kondisi filter unknown?"
    else:
        prompt = "Sebutkan nama CSV dan kolom F9"
    script = Script()
    turn = agent(tools, script).turn([], prompt)
    assert not script.sent and turn.stopped == "error" and not turn.grounded


def test_cancel_before_and_during(project):
    _, tools = project
    stop = threading.Event()
    stop.set()
    script = Script()
    turn = agent(tools, script, cancel=stop).turn([], FILTER)
    assert turn.stopped == "cancelled" and not script.sent and not turn.trace

    stop = threading.Event()

    def send(**kwargs):
        stop.set()
        return completed(json.dumps(GOOD[FILTER]))

    turn = agent(tools, send, cancel=stop).turn([], FILTER)
    assert turn.stopped == "cancelled" and not turn.grounded


def test_stream_shows_only_validated_answer(project, monkeypatch):
    _, tools = project
    monkeypatch.setenv("MOYUNG_FLOW_STREAM", "1")
    events = []
    bad = json.dumps({**GOOD[FILTER], "condition": "true"})
    agent(tools, Script(completed(bad)), on_event=lambda k, d: events.append((k, d))).turn(
        [], FILTER
    )
    assert not [d for k, d in events if k == "agent_delta"]
    events.clear()
    agent(
        tools,
        Script(completed(json.dumps(GOOD[FILTER]))),
        on_event=lambda k, d: events.append((k, d)),
    ).turn([], FILTER)
    assert [d["text"] for k, d in events if k == "agent_delta"] == ['"Qty" > 1']


def test_token_budget_opt_in(project):
    _, tools = project
    script = Script(completed(json.dumps(GOOD[FILTER])), completed(json.dumps(GOOD[FILTER])))
    agent(tools, script).turn([], FILTER)
    agent(tools, script, fact_tokens=160).turn([], FILTER)
    assert "max_completion_tokens" not in script.sent[0]
    assert script.sent[1]["max_completion_tokens"] == 160


def test_flag_off_keeps_focused_two_call_path(project):
    _, tools = project
    script = Script(reply(calls=[call("get_spec", {})]), reply("answer"))
    turn = Agent(tools, "m", script, focused_reads=True, plan_first=False).turn([], FILTER)
    assert len(script.sent) == 2 and turn.trace[0]["origin"] == "model"


@pytest.mark.parametrize("mode", ["history", "mixed", "delegate", "no_tools", "quality"])
def test_unrecognized_requests_keep_existing_routing(project, mode):
    _, tools = project
    prompt = {
        "mixed": "Apa kondisi filter big dan tampilkan semua kolom?",
        "delegate": "Delegasikan ke Builder: apa kondisi filter big?",
        "no_tools": "Tanpa tool, apa kondisi filter big?",
        "quality": "Buat cek semua tabel",
    }.get(mode, FILTER)
    history = [{"role": "user", "content": "x"}] if mode == "history" else []
    script = Script(reply(""))
    agent(tools, script).turn(history, prompt)
    assert script.sent and script.sent[0]["messages"][0]["content"] != factual.PROMPT


def test_check_helpers_cover_edges():
    assert factual.expected("outputs", "x", {"text": json.dumps({"outputs": {}})}) is None
    assert factual.expected("csv", "F1", {"text": "F1|a.xlsx|xlsx|1 columns\n  A INT"}) is None
    huge = {
        "version": 1,
        "text": json.dumps(
            {"steps": [{"id": "s", "node": "filter", "config": {"where": "x" * 20000}}]}
        ),
    }
    assert factual.bundle("filter", "s", huge) is None


def test_types_focused_path_and_unreferenced_fallback(project):
    _, tools = project
    script = Script(reply(calls=[call("workbook_map", {"file": "F1"})]), reply("x"))
    turn = Agent(tools, "m", script, focused_reads=True, plan_first=False).turn([], TYPES)
    assert {s["function"]["name"] for s in script.sent[0]["tools"]} == {"workbook_map"}
    assert "with its type" in script.sent[0]["messages"][0]["content"]
    assert turn.reply == "Item VARCHAR, Qty BIGINT"
    script = Script(reply(""))
    agent(tools, script).turn([], "Apa tipe kolom?")
    assert script.sent[0]["messages"][0]["content"] != factual.PROMPT


class Slow:
    """First request blocks until released; later requests answer at once."""

    def __init__(self, first, later, release=None):
        self.first, self.later = first, later
        self.release = release or threading.Event()
        self.count = 0
        self.lock = threading.Lock()

    def __call__(self, **kw):
        with self.lock:
            self.count += 1
            n = self.count
        if n == 1:
            self.release.wait(5)
            if isinstance(self.first, Exception):
                raise self.first
            return self.first
        if isinstance(self.later, Exception):
            raise self.later
        return self.later


def test_hedge_wins_when_first_request_stalls(project):
    _, tools = project
    good = completed(json.dumps(GOOD[FILTER]))
    slow = Slow(good, completed(json.dumps(GOOD[FILTER])))
    turn = agent(tools, slow, fact_hedge=0.05).turn([], FILTER)
    slow.release.set()
    assert turn.decision_accepted and turn.requests == 2 and slow.count == 2


def test_hedge_not_sent_for_fast_reply(project):
    _, tools = project
    script = Script(completed(json.dumps(GOOD[FILTER])))
    turn = agent(tools, script, fact_hedge=5).turn([], FILTER)
    assert turn.decision_accepted and turn.requests == 1 and len(script.sent) == 1


def test_hedge_still_validates_winner(project):
    _, tools = project
    bad = completed(json.dumps({**GOOD[FILTER], "condition": "true"}))
    slow = Slow(completed(json.dumps(GOOD[FILTER])), bad)
    turn = agent(tools, slow, fact_hedge=0.05).turn([], FILTER)
    slow.release.set()
    assert not turn.grounded and turn.decision_errors == ["mismatch"]


def test_hedge_errors(project):
    _, tools = project
    release = threading.Event()
    release.set()
    turn = agent(tools, Slow(RuntimeError("x"), None, release), fact_hedge=5).turn([], FILTER)
    assert turn.stopped == "error" and turn.requests == 0
    slow = Slow(RuntimeError("a"), RuntimeError("b"))
    turn = agent(tools, slow, fact_hedge=0.05).turn([], FILTER)
    slow.release.set()
    assert turn.stopped == "error" and slow.count == 2
    slow = Slow(completed(json.dumps(GOOD[FILTER])), RuntimeError("b"))
    threading.Timer(0.3, slow.release.set).start()
    turn = agent(tools, slow, fact_hedge=0.05).turn([], FILTER)
    assert turn.decision_accepted and turn.requests == 2


def test_hedge_cancel(project):
    _, tools = project
    stop = threading.Event()
    slow = Slow(completed(json.dumps(GOOD[FILTER])), completed(json.dumps(GOOD[FILTER])))
    threading.Timer(0.1, stop.set).start()
    turn = agent(tools, slow, fact_hedge=10, cancel=stop).turn([], FILTER)
    slow.release.set()
    assert turn.stopped == "cancelled" and slow.count == 1 and not turn.grounded


def prof(metric, value, column=None, fid="F1"):
    return json.dumps(
        {"kind": "profile", "file_id": fid, "metric": metric, "column": column, "value": value}
    )


@pytest.mark.parametrize(
    "prompt,raw,expected",
    [
        ("Berapa jumlah baris F1?", prof("rows", 3), "3"),
        ("How many rows in F1?", prof("rows", 3), "3"),
        ("Berapa baris duplikat dalam F1? Jawab angka saja.", prof("duplicates", 0), "0"),
        ("Berapa jumlah nilai unik Item F1?", prof("distinct", 3, "Item"), "3"),
        ("Berapa rata-rata qty di F1?", prof("mean", 2, "Qty"), "2"),
        ("Berapa nilai maksimum Qty F1?", prof("max", 3, "Qty"), "3"),
        ("What is the minimum of Qty in F1?", prof("min", 1, "Qty"), "1"),
    ],
)
def test_profile_one_completion(project, prompt, raw, expected):
    _, tools = project
    script = Script(completed(raw))
    turn = agent(tools, script).turn([], prompt)
    assert turn.decision_accepted and turn.reply == expected, turn.reply
    assert len(script.sent) == 1 and "tools" not in script.sent[0]
    assert [(t["tool"], t["origin"]) for t in turn.trace] == [("profile_region", "host")]
    assert json.loads(turn.trace[0]["args"]) == {"file": "F1", "ref": "F1"}


@pytest.mark.parametrize(
    "prompt,raw,error",
    [
        ("Berapa jumlah baris F1?", prof("rows", 4), "mismatch"),
        ("Berapa jumlah baris F1?", prof("duplicates", 3), "mismatch"),
        ("Berapa jumlah baris F1?", prof("rows", "3"), "format"),
        ("Berapa jumlah baris F1?", prof("rows", True), "format"),
        ("Berapa jumlah baris F1?", prof("rows", 3, fid="F2"), "mismatch"),
        ("Berapa jumlah nilai unik Item F1?", prof("distinct", 3, "Qty"), "mismatch"),
        ("Berapa rata-rata Qty F1?", prof("mean", 2.1, "Qty"), "mismatch"),
    ],
)
def test_profile_wrong_answer_rejected(project, prompt, raw, error):
    _, tools = project
    turn = agent(tools, Script(completed(raw))).turn([], prompt)
    assert turn.decision_errors == [error] and not turn.grounded and turn.stopped == "error"


@pytest.mark.parametrize(
    "prompt",
    ["Berapa jumlah nilai unik Harga F1?", "Berapa rata-rata Item F1?", "Berapa jumlah baris F9?"],
)
def test_profile_unanswerable_skips_model(project, prompt):
    _, tools = project
    script = Script()
    turn = agent(tools, script).turn([], prompt)
    assert not script.sent and turn.stopped == "error" and not turn.grounded


def test_profile_partial_basis_skips_model(project, monkeypatch):
    _, tools = project
    original = tools.profile_region

    @wraps(original)
    def sampled(file, ref, offset=0, budget=24000, depth="quick"):
        out = original(file, ref, offset, budget, depth)
        return {**out, "text": out["text"].replace("basis all rows", "basis sample 2 rows")}

    monkeypatch.setattr(tools, "profile_region", sampled)
    script = Script()
    assert agent(tools, script).turn([], "Berapa jumlah baris F1?").stopped == "error"
    assert not script.sent


@pytest.mark.parametrize(
    "prompt", ["Berapa jumlah baris F1 lalu jalankan pipeline?", "Profil F1: berapa rata-rata Qty?"]
)
def test_profile_routes_only_exact_requests(project, prompt):
    _, tools = project
    script = Script(reply(""))
    agent(tools, script).turn([], prompt)
    assert script.sent[0]["messages"][0]["content"] != factual.PROMPT


def test_profile_needs_fact_flag(project):
    _, tools = project
    script = Script(reply(""))
    Agent(tools, "m", script, focused_reads=True, plan_first=False).turn(
        [], "Berapa jumlah baris F1?"
    )
    assert "spawn_subagent" in {s["function"]["name"] for s in script.sent[0]["tools"]}
