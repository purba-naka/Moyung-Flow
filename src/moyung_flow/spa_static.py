"""Static file serving for the built web UI: cache headers + precompressed (.br/.gz) siblings.

- ``index.html`` (and anything outside ``assets/``): ``no-cache`` so a rebuild is picked up on the next load
  (ETag/304 keeps it cheap).
- ``assets/*``: content-hashed by Vite, so ``public, max-age=31536000, immutable``.
- If the build wrote ``<file>.br`` / ``<file>.gz`` and the client accepts it, serve that with
  ``Content-Encoding`` instead of compressing per request (no GZipMiddleware over static).
"""

from __future__ import annotations

import os

from starlette.datastructures import Headers
from starlette.responses import FileResponse, Response
from starlette.staticfiles import NotModifiedResponse, StaticFiles
from starlette.types import Scope

_ENCODINGS = (("br", ".br"), ("gzip", ".gz"))


def _accepted(header: str) -> set[str]:
    out = set()
    for part in header.split(","):
        name, _, q = part.strip().partition(";")
        if q.strip().replace(" ", "") in ("q=0", "q=0.0"):
            continue
        out.add(name.strip().lower())
    return out


class SpaStatic(StaticFiles):
    async def get_response(self, path: str, scope: Scope) -> Response:
        resp = await super().get_response(path, scope)
        if not isinstance(resp, FileResponse) or resp.status_code != 200:
            return resp
        rel = os.path.relpath(resp.path, self.directory).replace(os.sep, "/")
        immutable = rel.startswith("assets/")
        headers = Headers(scope=scope)
        if scope["method"] in ("GET", "HEAD"):
            accepted = _accepted(headers.get("accept-encoding", ""))
            for enc, ext in _ENCODINGS:
                sibling = f"{resp.path}{ext}"
                if enc in accepted and os.path.isfile(sibling):
                    stat = os.stat(sibling)
                    new = FileResponse(sibling, media_type=resp.media_type, stat_result=stat)
                    new.headers["content-encoding"] = enc
                    resp = new
                    break
        resp.headers["vary"] = "Accept-Encoding"
        resp.headers["cache-control"] = (
            "public, max-age=31536000, immutable" if immutable else "no-cache"
        )
        if self.is_not_modified(resp.headers, headers):
            return NotModifiedResponse(resp.headers)
        return resp
