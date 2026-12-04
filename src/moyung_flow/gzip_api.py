"""GZip for /api JSON only (W4-8). Static files (SpaStatic serves precompressed .br/.gz) and
SSE streams pass through untouched: no buffering, no per-request compression."""

from __future__ import annotations

from starlette.middleware.gzip import GZipMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send

MIN_SIZE = 4096


class ApiGZip:
    def __init__(self, app: ASGIApp, minimum_size: int = MIN_SIZE) -> None:
        self.app = app
        self.gzip = GZipMiddleware(app, minimum_size=minimum_size)

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        path = scope.get("path", "")
        if scope["type"] == "http" and path.startswith("/api/") and not path.endswith("/events"):
            await self.gzip(scope, receive, send)
        else:
            await self.app(scope, receive, send)
