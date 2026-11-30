from __future__ import annotations

import threading

import pytest
from moyung.state import StateError

from moyung_flow.workspace import DirProvider, UploadError, Workspace, WorkspaceError


@pytest.fixture
def ws(tmp_path):
    return Workspace(tmp_path / "home")


@pytest.mark.parametrize("job_id", ["a", "a-1", "a_b", "abc123", "a" * 64, "0"])
def test_valid_job_ids_are_accepted(ws, job_id):
    assert ws.create(job_id) == {"id": job_id, "title": job_id}
    assert ws.exists(job_id)


@pytest.mark.parametrize("job_id", ["", "../x", "A", "-a", "a-", "a" * 65, "a b", "a/b", "a.b"])
def test_invalid_job_ids_are_refused_everywhere(ws, job_id):
    with pytest.raises(WorkspaceError, match="bad job id"):
        ws.create(job_id)
    with pytest.raises(WorkspaceError):
        ws.job_dir(job_id)
    with pytest.raises(WorkspaceError):
        ws.tools(job_id)


def test_creating_a_job_twice_is_refused(ws):
    ws.create("j1", "First")
    with pytest.raises(WorkspaceError, match="already exists"):
        ws.create("j1", "Second")
    assert ws.read_meta("j1")["title"] == "First"


def test_create_lays_out_files_out_and_meta(ws):
    ws.create("j1", "Sales")
    d = ws.root / "jobs" / "j1"
    assert (d / "files").is_dir() and (d / "out").is_dir()
    assert ws.read_meta("j1") == {"title": "Sales", "chat": [], "run_requests": []}
    assert (ws.root / "state" / "job-j1.json").exists()


def test_list_is_sorted_and_ignores_stray_entries(ws):
    for jid in ("zeta", "alpha", "mid"):
        ws.create(jid, jid.upper())
    (ws.root / "jobs" / "Bad_Dir").mkdir()
    (ws.root / "jobs" / ".hidden").mkdir()
    (ws.root / "jobs" / "loose.txt").write_text("x")
    assert ws.list() == [
        {"id": "alpha", "title": "ALPHA"},
        {"id": "mid", "title": "MID"},
        {"id": "zeta", "title": "ZETA"},
    ]


def test_list_uses_the_dir_name_when_meta_has_no_title(ws):
    (ws.root / "jobs" / "bare").mkdir()
    assert ws.list() == [{"id": "bare", "title": "bare"}]


def test_tools_for_a_missing_job_is_refused(ws):
    with pytest.raises(WorkspaceError, match="no job"):
        ws.tools("ghost")


def test_meta_defaults_when_flow_json_is_missing(ws):
    ws.create("j1")
    (ws.root / "jobs" / "j1" / "flow.json").unlink()
    assert ws.read_meta("j1") == {"chat": [], "run_requests": []}


@pytest.mark.parametrize(
    ("filename", "expected_suffix"),
    [
        ("sales.csv", "-sales.csv"),
        ("my file (1).xlsx", "-my file (1).xlsx"),
        ("../../evil.csv", "-evil.csv"),
        ("dir/sub/x.csv", "-x.csv"),
        ("a;b|c$.csv", "-a_b_c_.csv"),
        ("na\x00me.csv", "-na_me.csv"),
        ("   .csv", "-file.csv"),
        ("REPORT.CSV", "-REPORT.csv"),
        ("a" * 300 + ".csv", "-" + "a" * 100 + ".csv"),
    ],
)
def test_upload_names_are_sanitised_and_stay_in_the_files_dir(ws, filename, expected_suffix):
    ws.create("j1")
    file_id = ws.save_upload("j1", filename, b"data")
    assert file_id.endswith(expected_suffix)
    stored = ws.root / "jobs" / "j1" / "files" / file_id
    assert stored.read_bytes() == b"data"
    assert stored.resolve().parent == (ws.root / "jobs" / "j1" / "files").resolve()


def test_two_uploads_with_one_name_get_distinct_ids(ws):
    ws.create("j1")
    assert ws.save_upload("j1", "a.csv", b"1") != ws.save_upload("j1", "a.csv", b"2")


@pytest.fixture
def provider(tmp_path):
    files = tmp_path / "files"
    files.mkdir()
    (files / "ok.csv").write_text("a\n1\n")
    (files / "sub").mkdir()
    (files / "sub" / "deep.csv").write_text("a\n")
    (tmp_path / "secret.csv").write_text("s\n")
    return DirProvider(files)


def test_provider_opens_a_file_in_its_dir(provider):
    assert provider.open("ok.csv").name == "ok.csv"


@pytest.mark.parametrize(
    "file_id", ["..\\secret.csv", "../secret.csv", "missing.csv", "sub", "sub/deep.csv", ""]
)
def test_provider_refuses_traversal_subdirs_and_missing_files(provider, file_id):
    with pytest.raises(StateError, match="no uploaded file"):
        provider.open(file_id)


def test_provider_refuses_absolute_paths(provider, tmp_path):
    with pytest.raises(StateError):
        provider.open(str(tmp_path / "secret.csv"))
    with pytest.raises(StateError):
        provider.open(str((tmp_path / "secret.csv").resolve()))


def test_update_meta_is_atomic_under_threads(ws):
    ws.create("j1")
    barrier = threading.Barrier(20)

    def add(i):
        barrier.wait()
        ws.update_meta("j1", lambda m: {**m, "items": [*m.get("items", []), i]})

    threads = [threading.Thread(target=add, args=(i,)) for i in range(20)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(ws.read_meta("j1")["items"]) == list(range(20))
    assert not (ws.root / "jobs" / "j1" / "flow.tmp").exists()


def test_update_meta_returns_what_was_written(ws):
    ws.create("j1")
    out = ws.update_meta("j1", lambda m: {**m, "x": 1})
    assert out["x"] == 1 and ws.read_meta("j1")["x"] == 1


@pytest.mark.parametrize("filename", ["", "   ", "..", "notes.txt", "data", "x.exe", "a.csv.txt"])
def test_a_name_that_is_not_a_table_file_is_refused_before_anything_is_written(ws, filename):
    ws.create("j1")
    with pytest.raises(UploadError, match="not a table file"):
        ws.save_upload("j1", filename, b"data")
    assert list((ws.root / "jobs" / "j1" / "files").iterdir()) == []
