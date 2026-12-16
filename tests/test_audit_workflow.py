"""Local API workflow controls. Only the model replies are scripted."""

import json
import time

import pytest
from fastapi.testclient import TestClient
from test_api import SPEC, Script, call, job, reply, wait_idle
from test_copilot_proposals import proposing

from moyung_flow.api import create_app

JOB = "/api/jobs/j1"
CHECKPOINTS = {"after_propose_datasets"}


@pytest.fixture
def client(tmp_path):
    script = proposing()
    script.replies.append(reply(calls=[call("request_run", {"reason": "Periksa hasil filter"})]))
    with TestClient(create_app(tmp_path / "home", completion=script)) as c:
        job(c)
        save(c, SPEC)
        yield c


def save(c, spec):
    response = c.put(f"{JOB}/spec", json={"spec_json": json.dumps(spec)})
    assert response.status_code == 200, response.text


def blockers(c):
    gates = c.get(f"{JOB}/gates?fresh=1").json()["gates"]
    return {g["checkpoint"]: g["ref"] for g in gates if g["blocks"] == "run" and g["blocking"]}


def approve(c):
    for checkpoint in sorted(CHECKPOINTS):
        response = c.post(f"{JOB}/approve", json={"checkpoint": checkpoint})
        assert response.status_code == 200, response.text
    assert not blockers(c)


def run(c):
    assert c.post(f"{JOB}/runs").status_code == 202
    wait_idle(c)
    return c.get(f"{JOB}/runs/last").json()["report"]


def assert_refused(c):
    assert run(c) is None
    for _ in range(100):
        error = c.get(JOB).json()["last_run_error"]
        if error:
            assert any(cp in error["text"] for cp in CHECKPOINTS), error
            return
        time.sleep(0.02)
    pytest.fail("No recorded checkpoint refusal")


def propose(c):
    before = c.get(f"{JOB}/spec").json()
    response = c.post(f"{JOB}/chat", json={"message": "Filter Qty > 2"})
    assert response.status_code == 200, response.text
    proposal = response.json()["proposal"]
    assert proposal["status"] == "pending" and proposal["base_version"] == 1
    assert c.get(f"{JOB}/spec").json() == before
    return f"{JOB}/proposals/{proposal['id']}"


def test_unapproved_run_refused(client):
    assert blockers(client) == dict.fromkeys(CHECKPOINTS, "v1")
    assert_refused(client)


def test_approved_run_produces_filtered_output(client):
    approve(client)
    report = run(client)
    assert report["status"] == "ok"
    assert [(o["name"], o["rows"]) for o in report["outputs"]] == [("big_out", 2)]


def test_edit_requires_new_approvals(client):
    approve(client)
    save(client, {**SPEC, "outputs": {"revised": {"input": "big"}}})
    assert blockers(client) == dict.fromkeys(CHECKPOINTS, "v2")
    assert_refused(client)


def test_apply_once_changes_engine_result(client):
    path = propose(client)
    assert client.post(f"{path}/apply").json()["version"] == 2
    assert client.post(f"{path}/apply").status_code == 409
    assert client.get(f"{JOB}/spec").json()["version"] == 2
    turn = client.post(f"{JOB}/chat", json={"message": "Jalankan"}).json()
    assert turn["stopped"] == "request_run" and turn["run_request"]["spec_version"] == 2
    assert client.get(JOB).json()["runs"] == []
    approve(client)
    report = run(client)
    assert report["status"] == "ok"
    assert report["outputs"][0]["rows"] == 1
    assert client.get(f"{JOB}/outputs/big_out/sample").json()["rows"] == [["pad", 3]]


def test_rejected_proposal_cannot_be_applied(client):
    before = client.get(f"{JOB}/spec").json()
    path = propose(client)
    assert client.post(f"{path}/reject").status_code == 200
    assert client.post(f"{path}/apply").status_code == 409
    assert client.get(f"{JOB}/chat").json()[-1]["proposal"]["status"] == "rejected"
    assert client.get(f"{JOB}/spec").json() == before


def test_stale_proposal_preserves_manual_edit(client):
    path = propose(client)
    save(client, {**SPEC, "outputs": {"manual": {"input": "big"}}})
    edited = client.get(f"{JOB}/spec").json()
    assert edited["version"] == 2
    assert client.post(f"{path}/apply").status_code == 409
    assert client.get(f"{JOB}/chat").json()[-1]["proposal"]["status"] == "stale"
    assert client.get(f"{JOB}/spec").json() == edited


def test_clarify_resume(tmp_path):
    question = "Kolom mana yang menjadi target?"
    ask = call("ask_human", {"kind": "clarify", "question": question})
    script = Script(reply(calls=[ask]), reply("Target Qty"))
    with TestClient(create_app(tmp_path / "home", completion=script)) as c:
        job(c)
        save(c, SPEC)
        assert (
            c.post(f"{JOB}/chat", json={"message": "Tanya target"}).json()["stopped"] == "ask_human"
        )
        (pending,) = c.get(JOB).json()["pending"]
        assert pending["question"] == question and not pending.get("options")
        answer = {"question_id": pending["id"], "reply": "Qty"}
        assert c.post(f"{JOB}/answer", json=answer).is_success
        assert (
            c.post(f"{JOB}/chat", json={"message": "Lanjut: Qty"}).json()["reply"] == "Target Qty"
        )
        assert not c.get(JOB).json()["pending"]
        assert c.get(JOB).json()["spec_version"] == 1


def test_delegated_history(tmp_path):
    task = {"role": "loader", "task": "Baca riwayat tanpa menjalankan pipeline"}
    script = Script(
        reply(calls=[call("spawn_subagent", task)]),
        reply(calls=[call("last_run", {})]),
        reply("Belum ada run"),
        reply("Belum ada run"),
    )
    with TestClient(create_app(tmp_path / "home", completion=script)) as c:
        job(c)
        save(c, SPEC)
        result = c.post(f"{JOB}/chat", json={"message": task["task"]}).json()
        assert result["reply"] == "Belum ada run" and result["stopped"] == "answer"
        assert result["trace"][1]["result"] == "no run yet"
        assert c.get(JOB).json()["runs"] == []


def quality_script():
    return Script(
        reply(calls=[call("spawn_subagent", {"role": "quality", "task": "Cek"})]),
        reply(calls=[call("get_spec", {})]),
        reply("Semua lolos"),
        reply("Semua lolos"),
    )


@pytest.mark.parametrize("decision", ["apply", "reject", "stale"])
def test_quality_decision(tmp_path, decision):
    task = "Susun pemeriksaan semua tabel dan rangkum temuan"
    script = quality_script()
    with TestClient(create_app(tmp_path / "home", completion=script)) as c:
        job(c)
        save(c, SPEC)
        before = c.get(f"{JOB}/spec").json()
        result = c.post(f"{JOB}/chat", json={"message": task}).json()
        p = result["proposal"]
        assert p and p["status"] == "pending" and p["validation"]["ok"]
        assert result["validation"] == p["validation"] and p["base_version"] == 1
        assert not result["run_request"] and not c.get(JOB).json()["runs"]
        assert c.get(f"{JOB}/spec").json() == before
        assert all(
            x in result["reply"]
            for x in ["sales", "big: qty_ok", "belum disimpan", "belum dijalankan"]
        )
        assert "lolos" not in result["reply"]
        assert len(p["changes"]) == 1 and p["changes"][0]["section"] == "checks"
        checks = json.loads(p["after"])["checks"]
        assert checks.pop("qty_ok") == json.loads(before["text"])["checks"]["qty_ok"]
        (name,) = checks
        assert checks[name] == {"kind": "row_count", "table": "sales", "min": 1, "severity": "warn"}
        path = f"{JOB}/proposals/{p['id']}"
        if decision == "reject":
            assert c.post(path + "/reject").is_success
            assert c.get(f"{JOB}/spec").json() == before
        elif decision == "stale":
            save(c, {**SPEC, "outputs": {"other": {"input": "sales"}}})
            manual = c.get(f"{JOB}/spec").json()
            assert c.post(path + "/apply").status_code == 409
            assert c.get(f"{JOB}/spec").json() == manual
        else:
            assert c.post(path + "/apply").json()["version"] == 2
            assert not c.get(JOB).json()["runs"]
            approve(c)
            report = run(c)
            assert {check["name"]: check["passed"] for check in report["checks"]} == {
                name: True,
                "qty_ok": True,
            }
        assert c.post(path + "/apply").status_code == 409


@pytest.mark.parametrize("other", ["reject", "apply"])
def test_concurrent_decisions(client, monkeypatch, other):
    import threading
    from concurrent.futures import ThreadPoolExecutor

    from moyung.tools import JobTools

    path = propose(client)
    entered = threading.Event()
    release = threading.Event()
    original = JobTools.save_spec
    saves = []

    def slow_save(self, *args, **kwargs):
        saves.append(1)
        entered.set()
        assert release.wait(5)
        return original(self, *args, **kwargs)

    monkeypatch.setattr(JobTools, "save_spec", slow_save)
    with ThreadPoolExecutor(2) as pool:
        first = pool.submit(client.post, path + "/apply")
        assert entered.wait(5)
        second = pool.submit(client.post, path + "/" + other)
        try:
            second.result(timeout=0.4)
        except TimeoutError:
            pass
        finally:
            release.set()
        assert first.result().status_code == 200
        assert second.result().status_code == 409
    assert len(saves) == 1
    assert client.get(f"{JOB}/spec").json()["version"] == 2
    assert client.get(f"{JOB}/chat").json()[-1]["proposal"]["status"] == "applied"


def test_independent_workers_cannot_reject_inflight_apply(client, tmp_path, monkeypatch):
    import threading
    from concurrent.futures import ThreadPoolExecutor

    from moyung.tools import JobTools

    path = propose(client)
    entered = threading.Event()
    release = threading.Event()
    original = JobTools.save_spec

    def delayed(self, *args, **kwargs):
        entered.set()
        assert release.wait(10)
        return original(self, *args, **kwargs)

    monkeypatch.setattr(JobTools, "save_spec", delayed)
    with (
        TestClient(create_app(tmp_path / "home", completion=Script())) as worker,
        ThreadPoolExecutor(2) as pool,
    ):
        first = pool.submit(client.post, path + "/apply")
        assert entered.wait(5)
        second = pool.submit(worker.post, path + "/reject")
        try:
            second.result(timeout=0.5)
        except TimeoutError:
            pass
        finally:
            release.set()
        assert first.result().status_code == 200
        assert second.result().status_code == 409
        assert worker.get(JOB + "/spec").json()["version"] == 2
        assert worker.get(JOB + "/chat").json()[-1]["proposal"]["status"] == "applied"


@pytest.mark.parametrize("persisted", [True, False])
def test_interrupted_apply_reopens_safely(client, tmp_path, monkeypatch, persisted):
    from moyung.tools import JobTools

    path = propose(client)
    original = JobTools.save_spec

    def crash(self, *args, **kwargs):
        if persisted:
            original(self, *args, **kwargs)
        raise RuntimeError("interrupted")

    with monkeypatch.context() as m:
        m.setattr(JobTools, "save_spec", crash)
        with pytest.raises(RuntimeError, match="interrupted"):
            client.post(path + "/apply")
    with TestClient(create_app(tmp_path / "home", completion=Script())) as worker:
        assert worker.get(JOB + "/chat/page").json()["messages"][-1]["proposal"]["status"] == (
            "applied" if persisted else "pending"
        )
        decision = worker.post(path + ("/reject" if persisted else "/apply"))
        assert decision.status_code == (409 if persisted else 200)
        assert worker.get(JOB + "/spec").json()["version"] == 2
        assert worker.get(JOB + "/chat").json()[-1]["proposal"]["status"] == "applied"
        assert worker.post(path + "/apply").status_code == 409


def _stop_after_save(home, path):
    import os

    from moyung.tools import JobTools

    original = JobTools.save_spec

    def stop(self, *args, **kwargs):
        result = original(self, *args, **kwargs)
        if result.get("saved"):
            os._exit(73)
        return result

    JobTools.save_spec = stop
    with TestClient(create_app(home, completion=Script())) as worker:
        worker.post(path + "/apply")


def test_process_exit_after_save_reconciles_without_retry(client, tmp_path):
    import multiprocessing

    path = propose(client)
    child = multiprocessing.get_context("spawn").Process(
        target=_stop_after_save, args=(tmp_path / "home", path)
    )
    child.start()
    child.join(30)
    if child.is_alive():
        child.terminate()
        child.join(5)
        pytest.fail("worker timed out")
    assert child.exitcode == 73
    assert client.post(path + "/reject").status_code == 409
    assert client.post(path + "/apply").status_code == 409
    proposal = client.get(JOB + "/chat").json()[-1]["proposal"]
    assert proposal["status"] == "applied" and proposal["applied_version"] == 2
    assert client.get(JOB + "/spec").json()["version"] == 2
    assert not client.get(JOB).json()["runs"]
