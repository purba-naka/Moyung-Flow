import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from test_api import CSV, SPEC, Script
from test_audit_agent import completed, decision
from test_stream import Streamer, chunk

from moyung_flow.api import create_app

CHAT = {"message": "Susun pemeriksaan semua tabel", "plan_first": False}
PREFIX = ["accepted", "handler", "agent_start", "first_event"]
SUCCESS = [*PREFIX, "useful", "validated", "decision", "persisted"]


def prepare(app, job_id):
    ws = app.state.ws
    ws.create(job_id)
    tools = ws.tools(job_id)
    tools.add_file(ws.save_upload(job_id, "sales.csv", CSV), "sales.csv", "sales")
    assert tools.save_spec(json.dumps(SPEC))["version"] == 1
    return f"/api/jobs/{job_id}/chat"


@pytest.mark.parametrize("stream", ["0", "1"])
def test_cold_and_warm_quality(tmp_path, monkeypatch, stream):
    monkeypatch.setenv("MOYUNG_FLOW_STREAM", stream)
    events = []
    script = Script(completed(decision()), completed(decision(table="big")), completed(decision()))
    app = create_app(
        tmp_path,
        completion=script,
        optimized_quality=True,
        strict_quality=True,
        quality_observer=lambda event, data: events.append((event, data)),
    )
    with TestClient(app) as client:
        for job_id, errors in [("cold", []), ("warm", ["coverage"])]:
            path = prepare(app, job_id)
            events.clear()
            response = client.post(path, json=CHAT)
            assert response.status_code == 200
            result = response.json()
            proposal = result["proposal"]
            assert proposal["status"] == "pending" and proposal["validation"]["ok"]
            assert result["run_request"] is None and result["trace"][0]["origin"] == "host"
            assert "decision_accepted" not in result and "decision_errors" not in result
            assert client.get(path).json()[-1]["proposal"] == proposal
            tools = app.state.ws.tools(job_id)
            assert tools.get_spec()["version"] == 1 and not tools.job.state.runs
            assert [name for name, _ in events] == SUCCESS
            assert all(data["job_id"] == job_id for _, data in events)
            assert dict(events)["decision"] == {
                "job_id": job_id,
                "decision_accepted": True,
                "decision_errors": errors,
            }
    assert len(script.sent) == 3
    assert all(call["response_format"]["json_schema"]["strict"] for call in script.sent)


def test_concurrent_quality_cancel_one_job(tmp_path):
    started, release = threading.Event(), threading.Event()
    events = {"slow": [], "fast": []}

    def send(**kwargs):
        if not started.is_set():
            started.set()
            assert release.wait(15)
        return completed(decision())

    app = create_app(
        tmp_path,
        completion=send,
        optimized_quality=True,
        quality_observer=lambda event, data: events[data["job_id"]].append(event),
    )
    slow, fast = prepare(app, "slow"), prepare(app, "fast")
    with TestClient(app) as client, ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(client.post, slow, json=CHAT)
        try:
            assert started.wait(5)
            assert client.post(fast, json=CHAT).json()["proposal"]["status"] == "pending"
            assert client.post(slow + "/stop").json()["stopped"]
            result = future.result(timeout=5).json()
        finally:
            release.set()
        assert result["stopped"] == "cancelled" and not result["proposal"]
        assert client.get(slow).json()[-1]["stopped"] == "cancelled"
        assert events["slow"] == [*PREFIX, "decision", "persisted"]
        assert events["fast"] == SUCCESS


def test_real_stream_token_and_observer_failure(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_STREAM", "1")
    events = []

    def observe(event, data):
        events.append(event)
        raise RuntimeError("benchmark failed")

    script = Streamer([chunk("hello"), chunk(" world")])
    app = create_app(tmp_path, completion=script, quality_observer=observe)
    with TestClient(app) as client:
        path = prepare(app, "stream")
        assert client.post(path, json={"message": "x"}).json()["reply"] == "hello world"
        assert client.get(path).json()[-1]["content"] == "hello world"
    assert events == [*PREFIX, "first_token", "useful", "decision", "persisted"]


@pytest.mark.parametrize("reason", ["threshold", "severity", "column", "table", "policy"])
def test_clarification_without_proposal(tmp_path, reason):
    script = Script(completed(json.dumps({"version": 1, "additions": {"clarify": reason}})))
    app = create_app(tmp_path, completion=script, optimized_quality=True)
    with TestClient(app) as client:
        path = prepare(app, "clarify")
        result = client.post(
            path,
            json={
                **CHAT,
                "message": "Draft checks for every table. Ask which business rule applies first.",
            },
        ).json()
        assert result["stopped"] == "answer" and result["reply"].endswith("?")
        assert (
            not result["proposal"] and not result["run_request"] and "tools" not in script.sent[0]
        )
        assert client.get(path).json()[-1]["content"] == result["reply"]


@pytest.mark.parametrize(
    "message",
    [
        "Buat cek semua tabel dan jalankan pipeline",
        "Propose checks for all tables and delegate to Explorer",
        "Susun cek untuk semua tabel versi 3",
    ],
)
def test_skip_direct_for_mixed_tasks(tmp_path, message):
    script = Script(completed(""))
    app = create_app(tmp_path, completion=script, optimized_quality=True)
    with TestClient(app) as client:
        path = prepare(app, "mixed")
        result = client.post(path, json={**CHAT, "message": message}).json()
        assert "tools" in script.sent[0] and not result["proposal"]
