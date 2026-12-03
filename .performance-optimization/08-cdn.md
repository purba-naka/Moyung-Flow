# 08 — CDN / edge / static-serving plan (moyung-flow)

Legend: **[M]** measured in this pass, **[E]** estimated, **[07]** from the frontend plan.

**Reality check.** moyung-flow is a local desktop tool. The FastAPI app (`src/moyung_flow/api.py:709-711`) mounts `StaticFiles(directory=dist, html=True)` at `/`, and `main()` (`api.py:716-728`) runs uvicorn on 127.0.0.1. The browser runs on the same machine, or at most on the LAN. That means:
- There is no CDN, no edge, no PoPs, and no global users.
- "CDN configuration" here means **static-serving configuration in FastAPI/Starlette**.
- "Geographic distribution" does **not apply**.
- Image optimization barely applies: the app has no raster images, the icons are lucide SVG components inlined in JS, and the only static images are `favicon.svg` and `icons.svg`.

Routing uses the hash (`location.hash`, see `web/src/App.test.tsx`), so the server never sees deep links. **No SPA fallback is needed.** I measured that `/jobs/x` and unknown `/assets/*` return 404, which is correct.

## 0. Measurements [M]

Setup:
- Existing `web/dist` (build already present; equivalent to the 07 build).
- Servers on ports 8731 and 8732, with `MOYUNG_FLOW_HOME=%TEMP%\mfcdn\home`.
- The patched server was a copy at `%TEMP%\mfcdn\srv.py`. The repo was not modified.
- Starlette 1.10.0, uvicorn 0.55.0.

### Current response headers

| path | Cache-Control | ETag / Last-Modified | Content-Encoding | body |
|---|---|---|---|---|
| `/` (index.html) | **none** | yes / yes | none | 474 B |
| `/assets/index-*.js` | **none** | yes / yes | **none** (no gzip at all) | 427,815 B |
| `/assets/index-*.css` | **none** | yes / yes | none | 113,876 B |
| `/assets/inter-latin-*.woff2` | none | yes / yes | none | 48,256 B |
| `/api/health`, `/api/jobs` | none | **no ETag** | none | – |

- **304 revalidation works.** `If-None-Match` returns `304` with 0 bytes for both index.html and assets, because Starlette's `FileResponse` and `StaticFiles.is_not_modified` handle it.
- With no `Cache-Control`, browsers apply **heuristic freshness**: 10% of the age since Last-Modified. This has two consequences:
  - Warm loads happened to be 0 kB.
  - index.html can be served **stale from cache after a rebuild**. That is a correctness risk, and it is the main reason to set `no-cache`.
- HTTP/2 and HTTP/3: uvicorn speaks **HTTP/1.1 only**. The local curl build also lacks HTTP/2 support, so this is per uvicorn's documentation, not measured.

### Compression sizes (node zlib: gzip -9, brotli q11) [M]

| file | raw | gzip | br | br vs gz |
|---|---|---|---|---|
| index-*.js | 427.8 kB | 134.4 kB | **114.9 kB** | −14.5% |
| Flow-*.js | 380.5 kB | 126.0 kB | **105.1 kB** | −16.6% |
| index-*.css | 113.9 kB | 21.1 kB | **17.7 kB** | −16.0% |
| Runs / Discovery / Knowledge chunks | 27.1 / 23.7 / 19.6 kB | 8.1 / 8.3 / 6.5 | 7.4 / 7.6 / 5.9 | −8–9% |
| **all 32 js/css/html/svg** | **1,073 kB** | **334 kB** | **286 kB** | −14.5% |
| woff2 (12 files) | 302.7 kB | already compressed | – | – |

### Playwright, Edge (`channel: 'msedge'`) [M]

Setup: median of 5 runs, each in a fresh context. Timings run to `networkidle`, which includes a fixed 500 ms quiet window, so subtract about 500 ms to get the real load time.

| server | network | cold | warm (re-navigate) | reload |
|---|---|---|---|---|
| current | localhost | 649 ms, **587 kB** | 590 ms, 0 kB (heuristic cache) | 575 ms |
| proposed | localhost | 638 ms, **180 kB** | 593 ms, 1 kB (index 304) | 578 ms |
| current | 10 Mbit / 20 ms (LAN/Wi-Fi) | **1242 ms** | 633 ms | 641 ms |
| proposed | 10 Mbit / 20 ms | **917 ms (−325 ms, ≈−45% of real load)** | 684 ms | 647 ms |

Conclusions:
- On localhost, compression and caching make **no measurable difference**, because transfer is effectively free.
- On a LAN client, precompressed brotli saves about 0.3 s on a cold load and cuts bytes by 69% (587 → 180 kB).
- Warm loads are about the same in both servers. The proposal costs one ~1 kB 304 round-trip for index.html, and in exchange you get correctness (no stale index after a rebuild).

## 1. Static-serving configuration (the local "CDN config") — P1, XS

Replace `api.py:709-711` with a small `StaticFiles` subclass. It serves precompressed `.br`/`.gz` siblings and sets cache headers per path. I prototyped and measured it in `%TEMP%\mfcdn\srv.py`.

```python
# src/moyung_flow/api.py (near the imports, line ~22)
import mimetypes
from starlette.staticfiles import StaticFiles


class SpaStatic(StaticFiles):
    """Hashed /assets/* -> immutable 1y; everything else -> no-cache (ETag revalidation).
    Serves precompressed .br/.gz siblings when the client accepts them."""

    ENC = (("br", ".br"), ("gzip", ".gz"))

    def file_response(self, full_path, stat_result, scope, status_code=200):
        accept = dict(scope["headers"]).get(b"accept-encoding", b"").decode()
        enc = next(
            (
                (e, Path(f"{full_path}{x}"))
                for e, x in self.ENC
                if e in accept and Path(f"{full_path}{x}").is_file()
            ),
            None,
        )
        if enc:
            resp = super().file_response(enc[1], enc[1].stat(), scope, status_code)
            resp.headers["content-type"] = (
                mimetypes.guess_type(str(full_path))[0] or "application/octet-stream"
            )
            resp.headers["content-encoding"] = enc[0]
        else:
            resp = super().file_response(full_path, stat_result, scope, status_code)
        resp.headers["vary"] = "Accept-Encoding"
        resp.headers["cache-control"] = (
            "public, max-age=31536000, immutable"
            if scope["path"].startswith("/assets/")
            else "no-cache"
        )
        return resp


# api.py:711
app.mount("/", SpaStatic(directory=dist, html=True), name="web")
```

Notes:
- Each encoded variant gets its **own** ETag, because the ETag comes from the served file's mtime and size. That is correct under `Vary: Accept-Encoding`.
- Add `charset=utf-8` for JS and CSS to the content-type if desired. Browsers don't need it for module scripts.
- Do **not** add `GZipMiddleware` over the static mount without excluding fonts. In the prototype it re-gzipped the woff2: 48,256 → 48,249 B, wasted CPU, and a duplicated `Vary` header [M]. Precompressed files are enough for static content.

## 2. Edge caching rules (Cache-Control per path)

| path | header | why | status |
|---|---|---|---|
| `/`, `/index.html` | `no-cache` (+ existing ETag/Last-Modified → 304) | Always picks up a new build; costs ~1 kB per load | prototyped [M] |
| `/assets/*` (content-hashed by Vite) | `public, max-age=31536000, immutable` | 0 requests on warm loads, including reloads in Chromium | prototyped [M] |
| `/favicon.svg`, `/icons.svg` (not hashed) | `no-cache` (falls under the "else" branch) | Unhashed names; revalidation is cheap | prototyped |
| `/api/*` GET (JSON) | `no-cache` + ETag (weak hash of the body) → 304 | Pairs with 07 P4 (`If-None-Match` in `api.ts`); details in 05 #11 | [E] |
| `/api/*` mutations, `/api/*/events` (SSE) | `no-store` | Never cache. SSE is already excluded from gzip by Starlette (`text/event-stream` in `DEFAULT_EXCLUDED_CONTENT_TYPES`) | – |

API snippet. This is a middleware next to CORS at `api.py:206`:

```python
@app.middleware("http")
async def api_cache(request: Request, call_next):
    resp = await call_next(request)
    if request.url.path.startswith("/api/"):
        resp.headers.setdefault(
            "cache-control", "no-cache" if request.method == "GET" else "no-store"
        )
    return resp
```

JSON compression for `/api` (optional): `app.add_middleware(GZipMiddleware, minimum_size=1024)`. It only matters for big `/jobs/{id}` or workbook-map payloads over a LAN. Its estimated benefit on localhost is zero. If you add it, check that FileResponse bodies already carrying `content-encoding` are skipped. Measured: Starlette 1.10 skips them.

## 3. Asset optimization strategy (fonts, SVG, favicon)

- **Fonts** (largest win, from 07 B2):
  - Ship latin-only Inter and JetBrains Mono: woff2 in dist goes from 302.7 kB to 88.6 kB [M, 07].
  - Preload Inter latin through the Vite `transformIndexHtml` plugin in 07 §3.
  - Woff2 is already compressed, so serve it without `.br`/`.gz` siblings; the compression step skips it.
  - With `immutable`, a font is downloaded once per browser profile.
- **SVG icons**: lucide icons are inlined in the JS chunks and tree-shaken, at about 25 B gz per icon [07]. Nothing to do here.
- **favicon.svg / icons.svg**: tiny and unhashed, served with `no-cache`. Optionally add `<link rel="icon" href="/favicon.svg" type="image/svg+xml">` so Edge stops requesting `/favicon.ico`, which returns 404 today [E].
- **Raster images**: none exist. AVIF/WebP and responsive images **do not apply**.

## 4. Compression setup (precompressed brotli + gzip) — P1, XS

This is a build step in `web/vite.config.ts` and needs no new dependency. Node's zlib is enough:

```ts
import { brotliCompressSync, gzipSync, constants as Z } from 'node:zlib'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const precompress = () => ({
  name: 'precompress', apply: 'build' as const, closeBundle() {
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => {
      const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p] })
    for (const p of walk('dist')) {
      if (!/\.(js|css|html|svg|json)$/.test(p)) continue
      const b = readFileSync(p); if (b.length < 1024) continue
      writeFileSync(`${p}.gz`, gzipSync(b, { level: 9 }))
      writeFileSync(`${p}.br`, brotliCompressSync(b, { params: { [Z.BROTLI_PARAM_QUALITY]: 11, [Z.BROTLI_PARAM_SIZE_HINT]: b.length } }))
    }
  } })
// plugins: [..., precompress()]
```

- Results [M]: critical path (index.js + index.css) is **541.7 kB raw → 155.5 kB gz → 132.6 kB br**. Flow chunk: 380.5 → 126.0 → 105.1 kB.
- Combined with the 07 bundle changes, the critical path should drop to about 125 kB br [E].
- Build cost: brotli q11 on about 1 MB takes ≈1–2 s [E]. Total dist growth is about +620 kB on disk.
- If `.br`/`.gz` files are missing (for example a dev copy of dist), `SpaStatic` silently falls back to raw, so the change is safe to roll out in either order.
- Packaging: if `web/dist` is shipped in a wheel or installer, include `*.br` and `*.gz` too.

## 5. Protocol: HTTP/2 / HTTP/3

- uvicorn is HTTP/1.1 only. Alternatives:
  - **hypercorn**: h2, plus h3 through aioquic.
  - **granian**: h2.
  - **Caddy** as a local reverse proxy: automatic h2/h3, plus `encode zstd br gzip` and `file_server precompressed br gzip`.
- **Not worth it for localhost or LAN.**
  - Over plain HTTP, browsers only use h2 with TLS. A local TLS setup (certificates, trust) costs more than it saves.
  - The page makes only 7 requests [M], and Chromium opens 6 parallel HTTP/1.1 connections with ~0 RTT on loopback.
  - Estimated gain: under 10 ms locally, and under 30 ms on a LAN with the vendor split [E].
- Revisit only for a hosted deployment, where the CDN or proxy terminates h2/h3 in any case.

## 6. Geographic distribution

**N/A.** The tool runs on a single machine and serves itself or its LAN, and the data (`MOYUNG_FLOW_HOME`) is local. There are no regions, PoPs, geo-DNS, or origin shield to plan for. See §7 for the hosted case.

## 7. If deployed as a hosted multi-user service

This is guidance only and assumes nothing exists today.

1. **Split origins.**
   - Put the static SPA (`web/dist`) on object storage, such as S3, R2, or Azure Blob, behind a CDN: CloudFront, Cloudflare, or Azure Front Door.
   - Run FastAPI as an API-only origin under `/api/*` on the same hostname, using CDN path routing. That avoids CORS; the current CORS config, `api.py:206-211`, is dev-only.
2. **CDN cache behaviors.**
   - `/assets/*`: honor the origin's `immutable, max-age=31536000`, with edge TTL 1 year. Cache key = path plus `Accept-Encoding` (normalized br/gzip). Do not forward cookies or the query string.
   - `/` and `/index.html`: `no-cache` at the browser. Either an edge TTL of 0–60 s, or a long edge TTL with **invalidate `/index.html` on deploy**. Never invalidate `/assets/*`, because hashes make that unnecessary.
   - `/api/*`: bypass the cache (`CachingDisabled`/`no-store`). Forward `Authorization` and `If-None-Match` so the origin can return 304.
   - `/api/*/events` (SSE): no buffering and no compression at the edge, with an origin read timeout of at least 100 s or a heartbeat. On Cloudflare and CloudFront, check the idle-timeout limits and send a comment ping every 15–30 s.
3. **Compression.**
   - Upload the `.br`/`.gz` siblings with matching `Content-Encoding` metadata, or let the CDN compress (Cloudflare and CloudFront both do br/gzip automatically).
   - Enable HTTP/2 and HTTP/3 at the edge; it is free there.
4. **Security headers at the edge.** HSTS, `Content-Security-Policy: default-src 'self'` (the SPA is all same-origin), `X-Content-Type-Options: nosniff`.
5. **Geography.**
   - One API region near the data or users.
   - Static assets are globally cached by the CDN.
   - Multi-region API only if users are distributed and the per-job state (currently local files) moves to a shared store. That is a larger architectural change than CDN configuration.
6. **Deploys.** Upload `/assets/*` first, then `index.html`. Keep old asset files for at least one deploy so open tabs can still lazy-load old chunks such as `Flow-*.js`.

## 8. Priority

| P | Item | Where | Benefit | Basis |
|---|---|---|---|---|
| 1 | `no-cache` on index.html + `immutable` on `/assets/*` (`SpaStatic`) | `src/moyung_flow/api.py:709-711` | Correctness (no stale index after rebuild); 0-request warm loads | [M] |
| 1 | Precompress br/gz build step + `SpaStatic` serving | `web/vite.config.ts`, `api.py:711` | Cold load 587 → 180 kB; −325 ms on a 10 Mbit LAN; ~0 on localhost | [M] |
| 2 | `/api` Cache-Control (`no-cache`/`no-store`) + ETag | `api.py:206` middleware; 05 #11 | Enables 07 P4's 304 path | [E] |
| 3 | Latin-only fonts + preload (07 B2) | `web/src/main.tsx:1-2`, `vite.config.ts` | −214 kB of fonts in dist; earlier font discovery | [M, 07] |
| 4 | Optional GZip for `/api` JSON (exclude static) | `api.py:206` | LAN only | [E] |
| – | HTTP/2/3, CDN, geo distribution | – | Not applicable locally (see §5–7) | – |

Method notes:
- Precompressed copy of dist: `%TEMP%\mfcdn\dist`, with sizes from `comp.mjs`.
- Server prototype: `%TEMP%\mfcdn\srv.py`, which mounts `SpaStatic` with `create_app(web_dir="")`.
- Playwright script: `%TEMP%\mfcdn\pw.cjs`, run with the repo's `web/node_modules/playwright` against Edge, throttled through CDP `Network.emulateNetworkConditions`.
- The repository source was not modified. Both servers were stopped afterwards.
