from __future__ import annotations

import json
import threading
import time

import pytest
from fastapi.testclient import TestClient
from moyung.tools import JobTools
from test_api import CSV, SPEC, Script, call, reply, wait_idle

from moyung_flow.api import EDITOR_NOTE, UI_TOOLS, create_app

ROUTES = [
    ("GET", "/api/jobs/{j}", None),
    ("GET", "/api/jobs/{j}/gates", None),
    ("GET", "/api/jobs/{j}/profile?file=F1", None),
    ("GET", "/api/jobs/{j}/knowledge", None),
    ("PATCH", "/api/jobs/{j}/knowledge", {}),
    ("POST", "/api/jobs/{j}/load/plan", {}),
    ("POST", "/api/jobs/{j}/load/record", {"output": "o", "status": "ok", "rows": 1}),
    ("GET", "/api/jobs/{j}/scan-log", None),
    ("POST", "/api/jobs/{j}/files", None),
    ("GET", "/api/jobs/{j}/flow", None),
    ("GET", "/api/jobs/{j}/spec", None),
    ("PUT", "/api/jobs/{j}/spec", {"spec_json": "{}"}),
    ("PATCH", "/api/jobs/{j}/spec", {"patch": {}, "note": "n"}),
    ("POST", "/api/jobs/{j}/spec/validate", None),
    ("POST", "/api/jobs/{j}/tools/get_spec", {}),
    ("GET", "/api/jobs/{j}/runs/last", None),
    ("POST", "/api/jobs/{j}/runs", None),
    ("DELETE", "/api/jobs/{j}/run-requests", None),
    ("POST", "/api/jobs/{j}/approve", {"checkpoint": "after_spec"}),
    ("POST", "/api/jobs/{j}/answer", {"question_id": "q", "reply": "r"}),
    ("GET", "/api/jobs/{j}/chat", None),
    ("POST", "/api/jobs/{j}/chat", {"message": "m"}),
    ("PUT", "/api/jobs/{j}/watch", {"folder": ".", "role": "r"}),
    ("DELETE", "/api/jobs/{j}/watch", None),
    ("POST", "/api/jobs/{j}/watch/scan", None),
    ("GET", "/api/jobs/{j}/events", None),
]


@pytest.fixture
def raw(tmp_path):
    return TestClient(create_app(tmp_path / "home"), raise_server_exceptions=False)


@pytest.fixture
def make(tmp_path):
    def build(script=None, **kw):
        return TestClient(create_app(tmp_path / "home", completion=script, **kw))

    return build


@pytest.fixture
def c(make):
    client = make()
    client.post("/api/jobs", json={"id": "j1", "title": "Sales"})
    r = client.post("/api/jobs/j1/files", params={"role": "sales"}, files={"file": ("s.csv", CSV)})
    assert r.status_code == 201
    return client


def send(client, method, path, body):
    if path.endswith("/files"):
        return client.post(path, files={"file": ("a.csv", CSV)})
    return client.request(method, path, json=body)


def route_cases(job_id, bugs):
    out = []
    for method, path, body in ROUTES:
        marks = [bugs[path]] if path in bugs else []
        out.append(
            pytest.param(method, path.format(j=job_id), body, marks=marks, id=f"{method} {path}")
        )
    return out


@pytest.mark.parametrize(("method", "path", "body"), route_cases("nope", {}))
def test_every_job_route_is_404_for_a_missing_job(raw, method, path, body):
    r = send(raw, method, path, body)
    assert r.status_code == 404, r.text
    assert not (raw.app.state.ws.root / "jobs" / "nope").exists()


@pytest.mark.parametrize(
    ("method", "path", "body"),
    route_cases(
        "Bad",
        {},
    ),
)
def test_every_job_route_is_404_for_an_invalid_job_id(raw, method, path, body):
    assert send(raw, method, path, body).status_code == 404


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("POST", "/api/jobs", {}),
        ("POST", "/api/jobs", {"id": 5}),
        ("PATCH", "/api/jobs/j1/knowledge", {"brief": 3}),
        ("PATCH", "/api/jobs/j1/knowledge", {"qa_log": []}),
        ("PATCH", "/api/jobs/j1/knowledge", {"rules": "x"}),
        ("POST", "/api/jobs/j1/load/record", {"output": "o"}),
        ("POST", "/api/jobs/j1/load/record", {"output": "o", "status": "ok", "rows": "many"}),
        ("POST", "/api/jobs/j1/load/plan", ["not", "a", "dict"]),
        ("PUT", "/api/jobs/j1/spec", {}),
        ("PATCH", "/api/jobs/j1/spec", {"patch": "x", "note": "n"}),
        ("PATCH", "/api/jobs/j1/spec", {"note": "n"}),
        ("POST", "/api/jobs/j1/approve", {}),
        ("POST", "/api/jobs/j1/answer", {"question_id": "q"}),
        ("POST", "/api/jobs/j1/chat", {}),
        ("PUT", "/api/jobs/j1/watch", {"folder": "."}),
        ("POST", "/api/jobs/j1/tools/get_spec", [1]),
        ("GET", "/api/jobs/j1/profile", None),
        ("GET", "/api/jobs/j1/spec?version=abc", None),
    ],
)
def test_bad_bodies_are_422(c, method, path, body):
    assert c.request(method, path, json=body).status_code == 422


def test_create_job_duplicate_and_bad_id_are_422(c):
    assert c.post("/api/jobs", json={"id": "j1"}).status_code == 422
    assert c.post("/api/jobs", json={"id": "UPPER"}).status_code == 422
    assert c.post("/api/jobs", json={"id": "j2"}).json() == {"id": "j2", "title": "j2"}
    assert [j["id"] for j in c.get("/api/jobs").json()] == ["j1", "j2"]


BLOCKED_TOOLS = sorted(n for n in dir(JobTools) if not n.startswith("__") and n not in UI_TOOLS)


@pytest.mark.parametrize("name", [*BLOCKED_TOOLS, "nonexistent", "__class__", "__init__"])
def test_tools_outside_the_whitelist_are_403(c, name):
    r = c.post(f"/api/jobs/j1/tools/{name}", json={})
    assert r.status_code == 403 and "not open to the UI" in r.json()["detail"]


def test_blocked_tools_cover_the_dangerous_ones():
    assert {"run_pipeline", "approve", "answer", "add_file", "record_load", "ask_human"} <= set(
        BLOCKED_TOOLS
    )
    assert "_open_all" in BLOCKED_TOOLS


@pytest.mark.parametrize("name", sorted(UI_TOOLS))
def test_whitelisted_tools_all_exist_on_jobtools(name):
    assert callable(getattr(JobTools, name))


def test_tool_route_with_wrong_args_returns_the_tool_error(c):
    r = c.post("/api/jobs/j1/tools/list_files", json={"bogus": 1})
    assert r.status_code == 200 and "unexpected keyword argument" in r.json()["error"]


def test_tool_route_typeerror_from_the_call_is_422(c, monkeypatch):
    def strict(self):
        raise TypeError("bad call")

    monkeypatch.setattr(JobTools, "list_files", strict)
    r = c.post("/api/jobs/j1/tools/list_files", json={})
    assert r.status_code == 422 and r.json()["detail"] == "bad call"


def test_tool_route_without_body_uses_no_args(c):
    assert "s.csv" in c.post("/api/jobs/j1/tools/list_files").json()["text"]


def test_health_and_user_from_env(c, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_USER", "dewi")
    h = c.get("/api/health").json()
    assert h["ok"] is True and h["user"] == "dewi" and h["model"]
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    c.post("/api/jobs/j1/approve", json={"checkpoint": "after_spec"})
    assert c.get("/api/jobs/j1").json()["approvals"]["after_spec"]["by"] == "dewi"


def test_model_comes_from_env(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_MODEL", "openai/x")
    c = TestClient(create_app(tmp_path))
    assert c.get("/api/health").json()["model"] == "openai/x"
    assert c.get("/api/settings").json()["model"]["MOYUNG_FLOW_MODEL"] == "openai/x"


def test_home_defaults_to_env(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_HOME", str(tmp_path / "envhome"))
    c = TestClient(create_app())
    assert c.get("/api/settings").json()["workspace"]["MOYUNG_FLOW_HOME"] == str(
        tmp_path / "envhome"
    )


@pytest.mark.parametrize(
    ("openai", "anthropic", "is_set"),
    [
        ("sk-openai-123", None, False),  # default model is anthropic: an OpenAI key cannot serve it
        (None, "sk-ant-456", True),
        ("sk-o-1", "sk-a-2", True),
        (None, None, False),
    ],
)
def test_settings_never_leak_api_keys(c, monkeypatch, openai, anthropic, is_set):
    for var, val in (("OPENAI_API_KEY", openai), ("ANTHROPIC_API_KEY", anthropic)):
        if val:
            monkeypatch.setenv(var, val)
        else:
            monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("OPENAI_API_BASE", "http://local:1234")
    body = c.get("/api/settings").text
    s = json.loads(body)
    assert s["model"]["api_key_set"] is is_set
    for val in (openai, anthropic):
        if val:
            assert val not in body
    assert s["model"]["OPENAI_API_BASE"] == "http://local:1234"
    assert s["workspace"]["watch_interval_s"] is None
    assert s["watch_extensions"][0] == ".xlsx"
    assert set(s["subagents"]) == {"explorer", "builder", "quality", "ml_prep", "loader"}
    assert {"approve", "answer", "add_file", "add_connection", "record_load"} <= set(
        s["never_for_models"]
    )


def test_job_detail_shape(c):
    j = c.get("/api/jobs/j1").json()
    assert j["id"] == "j1" and j["title"] == "Sales" and len(j["files"]) == 1
    assert j["spec_version"] is None and j["has_ml"] is False and j["running"] is False
    assert j["editor_usage"] == {} and j["last_run_error"] is None and j["watch"] is None


def test_upload_without_role_registers_the_file_without_a_role(c):
    r = c.post("/api/jobs/j1/files", files={"file": ("x.csv", CSV)})
    assert r.status_code == 201 and "for role" not in r.json()["text"]
    assert len(c.get("/api/jobs/j1").json()["files"]) == 2


def test_upload_of_an_unreadable_file_is_422(c):
    r = c.post("/api/jobs/j1/files", params={"role": "x"}, files={"file": ("b.xlsx", b"junk")})
    assert r.status_code == 422 and "cannot be opened" in r.json()["detail"]


def test_get_spec_versions(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps({**SPEC, "checks": {}})})
    assert c.get("/api/jobs/j1/spec").json()["version"] == 2
    assert c.get("/api/jobs/j1/spec", params={"version": 1}).json()["version"] == 1
    assert c.get("/api/jobs/j1/spec", params={"version": 99}).status_code == 422


def test_put_spec_default_note_and_refusal_keeps_version(c):
    r = c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)}).json()
    assert r["saved"] is True and r["version"] == 1
    hist = c.post("/api/jobs/j1/tools/spec_history", json={}).json()["text"]
    assert "edited in the editor" in hist
    bad = c.put("/api/jobs/j1/spec", json={"spec_json": "{bad"})
    assert bad.status_code == 422 and "Invalid JSON" in bad.json()["detail"]
    assert c.get("/api/jobs/j1").json()["spec_version"] == 1


@pytest.mark.parametrize(
    "note", ["edited in the json editor", "edited in the JSON editor ", "", "other"]
)
def test_editor_usage_counts_only_the_exact_note(c, note):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC), "note": note})
    changed = {**SPEC, "checks": {}}
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(changed), "note": note})
    assert c.get("/api/jobs/j1").json()["editor_usage"] == {}


def test_editor_usage_counts_first_save_and_each_changed_section(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC), "note": EDITOR_NOTE})
    use = c.get("/api/jobs/j1").json()["editor_usage"]
    assert use["saves"] == 1 and set(use["sections"]) == {"sources", "steps", "checks", "outputs"}
    two = {**SPEC, "checks": {}, "outputs": {"big_out": {"input": "big", "format": "csv"}}}
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(two), "note": EDITOR_NOTE})
    use = c.get("/api/jobs/j1").json()["editor_usage"]
    assert use["saves"] == 2 and use["sections"]["checks"] == 2 and use["sections"]["outputs"] == 2
    assert use["sections"]["sources"] == 1


def test_editor_usage_ignores_unchanged_and_refused_saves(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC), "note": EDITOR_NOTE})
    same = c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC), "note": EDITOR_NOTE})
    assert same.status_code == 422
    bad = {**SPEC, "sources": {"sales": {"kind": "csv", "file_role": "ghost"}}}
    r = c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(bad), "note": EDITOR_NOTE})
    assert r.status_code == 422
    assert c.get("/api/jobs/j1").json()["editor_usage"]["saves"] == 1


def test_patch_spec_success_and_identical_patch(c):
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    same = c.patch("/api/jobs/j1/spec", json={"patch": {"outputs": SPEC["outputs"]}, "note": "n"})
    assert same.status_code == 422
    out = {"big_out": {"input": "big", "format": "csv"}}
    r = c.patch("/api/jobs/j1/spec", json={"patch": {"outputs": out}, "note": "csv out"})
    assert r.status_code == 200 and r.json()["version"] == 2


def test_validate_with_and_without_body(c):
    assert c.post("/api/jobs/j1/spec/validate").status_code == 422
    ok = c.post("/api/jobs/j1/spec/validate", json={"spec_json": json.dumps(SPEC)})
    assert ok.status_code == 200 and "ok" in ok.json()["text"]
    c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(SPEC)})
    assert c.post("/api/jobs/j1/spec/validate").status_code == 200


def test_flow_and_last_run_before_any_spec(c):
    assert c.get("/api/jobs/j1/flow").json() == {"nodes": [], "edges": []}
    last = c.get("/api/jobs/j1/runs/last").json()
    assert last["report"] is None and isinstance(last["text"], str)


def test_load_plan_ignores_unknown_keys_and_record_errors_map_to_422(c):
    r = c.post("/api/jobs/j1/load/plan", json={"platform": "snowflake", "output": "x", "evil": 1})
    assert r.status_code == 422 and "evil" not in r.json()["detail"]
    rec = c.post("/api/jobs/j1/load/record", json={"output": "ghost", "status": "ok", "rows": 1})
    assert rec.status_code == 422


@pytest.mark.parametrize("conflict", [True, False])
def test_tool_errors_map_to_409_on_conflict_else_422(c, monkeypatch, conflict):
    def fake(self, checkpoint, by, ref=""):
        return {"error": "stale", "conflict": conflict}

    monkeypatch.setattr(JobTools, "approve", fake)
    r = c.post("/api/jobs/j1/approve", json={"checkpoint": "after_spec"})
    assert r.status_code == (409 if conflict else 422) and r.json()["detail"] == "stale"


def test_answer_unknown_question_is_422(c):
    assert (
        c.post("/api/jobs/j1/answer", json={"question_id": "q9", "reply": "x"}).status_code == 422
    )


def test_approve_unknown_checkpoint_is_422(c):
    assert c.post("/api/jobs/j1/approve", json={"checkpoint": "nope"}).status_code == 422


def test_a_second_run_while_one_is_going_is_409(c, monkeypatch):
    release = threading.Event()
    entered = threading.Event()

    def slow(self):
        entered.set()
        release.wait(10)
        return {"ok": True, "text": "done"}

    monkeypatch.setattr(JobTools, "run_pipeline", slow)
    assert c.post("/api/jobs/j1/runs").json()["started"] is True
    assert entered.wait(5)
    assert c.get("/api/jobs/j1").json()["running"] is True
    r = c.post("/api/jobs/j1/runs")
    assert r.status_code == 409 and "already going" in r.json()["detail"]
    release.set()
    wait_idle(c)


def test_a_finished_run_clears_requests_and_last_error(c, monkeypatch):
    c.app.state.ws.update_meta(
        "j1", lambda m: {**m, "run_requests": [{"reason": "r"}], "last_run_error": {"text": "x"}}
    )
    monkeypatch.setattr(JobTools, "run_pipeline", lambda self: {"ok": True, "text": "fine"})
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    j = c.get("/api/jobs/j1").json()
    assert j["run_requests"] == [] and j["last_run_error"] is None


def test_a_refused_run_keeps_requests_and_caps_the_error(c, monkeypatch):
    c.app.state.ws.update_meta("j1", lambda m: {**m, "run_requests": [{"reason": "r"}]})
    monkeypatch.setattr(JobTools, "run_pipeline", lambda self: {"error": "e" * 5000})
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    j = c.get("/api/jobs/j1").json()
    assert j["run_requests"] == [{"reason": "r"}] and len(j["last_run_error"]["text"]) == 2000


def test_decline_run_requests(c):
    c.app.state.ws.update_meta("j1", lambda m: {**m, "run_requests": [{"reason": "r"}]})
    assert c.delete("/api/jobs/j1/run-requests").json() == {"declined": True}
    assert c.get("/api/jobs/j1").json()["run_requests"] == []


def test_chat_records_history_request_and_passes_last_30(make, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_MODEL", "openai/x")
    script = Script(
        *[reply(f"r{i}") for i in range(16)], reply(calls=[call("request_run", {"reason": "go"})])
    )
    c = make(script)
    c.post("/api/jobs", json={"id": "j1"})
    for i in range(16):
        c.post("/api/jobs/j1/chat", json={"message": f"m{i}"})
    r = c.post("/api/jobs/j1/chat", json={"message": "last"}).json()
    sent = script.sent[-1]["messages"]
    assert sent[1] == {"role": "user", "content": "m1"}
    assert sent[31] == {"role": "user", "content": "last"} and sent[32]["role"] == "assistant"
    assert r["stopped"] == "request_run" and r["tokens"] == 10
    chat = c.get("/api/jobs/j1/chat").json()
    assert len(chat) == 34 and chat[-1]["stopped"] == "request_run" and "trace" in chat[-1]
    assert c.get("/api/jobs/j1").json()["run_requests"][-1]["reason"] == "go"


def test_watch_put_validation_and_seen_kept_only_for_same_folder_and_role(c, tmp_path):
    drop = tmp_path / "d"
    drop.mkdir()
    (drop / "a.csv").write_bytes(b"Item,Qty\nx,1\n")
    assert (
        c.put("/api/jobs/j1/watch", json={"folder": str(tmp_path / "no"), "role": "r"}).status_code
        == 422
    )
    for bad in (["csv"], [".exe"], [".csv", ".doc"]):
        r = c.put(
            "/api/jobs/j1/watch", json={"folder": str(drop), "role": "sales", "extensions": bad}
        )
        assert r.status_code == 422
    body = {"folder": str(drop), "role": "sales", "extensions": [".CSV"]}
    assert c.put("/api/jobs/j1/watch", json=body).json() == {"watching": str(drop)}
    assert c.get("/api/jobs/j1").json()["watch"]["extensions"] == [".csv"]
    c.post("/api/jobs/j1/watch/scan")
    c.put("/api/jobs/j1/watch", json=body)
    assert len(c.get("/api/jobs/j1").json()["watch"]["seen"]) == 1
    c.put("/api/jobs/j1/watch", json={**body, "role": "other"})
    w = c.get("/api/jobs/j1").json()["watch"]
    assert w["seen"] == [] and w["last_scan"] is None


def test_delete_watch_and_scan_without_watch(c):
    assert c.delete("/api/jobs/j1/watch").json() == {"watching": None}
    assert c.get("/api/jobs/j1").json()["watch"] is None
    assert c.post("/api/jobs/j1/watch/scan").json() == {"picked": []}


def test_scan_log_is_newest_first(c, tmp_path):
    drop = tmp_path / "d"
    drop.mkdir()
    c.put("/api/jobs/j1/watch", json={"folder": str(drop), "role": "sales"})
    for name in ("first.txt", "second.txt"):
        (drop / name).write_text(name)
        c.post("/api/jobs/j1/watch/scan")
    assert [e["file"] for e in c.get("/api/jobs/j1/scan-log").json()] == ["second.txt", "first.txt"]


@pytest.mark.parametrize(
    ("origin", "allowed"),
    [
        ("http://localhost:5173", True),
        ("http://evil.example", False),
        ("http://localhost:3000", False),
    ],
)
def test_cors_only_for_the_dev_ui(c, origin, allowed):
    pre = c.options(
        "/api/jobs", headers={"Origin": origin, "Access-Control-Request-Method": "POST"}
    )
    got = c.get("/api/jobs", headers={"Origin": origin})
    if allowed:
        assert pre.headers["access-control-allow-origin"] == origin
        assert got.headers["access-control-allow-origin"] == origin
    else:
        assert "access-control-allow-origin" not in got.headers
        assert pre.headers.get("access-control-allow-origin") != origin


def test_events_stream_run_started_and_finished(c, monkeypatch):
    monkeypatch.setattr(JobTools, "run_pipeline", lambda self: {"ok": True, "text": "fine"})
    c.post("/api/jobs/j1/runs")
    wait_idle(c)
    seen = []
    deadline = time.monotonic() + 10
    with c.stream("GET", "/api/jobs/j1/events", params={"after": -1}) as r:
        assert r.status_code == 200
        assert r.headers["content-type"].startswith("text/event-stream")
        for line in r.iter_lines():
            if line.startswith("event:"):
                seen.append(line.split(":", 1)[1].strip())
            if line.startswith("data:"):
                data = json.loads(line.split(":", 1)[1])
                if data["kind"] == "run_finished":
                    assert data["ok"] is True and data["text"] == "fine"
                    break
            assert time.monotonic() < deadline
    assert seen == ["run_started", "run_finished"]


def test_watcher_runs_with_the_app_lifespan(make, tmp_path, monkeypatch):
    from moyung_flow import watch

    hit = threading.Event()
    monkeypatch.setattr(watch, "scan_once", lambda ws, j, emit=None: hit.set())
    with make(watch_interval=0.01) as client:
        client.post("/api/jobs", json={"id": "w1"})
        assert hit.wait(5)
        assert client.get("/api/settings").json()["workspace"]["watch_interval_s"] == 0.01


def test_main_serves_on_localhost_with_port_from_env(monkeypatch, tmp_path):
    import uvicorn

    from moyung_flow import api

    seen = {}
    monkeypatch.setenv("PORT", "8123")
    monkeypatch.setenv("MOYUNG_FLOW_HOME", str(tmp_path))
    monkeypatch.setattr(
        uvicorn, "run", lambda app, host, port, **kw: seen.update(host=host, port=port, **kw)
    )
    monkeypatch.setattr(api, "load_env", lambda: None)
    api.main()
    assert seen == {"host": "127.0.0.1", "port": 8123, "timeout_keep_alive": 60}


def test_package_hello():
    import moyung_flow

    assert moyung_flow.hello() == "Hello from moyung-flow!"


def test_overview_counts_runs_per_day(c):
    body = c.get("/api/overview", params={"days": 7}).json()
    assert len(body["days"]) == 7
    assert set(body["days"][-1]) == {"date", "ok", "partial", "failed"}
    assert body["running"] == [] and body["recent"] == []
