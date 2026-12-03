"""SpaStatic headers: no-cache index, immutable hashed assets, precompressed siblings, 304, 404."""

import gzip

import pytest
from fastapi.testclient import TestClient

from moyung_flow.api import create_app


@pytest.fixture
def client(tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<html>" + "x" * 600 + "</html>")
    (dist / "assets" / "app-abc.js").write_text("console.log(1);" * 100)
    (dist / "assets" / "app-abc.js.br").write_bytes(b"BRDATA")
    (dist / "assets" / "app-abc.js.gz").write_bytes(gzip.compress(b"GZDATA"))
    return TestClient(create_app(tmp_path / "home", web_dir=dist))


def test_index_no_cache(client):
    for p in ("/", "/index.html"):
        r = client.get(p)
        assert r.status_code == 200
        assert r.headers["cache-control"] == "no-cache"


def test_assets_immutable(client):
    r = client.get("/assets/app-abc.js", headers={"accept-encoding": "identity"})
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable"
    assert "content-encoding" not in r.headers
    assert "Accept-Encoding" in r.headers["vary"]


def test_brotli_served_when_accepted(client):
    r = client.get("/assets/app-abc.js", headers={"accept-encoding": "gzip, br"})
    assert r.headers["content-encoding"] == "br"
    assert r.content == b"BRDATA"
    assert "javascript" in r.headers["content-type"]


def test_gzip_fallback_and_q0(client):
    r = client.get("/assets/app-abc.js", headers={"accept-encoding": "gzip"})
    assert r.headers["content-encoding"] == "gzip"
    r = client.get("/assets/app-abc.js", headers={"accept-encoding": "br;q=0, gzip"})
    assert r.headers["content-encoding"] == "gzip"


def test_conditional_304(client):
    h = {"accept-encoding": "br"}
    first = client.get("/assets/app-abc.js", headers=h)
    r = client.get("/assets/app-abc.js", headers={**h, "if-none-match": first.headers["etag"]})
    assert r.status_code == 304
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable"


def test_unknown_path_404(client):
    assert client.get("/assets/nope.js").status_code == 404
