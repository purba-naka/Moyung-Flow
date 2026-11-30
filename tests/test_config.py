import os

from fastapi.testclient import TestClient

from moyung_flow.api import create_app
from moyung_flow.config import load_env, web_dist


def test_load_env_reads_values_and_never_overrides(tmp_path, monkeypatch):
    f = tmp_path / ".env"
    f.write_text(
        "# comment\n\nA_ONE=1\nexport A_TWO = \"two words\"\nA_THREE='x'\nA_KEEP=file\nnoequals\n",
        encoding="utf-8",
    )
    for k in ("A_ONE", "A_TWO", "A_THREE"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("A_KEEP", "shell")
    assert load_env(f) == f
    assert os.environ["A_ONE"] == "1"
    assert os.environ["A_TWO"] == "two words"
    assert os.environ["A_THREE"] == "x"
    assert os.environ["A_KEEP"] == "shell"
    for k in ("A_ONE", "A_TWO", "A_THREE"):
        monkeypatch.delenv(k)


def test_load_env_without_a_file_is_a_no_op(tmp_path):
    assert load_env(tmp_path / "missing.env") is None


def test_web_dist_needs_an_index(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_WEB", str(tmp_path))
    assert web_dist() is None
    (tmp_path / "index.html").write_text("<html>app</html>")
    assert web_dist() == tmp_path


def test_app_serves_the_built_web_and_keeps_api_routes(tmp_path):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text("<html>app</html>")
    c = TestClient(create_app(tmp_path / "home", web_dir=dist))
    assert "app" in c.get("/").text
    assert c.get("/api/jobs").json() == []
    assert c.get("/api/jobs/nope").status_code == 404


def test_app_without_a_build_still_serves_the_api(tmp_path, monkeypatch):
    monkeypatch.setenv("MOYUNG_FLOW_WEB", str(tmp_path / "none"))
    c = TestClient(create_app(tmp_path / "home"))
    assert c.get("/api/jobs").status_code == 200
    assert c.get("/").status_code == 404
