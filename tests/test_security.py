from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient
from test_api import CSV, SPEC

from moyung_flow.api import EDITOR_NOTE, create_app


@pytest.fixture
def c(tmp_path):
    client = TestClient(create_app(tmp_path / "home"), raise_server_exceptions=False)
    client.post("/api/jobs", json={"id": "j1"})
    client.post("/api/jobs/j1/files", params={"role": "sales"}, files={"file": ("s.csv", CSV)})
    return client


def files_dir(c):
    return c.app.state.ws.root / "jobs" / "j1" / "files"


def all_files(c):
    return sorted(
        p.relative_to(c.app.state.ws.root).as_posix()
        for p in c.app.state.ws.root.rglob("*")
        if p.is_file()
    )


@pytest.mark.parametrize(
    ("filename", "status"),
    [
        ("../../../evil.csv", 201),
        ("..\\..\\evil.csv", 201),
        ("C:\\Windows\\evil.csv", 201),
        ("/etc/evil.csv", 201),
        ("ev\x00il.csv", 201),
        ("sub/dir/evil.csv", 201),
        ("con.csv", 201),
    ],
)
def test_uploaded_names_never_escape_the_files_dir(c, filename, status):
    before = set(all_files(c))
    r = c.post("/api/jobs/j1/files", params={"role": "x"}, files={"file": (filename, CSV)})
    assert r.status_code == status
    new = set(all_files(c)) - before
    uploads = [p for p in new if p.startswith("jobs/j1/files/")]
    assert len(uploads) == 1
    assert all(p.startswith(("jobs/j1/files/", "state/", "jobs/j1/flow")) for p in new)
    assert "\x00" not in uploads[0] and ".." not in uploads[0].split("/")[-1].split("-", 1)[0]


def test_a_very_long_upload_name_is_accepted_or_refused_cleanly(c):
    r = c.post(
        "/api/jobs/j1/files", params={"role": "x"}, files={"file": ("a" * 300 + ".csv", CSV)}
    )
    assert r.status_code in (201, 422)


def test_a_long_but_reasonable_name_is_kept(c):
    r = c.post(
        "/api/jobs/j1/files", params={"role": "x"}, files={"file": ("a" * 120 + ".csv", CSV)}
    )
    assert r.status_code == 201


@pytest.mark.parametrize("name", ["_open_all", "_state", "_commit", "__dict__", "job", "provider"])
def test_private_attributes_are_not_reachable_through_the_tool_route(c, name):
    assert c.post(f"/api/jobs/j1/tools/{name}", json={}).status_code == 403


def test_binding_self_through_tool_args_is_422(c):
    r = c.post("/api/jobs/j1/tools/get_spec", json={"self": 1})
    assert r.status_code == 422 and "multiple values" in r.json()["detail"]


@pytest.mark.parametrize("args", [{"__class__": "x"}, {"_open_all": True}, {"spec": {"x": 1}}])
def test_odd_tool_args_are_refused_not_executed(c, args):
    r = c.post("/api/jobs/j1/tools/get_spec", json=args)
    assert r.status_code == 200 and "unexpected keyword argument" in r.json()["error"]


@pytest.mark.parametrize("job_id", ["%2e%2e", "..", "..%2Fstate", "%2E%2E%5Cstate"])
def test_dot_dot_job_ids_in_urls_find_nothing(c, job_id):
    for path in (f"/api/jobs/{job_id}", f"/api/jobs/{job_id}/spec", f"/api/jobs/{job_id}/gates"):
        assert c.get(path).status_code == 404


def test_profile_file_param_cannot_traverse(c):
    for f in ("../../state/job-j1.json", "..\\flow.json", "F1/../F1"):
        assert c.get("/api/jobs/j1/profile", params={"file": f}).status_code == 422


def test_editor_spec_with_an_unknown_file_role_is_refused_and_not_saved(c):
    bad = {**SPEC, "sources": {"sales": {"kind": "csv", "file_role": "ghost"}}}
    r = c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(bad), "note": EDITOR_NOTE})
    assert r.json()["saved"] is False and "ghost" in r.json()["text"]
    assert c.get("/api/jobs/j1/spec").json() == {"version": 0, "text": ""}
    assert c.get("/api/jobs/j1/flow").json() == {"nodes": [], "edges": []}
    assert c.get("/api/jobs/j1").json()["editor_usage"] == {}


def test_spec_writing_outside_out_is_refused(c):
    sneaky = {**SPEC, "outputs": {"..": {"input": "big"}}}
    r = c.put("/api/jobs/j1/spec", json={"spec_json": json.dumps(sneaky)})
    assert r.status_code == 422
    assert c.get("/api/jobs/j1").json()["spec_version"] is None


def test_unknown_job_reads_do_not_create_state(c):
    for path in ("/api/jobs/ghost", "/api/jobs/ghost/runs/last", "/api/jobs/ghost/flow"):
        assert c.get(path).status_code == 404
    root = c.app.state.ws.root
    assert not (root / "jobs" / "ghost").exists()
    assert not (root / "state" / "job-ghost.json").exists()


def test_settings_body_contains_no_secret_env(c, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "sk-very-secret-1")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-very-secret-2")
    body = c.get("/api/settings").text + c.get("/api/health").text
    assert "very-secret" not in body


@pytest.mark.parametrize("filename", ["..", "notes.txt", "evil.exe", "noext"])
def test_a_non_table_upload_is_a_422_and_writes_nothing(c, filename):
    before = set(all_files(c))
    r = c.post("/api/jobs/j1/files", params={"role": "x"}, files={"file": (filename, CSV)})
    assert r.status_code == 422 and "not a table file" in r.json()["detail"]
    assert set(all_files(c)) == before
