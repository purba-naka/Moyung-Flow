# moyung-flow: Backend Performance Plan (05)

Date: 2026-12-03. Inputs: `01-profiling.md` (profile) and `04-database.md` (data path and caches). This plan builds on 04 and refers to its items as **04#n**. It does not repeat them.
Scratch work is in `C:\tmp\mfbe\`:
- `srv.py`: the stock app with a fake LLM that sleeps 20 s
- `srv2.py`: the same app with prototype fixes patched in
- `m1.py`: payload and gzip sizes
- `m2.py` / `m3.py`: starvation tests

Setup: uvicorn on :8141 and :8142, temp `MOYUNG_FLOW_HOME=C:\tmp\mfbe\home`, seeded with `seed_demo.py --api`, plus a 50k-row CSV. Both servers were stopped afterward. I made no repo edits and did not touch `~/.moyung-flow`.
Legend: **[M]** measured, **[E]** estimated.

## 0. What applies to a single-user local app

| Topic | Applies? |
|---|---|
| GraphQL / DataLoader | **No.** There is no GraphQL. The "N+1" problems here are a per-job loop on the server and duplicate fetches from the frontend (§3). |
| Redis / CDN / distributed rate limiting | **No.** Everything runs in one process (see 04 §0). |
| HTTP caching (ETag / 304) | **Yes, but cheap wins only.** The transfer cost is on loopback. The value is skipping the work on the server and skipping a React re-render when nothing changed. |
| Compression | **Marginal.** It is useful only for remote or LAN use, and for `/api/nodes` (§2.3). |
| Async / thread pools / bulkheads | **Yes, and this is the most important new finding.** Two starvation bugs were reproduced (§1.1, §1.2). |
| Pagination | **Yes, for files that grow without limit** (chat, chat_archive, scan_log, runs). The cost is parse time in `read_meta`, not the response. |
| Circuit breaker for LLM | **A light version.** There is one provider and one user, so timeouts, bounded retries and a short "provider down" cooldown are enough. |

## 1. Optimized code proposals (with metrics)

### 1.1 The SSE stream holds a thread from the *default asyncio executor* (bug, [M])
`api.py:702` calls `asyncio.to_thread(runner.events_after, …)`, and that call blocks for up to 15 s (`runner.py:36-43`). `asyncio.to_thread` uses the **loop's default `ThreadPoolExecutor`**, which has `min(32, cpu+4)` = 24 workers on this 20-core box. It does **not** use AnyIO's 40-token limiter.

What the tests showed:
- **Sync endpoints were unaffected.** With 45 open streams, `GET /jobs/{id}` stayed at 26–33 ms against a 30 ms baseline [M] (`m2.py`).
- **New SSE subscribers starved.** With 40 idle streams, a new tab's `run_started` event arrived **12 559 ms** after the POST, against 70 ms with 5 streams [M] (`m3.py sse`).
- **Anything else that uses `asyncio.to_thread` / `run_in_executor` queues behind the streams.**

Each tab holds one stream, and `EventSource` reconnects leave half-dead streams around until they time out. 24 or more streams is reachable with a few tabs, dev-server HMR reloads and job switching.

**Fix: SSE driven by notifications, with no thread per stream.** It was prototyped in `srv2.py`. Result: **37.7 ms** event latency with 40 open streams [M].
```python
# runner.py: add async waiters, notified thread-safely from emit()
class Runner:
    def __init__(self, ws):
        ...
        self._waiters: dict[str, set[tuple[asyncio.AbstractEventLoop, asyncio.Event]]] = {}

    def emit(self, job_id, kind, **data):
        with self._cond:
            ...  # unchanged append + notify_all (keeps events_after for tests/CLI)
            waiters = list(self._waiters.get(job_id, ()))
        for loop, ev in waiters:
            loop.call_soon_threadsafe(ev.set)

    def snapshot_after(self, job_id, seq) -> list[dict]:  # non-blocking
        with self._cond:
            return [e for e in self._events.get(job_id, []) if e["seq"] > seq]

    @contextmanager
    def subscribe(self, job_id):
        key = (asyncio.get_running_loop(), asyncio.Event())
        with self._cond:
            self._waiters.setdefault(job_id, set()).add(key)
        try:
            yield key[1]
        finally:
            with self._cond:
                self._waiters[job_id].discard(key)


# api.py:695-707
async def stream():
    seq = after
    with runner.subscribe(job_id) as ev:
        while True:
            ev.clear()
            batch = runner.snapshot_after(job_id, seq)
            for e in batch:
                seq = e["seq"]
                yield {"event": e["kind"], "id": str(seq), "data": json.dumps(e)}
            if not batch:
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(ev.wait(), 15)


return EventSourceResponse(stream(), ping=15)
```
Also:
- Honour the `Last-Event-ID` header as `after`, so reconnects don't replay events. The UI reloads on any replayed `run_finished`, which today triggers an extra job+gates fetch after every reconnect [E].
- sse-starlette cancels the generator on client disconnect, and the `finally`/context manager removes the waiter. No thread leaks.

### 1.2 A stuck LLM call starves every sync endpoint (bug, [M])
`POST /chat` (`api.py:485`) is a sync `def`, so it runs inside AnyIO's 40-token threadpool for the **whole agent turn**. A turn is up to 24 LLM steps plus sub-agents, and litellm gets **no timeout** (`agent.py:216`). The test used 45 chats (one per job) against a fake LLM that blocks for 20 s. Result: `GET /api/health` took **18 039 ms**, against ~2–25 ms normally [M]. The test is extreme for one user, but the failure mode is real at much lower numbers. Its sources:
- An LLM call can hang for minutes.
- `spawn_subagent` runs inside the same thread.
- Sync work is also heavy outside chat: gates at 100–420 ms (01), validate at up to 5.4 s, PUT spec, `watch/scan`, and `/profile`.

These all share the same 40 tokens.

**Fix: bulkheads.** The prototype in `srv2.py` used `CapacityLimiter(4)` for chat. With the same 45 stuck chats, **health took 24.8 ms and `GET /jobs/{id}` took 39 ms** [M].
```python
# new src/moyung_flow/pools.py
import anyio, functools

LLM = anyio.CapacityLimiter(int(os.environ.get("MOYUNG_FLOW_LLM_SLOTS", 4)))  # agent turns
HEAVY = anyio.CapacityLimiter(
    4
)  # validate, PUT/PATCH spec, profile, tools/*, watch/scan, load/plan


async def offload(limiter, fn, *a, **k):
    return await anyio.to_thread.run_sync(
        functools.partial(fn, *a, **k), limiter=limiter, abandon_on_cancel=False
    )


# api.py:485 becomes async and delegates:
@app.post("/api/jobs/{job_id}/chat")
async def chat(job_id: JobId, body: Chat) -> dict:
    return await offload(pools.LLM, _chat_sync, job_id, body)  # _chat_sync = today's body
```
- Light GETs (`/jobs/{id}`, `/flow`, `/spec`, `/chat`, `/knowledge`, `/scan-log`, `/runs/last`, `/nodes`, `/health`) stay as sync `def`. They take 2–15 ms and use the default 40 tokens, which now nothing heavy can drain.
- `/api/health` and `/api/settings` can be `async def`, because they don't block. Health then answers even if the pool is exhausted.
- **Runs** already use a dedicated `threading.Thread` per job with at most one per job (`runner.py:60`), so they already sit in their own bulkhead. Add a global cap of `MOYUNG_FLOW_MAX_RUNS` (default 2) concurrent runs, using a semaphore in `Runner._run`. With the DuckDB `MEMORY_LIMIT=4GB` per connection (04#11), parallel runs over-commit RAM. When the cap is reached, queue the run and emit `run_queued`.
- **Watcher** (`watch.py:113`) already runs on its own daemon thread. Leave it.
- Raising the default token count (`anyio.to_thread.current_default_thread_limiter().total_tokens = 64` at startup) is a cheap extra cushion, not a substitute.

### 1.3 Hot-path algorithms in moyung-flow (beyond 04)
| Where | Now | Change | Gain |
|---|---|---|---|
| `api.py:278-299` `list_jobs` | Per job: `Job.open` + full `model_dump` + `read_meta` + `host.gates` (rebind) | 04#3 and 04#4 (persisted `blocking` in meta). Also dump only the fields it uses (`st.files`, `st.runs[-1]`, `st.hitl.pending`), not the whole state, and read through 04#5's read-only view | 2.9 s → ~50 ms warm (04). The partial dump saves a further ~1 ms per job [E] |
| `api.py:229-231` `state()` | `tools(job_id)` opens the job, then `Job.open` opens it again | `t = tools(job_id); st = t.job.state` | −1.7 ms per GET [M per-open cost from 01] |
| `api.py:439-443` `/runs/last` | 2 opens + a deep copy | the same reuse (also 04#5) | 15 → ~8 ms on big-200000 [E] |
| `api.py:493` chat | `t.job.state` triggers a deep copy just to read the version | use 04#5's read-only accessor | ms-level |
| `api.py:542-547, 582-589` `_find_proposal`/`_set_proposal` | Linear scan of all chat messages | fine, because chat is bounded by §3.4 | – |
| `runner.py:40` `fresh()` | Scans the whole 500-event log on every wake | `bisect` on seq, since seq is monotonic. A slice of `log[-k:]` is enough | µs; matters only together with 1.1 |
| `workspace.read_meta` | Parses all of `flow.json`, including **every chat trace and 20 archived conversations**, on every `get_job`, `list_jobs` (×N), `chat`, and `scan-log` | §3.4: move chat and archive into separate files | grows with use, so it is unbounded today [E] |

## 2. Caching plan (integrating 04 §3)

### 2.1 Server-side caches: 04 owns these
04#3 (gates), stat→sha, 04#9 (profile) and 04#2 (parse) are unchanged. This plan adds:
- **Version token per job.** It is the key for both the 04 caches and HTTP validators:
  `vtoken(job) = f"{state.version}.{meta_mtime_ns}.{runner.seq(job)}"`
  Its parts:
  - `state.version`: bumped by every moyung state write (04 §3.1)
  - `meta_mtime_ns`: the `flow.json` mtime (chat, run_requests, watch, scan_log)
  - `runner.seq`: catches `running` changes

  Computing it costs one `stat` plus an int read, ~0.01 ms [E].
  `Job.open` is still needed to read `state.version`. Alternatively, use the mtime of `state/job-<id>.json` (one stat, ~0.004 ms [M in 04]) and **skip `Job.open` completely on a 304**.
- **The `/api/nodes` catalog** (17.5 KB [M], static per process). Compute it once with `functools.cache` and add `Cache-Control: max-age=3600` plus an ETag of the moyung version.
- **Single-flight / request coalescing** for expensive idempotent reads: gates, profile, `tools/workbook_map`, and validate with the same spec text. Concurrent identical calls share one future. This collapses the duplicate gates (01 #3) and duplicate workbook_map (01 Discovery) **on the server**, even before the frontend is fixed.
```python
# cache.py (next to 04's LRU)
_inflight: dict[tuple, Future] = {}
_lock = threading.Lock()


def single_flight(key, fn):
    with _lock:
        fut = _inflight.get(key)
        owner = fut is None
        if owner:
            fut = _inflight[key] = Future()
    if not owner:
        return fut.result(timeout=120)
    try:
        fut.set_result(r := fn())
        return r
    except BaseException as e:
        fut.set_exception(e)
        raise
    finally:
        with _lock:
            _inflight.pop(key, None)


# host gates: single_flight(("gates", job_id, vtoken), lambda: lru.get_or(..., compute))
```
Expected effect: Flow open does gates once instead of twice, so −100–420 ms of CPU per open, and wall time drops by up to the same amount when the two calls collide [E from 01 numbers].

### 2.2 HTTP validators (ETag / Cache-Control)
| Endpoint | ETag source | Cache-Control |
|---|---|---|
| `GET /jobs` | hash of the list of `(id, vtoken)` | `no-cache` (always revalidate) |
| `GET /jobs/{id}`, `/gates`, `/flow`, `/spec`, `/runs/last`, `/knowledge` | `W/"{vtoken}"` (gates: plus the source stat keys from 04 §3.1) | `no-cache` |
| `GET /spec?version=n` (n>0), `/profile?file=` | immutable: `"{sha256}:{ref}"` / `"{n}"` | `private, max-age=31536000, immutable` |
| `GET /chat`, `/scan-log`, `/chat/conversations` | meta mtime | `no-cache` |
| `GET /nodes` | moyung version | `max-age=3600` |

Implementation: a small helper is better than middleware here, because middleware would compute the body first and lose the saving.
```python
def conditional(request: Request, etag: str, build: Callable[[], Any], cc="no-cache"):
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": cc})
    return JSONResponse(build(), headers={"ETag": etag, "Cache-Control": cc})
```
The browser `fetch` revalidates automatically with `cache: 'no-cache'` semantics, because the browser HTTP cache sends `If-None-Match`. So `api.ts:112` needs **no change** for basic support. A 304 skips `Job.open`, the deep copy, `model_dump` and serialization. That is ~5–15 ms → ~1 ms per call [E].

Frontend follow-up (optional): when the body would be identical, `useAsync` should keep the previous object reference. Comparing ETags is enough for that, and it avoids re-rendering React Flow with 82 nodes, which takes 50–90 ms of long tasks (01) on SSE-driven reloads.

**Correctness:**
- Validators must include every input. Gates depend on the source files, so their key must include the stat keys.
- Never apply an ETag to POST/PUT.
- A run's gate decisions never use HTTP or LRU caches (04 §3).

### 2.3 Compression: measured, low priority
Payload sizes (gzip level 6) [M], with gzip CPU ≤0.9 ms:

| Endpoint | Raw | Gzipped | Ratio |
|---|---|---|---|
| `/nodes` | 17.5 KB | 5.2 KB | 3.4× |
| `/jobs/{id}` | 3.2 KB | 0.9 KB | 3.5× |
| `/flow` | 1.4 KB | 0.4 KB | 3.4× |
| `/runs/last` | 2.4 KB | 1.0 KB | 2.4× |
| `/jobs` (3 projects) | 1.8 KB | 0.8 KB | – |
| `/gates` | 0.3 KB | – | – |
| `/profile` (50k rows) | 1.0 KB | 0.5 KB | – |
| `workbook_map` | 0.7 KB | 0.4 KB | – |
| `sample_data` | 120 B | – | – |

Payloads are small, because profiles and previews are summaries, not rows. On loopback, the gzip time (~0.1–0.9 ms) is about the same as the transfer time it saves, so the net gain is ~0.

- **Recommendation:** `GZipMiddleware(minimum_size=4096, compresslevel=5)`. This only touches `/nodes`, large `/jobs` lists (33+ projects ≈ 20 KB [E]), long chats and wide-80 flows, and it helps when the UI is opened over the LAN. It was verified in `srv2.py`: `/nodes` was served at 5 315 B, and `text/event-stream` is excluded by Starlette, so SSE is unaffected.
- The static `web/dist` assets matter more: 428 KB+381 KB of JS (01). Serve them precompressed (vite `build.rollupOptions` + a `.gz` lookup) or let GZip cover them, and add `Cache-Control: immutable` on hashed `/assets/*`.

## 3. API improvements (N+1 and round-trips)

### 3.1 `GET /api/jobs/{id}/view`: shell payload in one call
Today `App.tsx:168-171` fires `api.job` + `api.gates` in parallel, and the Flow page re-triggers both (01: `/jobs/X` and `/gates` twice per Flow open). Proposal:
- The view returns `{job, gates, vtoken}` and supports an ETag.
- Flow-specific data stays on `/flow`, `/runs/last`, `/spec` and `/nodes` (`Flow.tsx:43`), but those also get ETags, and `/nodes` is cached for the session (§2.1).

Expected effect: Flow open goes from 9 calls to 6, and gates are computed once instead of twice. With 04#3 warm, the view costs ~10 ms against 100–420 ms today [E]. Also fix the cause of the double mount on the client side (confirm whether it is a `JobShell` remount on tab change or a second `useAsync`), and make `api.ts` dedupe in-flight identical GETs (a `Map<url, Promise>` cleared on settle). That is about 10 lines and it also fixes Discovery's double `workbook_map` (`pages/Discovery.tsx:34` and `components/discovery/Files.tsx:27`).

### 3.2 Post-run refresh chain (`App.tsx:173-178`)
On `run_finished`/`approved`/`agent_turn`, the client debounces for 250 ms and then reloads job+gates (the gates rebind costs 100–400 ms), and pages reload their own data.

**Proposal:**
- Put `vtoken` and a `changed: ["job","gates","flow","chat"]` hint into the SSE event data. The emitter knows what changed: a run changes job, flow and runs; `approved` changes gates; `agent_turn` changes chat and maybe the spec.
- The client reloads only the affected resources.
- With ETags in place, unchanged resources come back as 304 in ~1 ms.

Expected effect: an agent turn without a proposal costs 0 gates computations, against one today.

### 3.3 `list_jobs` shape
Keep the single request. Return `decisions` from the persisted blocking count (04#4). Add `vtoken` per row so the Projects page can skip unchanged rows. Add `?fields=` only if more columns are added later. Pagination is not needed below ~200 projects: rows are ~600 B [M], and the cost is server compute, which §1.3 removes.

### 3.4 Pagination and bounded logs
| Data | Now | Proposal |
|---|---|---|
| `chat` (`api.py:480-483`, stored in `flow.json`) | unbounded, includes full tool traces | Store in `jobs/<id>/chat.jsonl` (append-only), with `GET /chat?before=<idx>&limit=50`. Keep traces in a separate file, fetched on expand via `GET /chat/{idx}/trace`. Stop `read_meta` from parsing chat. The agent already slices `history[-30:]` (`api.py:497`), so it only needs a tail read |
| `chat_archive` | ≤20 conversations × full messages inside `flow.json` | Store as `jobs/<id>/chats/<cid>.jsonl`. `/chat/conversations` then reads a small index |
| `scan_log` (`api.py:365-368`) | unbounded list in meta | Cap at 500 entries in `watch.py` and serve `?limit=100&before=` |
| `runs` (in moyung state, returned whole by `/jobs/{id}`) | grows per run | `/jobs/{id}` returns `runs[-20:]` + `runs_total`. Add `GET /runs?before=&limit=` for the Runs page (`Runs.tsx:32`). The cap belongs in moyung state long term (moyung repo) |
| SSE log | already capped at `LOG_KEEP=500` (`runner.py:13`) | ok |

Use cursor pagination (`before=<seq|index>`), not offsets, because logs only append.

### 3.5 Batch operations
- **Upload several files at once:** `POST /files` with multiple `UploadFile`s gives one `add_file` per file but one state write [E]. Also move the `await file.read()` + `save_upload` (`api.py:371-377`) off the event loop. Today this `async def` does the sync disk write and sha256 **on the loop thread**: 68 ms for 6.8 MB (01), which blocks every SSE stream for that time. Use `await offload(HEAVY, ...)` and stream to disk in 1 MB chunks rather than calling `file.read()` on the whole file.
- **Approve several gates:** `POST /approve` with a list, then one `emit`. One click approving 2–3 gates triggers one reload instead of three.
- Not needed: batch GET of jobs, because `/view` and `/jobs` already cover it.

### 3.6 Async vs sync: endpoint-by-endpoint
| Class | Endpoints | Execution |
|---|---|---|
| Non-blocking | health, settings, events, chat/stop | `async def` |
| Light I/O (<20 ms) | jobs/{id}, flow, spec, chat GET, knowledge, scan-log, runs/last, nodes (cached), view (with 04#3), list (with 04#4) | keep sync `def` in the default pool (40) |
| Heavy CPU/DuckDB | gates (cold), profile, validate, PUT/PATCH spec, tools/*, load/plan, watch/scan, proposals/apply (validates), upload | `async def` + `offload(HEAVY)` (4 slots) |
| LLM | chat POST | `async def` + `offload(LLM)` (4 slots) + timeouts (§4) |
| Runs | POST runs | dedicated thread (exists) + global run semaphore |

The prototype numbers are in §1.1 and §1.2. Converting everything to `async` does **not** help. moyung and DuckDB are synchronous, and the GIL is released inside DuckDB anyway, so threads are the right model. The point of this change is isolation.

## 4. Resilience patterns
1. **LLM timeouts** (`agent.py:216`):
   - Pass `timeout=float(env MOYUNG_FLOW_LLM_TIMEOUT or 120)` and `num_retries=2` to `completion(...)`. litellm retries with backoff on 429/5xx/connection errors.
   - Today there is no timeout, so the litellm/provider default applies, which is minutes.
   - Add a **turn deadline**: wall-clock `deadline = now + 600 s`, checked in `_loop` next to `cancel` (`agent.py:209`). The token budget alone does not bound time.
2. **Cancellation that works mid-call.** `cancel` (`api.py:492`, `agent.py:209,235`) is checked only between steps, so a hanging call ignores Stop. Run each `completion` through a small executor and wait on `cancel.wait(0.25)` while the future is not done. On cancel, return immediately and abandon the future: the thread finishes into the void, but the timeout bounds it. Alternatively, use `litellm.acompletion` with `asyncio.wait({task, cancel_waiter})`, but that needs an async agent loop (larger change). Client disconnect: once chat is `async def` + offload (§1.2), the request can see `request.is_disconnected()` and set `cancel`.
3. **Light circuit breaker.**
   - After 3 consecutive connection/auth/5xx failures within 60 s, short-circuit new turns for 30 s with `_llm_failure`'s message plus `retry_after`. Expose the state in `/api/health` (`llm: "ok"|"open"`) so the UI can disable Send instead of waiting.
   - Auth errors (401/403) open the breaker until the config changes. `config_problems()` already exists (`api.py:724`), so reuse it.
   - The breaker is in-memory and per process, which is fine.
4. **Bulkheads.** These are in §1.2 and §3.6: LLM(4), HEAVY(4), default(40), runs (thread + semaphore 2), SSE (no threads). A stuck LLM can no longer delay UI reads (measured: 18 s → 25 ms).
5. **Timeouts on heavy sync work.** Rejecting a request is better than letting it queue forever. `offload` with `anyio.fail_after(60)` around the *wait* answers 503 `{"detail":"busy","retry_after":2}` when the HEAVY queue stays full. The thread itself can't be killed, so cap the work instead: 04#1 brings validate from 5.4 s to ~0.6 s.
6. **Runs.** Add the `run_queued` state and the global semaphore (§1.2). Run cancellation (`DELETE /runs/current` → `DuckDBPyConnection.interrupt()`) needs moyung to expose the connection or a cancel hook (moyung repo). Until then, document that runs are not cancellable.
7. **Idempotency.** `POST /runs` is already guarded per job (409). `POST /chat` is guarded per job via `cancels`. Proposals apply has a status check. That is enough for a single user.
8. **Watcher.** Wrap `scan_once` per job in try/except with exponential backoff on repeated failures (`watch.py:22`), so one broken folder can't spin and spam the log.

## 5. Priority order

| P | Change | Repo | Where | Effort | Impact |
|---|---|---|---|---|---|
| 1 | Notification-driven SSE, no thread per stream, `Last-Event-ID`, bisect | moyung-flow | `runner.py:25-43`, `api.py:695-707` | S (½ day) | new-tab event latency with 40 streams 12.6 s → 38 ms **[M]** |
| 2 | Bulkheads: `pools.py`; chat → `offload(LLM)`; heavy → `offload(HEAVY)`; health async; upload off-loop | moyung-flow | new `pools.py`; `api.py:241,334-340,370-377,394-437,485,549,690` | S–M (1 day) | UI reads with stuck LLMs 18 s → 25–39 ms **[M]** |
| 3 | LLM `timeout` + `num_retries` + turn deadline + mid-call cancel | moyung-flow | `agent.py:126-131,208-219`; `api.py:492` | S | bounds the worst-case turn; Stop responds in ≤250 ms [E] |
| 4 | 04#3 / 04#4 / 04#9 caches + single-flight | moyung-flow | `host.py:38-130`, `cache.py`, `api.py:278-299` | M (04's estimate) | `/jobs` 2.9 s → ~50 ms; duplicate gates collapse [E] |
| 5 | `/jobs/{id}/view` + `vtoken` + ETag helper on read endpoints; `/nodes` cached | moyung-flow | `api.py:229-336,379-443` | S–M | Flow open 9 → 6 calls; SSE reloads mostly 304 at ~1 ms [E] |
| 6 | Frontend: use `/view`; in-flight GET dedupe in `api.ts`; reload only on `changed` hints; keep refs on equal ETag | frontend | `web/src/api.ts:112`, `App.tsx:168-179`, `pages/Discovery.tsx:34`, `lib.ts:26-41` | S | removes the duplicate gates and workbook_map (01: 100–420 ms and 76 ms each) and avoids re-rendering 82-node React Flow [E] |
| 7 | SSE `changed`/`vtoken` hints in event data | moyung-flow + frontend | `runner.py:25`, `api.py:473,522`, `App.tsx:177` | XS | agent turn without a proposal: −1 gates computation [E] |
| 8 | Chat and archive to jsonl + pagination; scan_log cap; `runs[-20:]` + `/runs` paging | moyung-flow (+ moyung for a state runs cap) + frontend (Chat, Runs) | `api.py:480-654`, `workspace.py`, `watch.py`, `Runs.tsx:32` | M | `read_meta` stays O(1) as history grows [E] |
| 9 | Circuit breaker + `llm` field in health | moyung-flow + frontend (disable Send) | `agent.py:216,324`, `api.py:241` | S | fast failure while the provider is down |
| 10 | Global run semaphore + `run_queued` | moyung-flow (+ frontend label) | `runner.py:48-82` | XS | prevents RAM over-commit (04#11) |
| 11 | GZip(min 4096) + precompressed/immutable static assets | moyung-flow | `api.py:206-211,709-711` | XS | /nodes 17.5 → 5.2 KB **[M]**; matters only on a LAN |
| 12 | Batch approve, multi-file upload | moyung-flow + frontend | `api.py:370,470` | S | fewer reloads per action |
| 13 | Run cancellation via `con.interrupt()` hook | **moyung** + moyung-flow + frontend | moyung `engine.py`/`nodes/base.py:296`; `runner.py` | M | user-cancellable long runs |
| – | moyung engine speedups (04#1, #2, #5–#8, #10) | **moyung** | see 04 §5 | – | they remove most of the HEAVY-pool load |

**Sequencing:**
- **P1–P3** are independent bug and resilience fixes in moyung-flow only. Ship them first, with tests:
  - Open 40 SSE streams in TestClient/httpx and assert event latency.
  - Run a fake `completion` that sleeps, then assert that `/health` and `/jobs/{id}` stay under 100 ms.
- **P4–P7** form the caching and API layer. They depend on 04#3, and the frontend changes (P6) ship together with P5.
- **P8** is a storage migration. Read the old `flow.json["chat"]` on first access and move it.

**Validation:** re-run `C:\tmp\mfbe\m2.py` and `m3.py` (sse 40 / chat 45) and the 01 journeys. Done means:
- event latency is under 100 ms;
- health is under 50 ms with stuck LLMs;
- Flow open shows a single gates call in the Playwright network log.
