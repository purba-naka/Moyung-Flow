# moyung-flow: "Distributed" Performance Plan (06)

Date: 2026-12-03. Builds on `01-profiling.md` and `05-backend.md`. Items from 05 are cited as **05§x / P#** and are not repeated here.
Scratch work is in `C:\tmp\mf06\` (`m.py`). It used a copy of 05's seeded home (`C:\tmp\mf06\home`), uvicorn `--factory` on :8166 (stopped afterward), and orjson 3.13 installed with `uv pip install --target C:\tmp\mf06\lib`. tiktoken 0.14 was already in the venv. I made no repo edits.
Legend: **[M]** measured, **[E]** estimated.

## 0. What does and does not apply

moyung-flow is **one process**. It runs FastAPI/uvicorn, an in-process DuckDB (`moyung`), one run thread per job (`runner.py:60`), one watcher thread (`watch.py:113`), and SSE to the browser. Its only remote dependency is the LLM provider, which it calls over HTTPS through litellm.

| Requested item | Applies? | Why |
|---|---|---|
| Microservices, service mesh, gRPC, mTLS between services | **No** | There is only one service. Adding a network hop would only add latency. |
| Kafka / RabbitMQ / NATS | **No** | The "queue" is the in-memory event log in `Runner` (§2). One producer process and a few local consumers don't justify a broker. |
| Redis / memcached / distributed cache | **No** | There is one process and one user. The local caches planned in 04/05 (LRU gates/profile, single-flight, ETag) cover it (§3). |
| Load balancer, sticky sessions, CDN | **No (today)** | See §6 for what changes in a multi-user server. |
| Browser↔API communication | **Yes** | Request count, SSE design, keep-alive, and serialization (§1). |
| In-process event bus | **Yes** | Runner events, watcher triggers, and SSE fan-out (§2). |
| Remote service = LLM provider | **Yes, and it is the main one** | Round trips, prompt size and caching, streaming, parallelism (§4). |

## 1. Service communication: browser ↔ API

### 1.1 Requests per journey
These numbers come from 01 §3 with the 05 fixes applied.

| Journey | Today | After 05 P5/P6 | Note |
|---|---|---|---|
| Open Flow | 9 calls, 2× gates | 6 calls, 1× gates | 05§3.1 |
| Discovery | `workbook_map` ×2 | ×1 | in-flight dedupe (05 P6) |
| Event-driven refresh (`run_finished`/`approved`/`agent_turn`) | job+gates (+ page data) | only the resources named in `changed`, mostly 304 | 05§3.2 / P7 |
| Watcher finds a new file | **0 events**: the UI learns nothing until the next reload | 1 `scan` event (§2.3) | new finding |
| Idle | 0 requests, plus a 15 s ping on SSE | same | fine |

### 1.2 SSE event design
- **Model.** Today the server sends a "something happened" event (`kind` + small data, `api.py:705`), and the client reloads everything (`App.tsx:173-178`). The events are tiny (<300 B, apart from `run_finished.text` ≤4 000 chars, `runner.py:78`), so payload size is not a problem. The problem is the **reload fan-out** each event triggers.
- **Recommendation:** keep sending notification events, not data. Add `changed: [...]` and `vtoken` (05 P7). Don't push full resources over SSE. Combined with ETag/304, "notify, then revalidate" is simpler and stays correct after a reconnect.
- **New event kinds the UI lacks today:**
  - `agent_step` for each tool call. This drives perceived latency (§4.4).
  - `scan` from the watcher (§2.3).
  - `run_progress` per step, if moyung exposes a callback. Optional.
- **Reconnects:** honour `Last-Event-ID` (05§1.1). Add a `resync` event when the cursor has fallen out of the 500-event window (§2.2).

### 1.3 HTTP/1.1 keep-alive, HTTP/2, and the 6-connection limit
- uvicorn speaks **HTTP/1.1 only**: h11, or httptools when it is installed. It is installed (`httptools 0.9`). Keep-alive is on, with a 5 s idle timeout by default.
  - On loopback, a new connection costs **904 µs** and a keep-alive request **398 µs** [M].
  - The browser reuses connections automatically. The gain from raising `timeout_keep_alive` to 30–75 s (`api.py:728` → `uvicorn.run(..., timeout_keep_alive=60)`) is ~0.5 ms per request after an idle gap [M-derived]. That is negligible but free.
- **HTTP/2 doesn't apply locally.** uvicorn has no h2. Hypercorn does, but browsers only use h2 over TLS, and a local self-signed TLS certificate costs more than it saves.
- **Real issue: the per-origin limit.** Browsers allow at most **6 HTTP/1.1 connections per origin**, and each open tab holds one of them permanently for its `EventSource`. With 4–5 tabs open, or HMR leaving zombie streams (05§1.1), new fetches queue in the browser. The page then seems frozen even though the server is idle [E, a documented browser limit].
  - Fix 1 (frontend, S): run **one shared SSE connection for all tabs** through `SharedWorker` (or a leader tab plus `BroadcastChannel`), subscribing to all open jobs with `?jobs=a,b`.
  - Fix 2 (cheap): close the `EventSource` on `visibilitychange: hidden` after 60 s, and reopen it with `Last-Event-ID` when the tab becomes visible.

### 1.4 Serialization: json vs orjson [M]
orjson is **not** in the venv, but it is installable as a wheel for cp312/win_amd64 (installed in scratch). The real payloads from the seeded home were serialized 2 000 times each. The baseline is stdlib `json.dumps(..., separators)` plus `.encode`, and the comparison is `orjson.dumps`.

| Payload | Bytes | json µs | orjson µs | Speedup |
|---|---|---|---|---|
| `/nodes` | 17 545 | 97 | 10 | 9.3× |
| `/jobs` (33 projects) | 5 708 | 37 | 5 | 7.2× |
| `/jobs/demo-penjualan` | 7 813 | 48 | 5 | 9.0× |
| `/flow` | 1 365 | 11 | 1 | 8.9× |
| `/runs/last` | 2 907 | 17 | 2 | 9.9× |
| `/gates` | 323 | 3 | 0.3 | 10× |
| chat, 200 messages with traces (synthetic) | 612 200 | 2 576 | 214 | 12× |

**Verdict:** orjson is 7–12× faster, but the absolute saving is **≤0.1 ms** on every real endpoint today. Those endpoints cost 2–400 ms because of `Job.open`, deepcopy and rebind (01, 04). The saving only matters for unbounded chat or trace payloads (≈2.4 ms per 600 KB), and 05§3.4 removes those through pagination.
- **Recommendation: low priority (XS).** Add `orjson` as a dependency and set `FastAPI(default_response_class=ORJSONResponse)`. Also use `orjson.dumps` in `update_meta`/`read_meta`, where `flow.json` parse and dump runs on every chat write and every list.
- Note that FastAPI still runs `jsonable_encoder` and pydantic validation when a `response_model` is set. That cost is larger than `dumps`, so returning plain dicts, as the code mostly does, is right.

## 2. In-process "message queue": the event bus

### 2.1 Current design (`runner.py`)
- **Producers:**
  - `Runner._run` (`run_started`/`run_finished`)
  - `api.py:473` (`approved`)
  - `:522` (`agent_turn`)
  - `:570` (`spec_saved`)
  - The watcher produces **nothing**.
- **Store:** a per-job list capped at `LOG_KEEP=500`, with a monotonic per-job `seq` and one global `Condition`.
- **Consumers:** each SSE stream pulls with a cursor (`events_after(seq)`).

This is a **log with consumer offsets**, the same model as Kafka. It is the right one: producers never block, and slow consumers cost nothing, because there are no per-subscriber queues to fill. The remaining issues:

| Issue | Effect | Fix |
|---|---|---|
| One thread per waiting stream (05§1.1) | new-tab latency 12.6 s with 40 streams [M in 05] | 05 P1: asyncio waiters plus `call_soon_threadsafe`. Already designed there. |
| `notify_all` on a **global** Condition wakes every stream for every job | O(streams) wakeups per event, each rescanning a 500-entry list | 05 P1 waiters are keyed per job. Use `bisect` on seq (05§1.3). |
| **Silent gap**: a consumer more than 500 events behind just loses events | the UI shows stale state with no signal | In `snapshot_after`, if `seq < oldest_seq - 1`, yield `{"event":"resync"}` first. The client then does a full reload. |
| `_events` / `_next_seq` keep entries for deleted jobs forever | small leak | drop them in `DELETE /jobs/{id}` |
| No coalescing on the server | a burst of agent edits (`spec_saved` ×N), then `agent_turn`, makes N client reloads (the 250 ms debounce mitigates this) | Coalesce in the SSE generator: after waking, `await asyncio.sleep(0.05)`, drain the batch, and **merge the `changed` sets** into one `refresh` event (sent next to the raw events). Clients only act on `refresh`. |
| Backpressure on the socket | sse-starlette awaits `send`, so a slow socket only stalls its own generator. The log is shared and bounded, so memory stays bounded. | No change needed. Bounded by design. |
| Runs have no queue (`POST /runs` → 409 if busy) | parallel runs over-commit RAM (04#11) | 05 P10: global semaphore plus `run_queued`. Use a `queue.Queue` with 1–2 worker threads instead of a thread per run, FIFO across jobs. |

### 2.2 Event schema (proposal)
```json
{"seq":42,"kind":"agent_step","at":...,"changed":["chat"],"vtoken":"7.1701.42","tool":"validate_spec","agent":"sub:builder"}
```
Keep each event under 1 KB, and truncate `run_finished.text` to 500 characters. The full report already comes from `/runs/last`, so 4 000 characters is redundant there.

### 2.3 Watcher → run trigger path (`watch.py`)
- **No notification.** `scan_once` appends `run_requests` to meta (`watch.py:93-101`) but never emits. The user only sees the request on the next reload. **Fix:**
  - Pass `runner` into `Watcher`.
  - `emit(job_id, "scan", changed=["scan_log","run_requests"], files=n)` when `log` is non-empty.
- **The cost grows with folder size every 60 s.** `path.read_bytes()` plus sha256 runs on **every** file every tick, including files already seen (`watch.py:37-41`). With a 500 MB drop folder, that is a full read every minute [E: ~0.3–1 s of disk and CPU per tick on SSD]. **Fix:** keep a `(name, size, mtime_ns) → sha` map in `meta.watch` and hash only when the stat key changes. Files that haven't changed then cost one `stat` each.
- Optionally, replace polling with `watchdog` OS events plus a 2 s debounce, keeping the 60 s poll as a fallback. Only do this if users ask for faster pickup. It adds a dependency.
- Per-job error isolation and backoff are covered in 05§4.8.

## 3. "Distributed caching": not needed; local caching covers it
There is no second process to share a cache with, so Redis would add a network hop to a sub-ms lookup. The caches that apply are:

| Layer | Cache | Owner |
|---|---|---|
| Engine | gates/drift LRU, parse-connection reuse, profile cache, stat→sha | 04#2/#3/#9 |
| API | single-flight for identical in-flight heavy reads; `/nodes` `functools.cache` | 05§2.1 |
| HTTP | ETag/`vtoken` validators with 304; immutable `/spec?version`, `/profile`, and hashed assets | 05§2.2 |
| Browser | in-flight GET dedupe; keeping the object reference on an unchanged ETag | 05 P6 |
| **LLM** | **provider-side prompt cache** (system prompt plus tool schemas), the only cache here that sits on a remote service | §4.2 (new) |
| LLM responses | **Not recommended.** Agent turns depend on state and are rarely identical. litellm's response cache would serve stale tool decisions. | – |

Invalidation stays local: `vtoken` = state.version, meta mtime and runner seq (05§2.1).

## 4. Remote service: the LLM provider

### 4.1 Round trips and latency budget per turn (from code: `agent.py:202-262`)
- **One `completion` call per step**, with up to `max_steps=24` steps (`agent.py:111`). Each `spawn_subagent` runs its own loop of up to 24 steps, **synchronously inside the parent's tool call** (`agent.py:164`). At most 4 sub-agents run per turn.
  - Worst case: 24 + 4×24 = **120 sequential round trips**.
  - Typical turn [E]: 3–6 orchestrator steps (look, edit_spec, validate_spec, answer). A turn with 2 sub-agents adds 2×4–8 steps.
- **Tool calls within one step run sequentially** (`agent.py:234-256`), including several `spawn_subagent` calls that the model emits in parallel.
- **Requests are not streamed** (`completion(...)` with no `stream`), and the UI only gets `agent_turn` at the end (`api.py:522`).

**Per-step latency model** [E, typical Sonnet-class or GPT-4.1-class via HTTPS]:
- Request overhead is 20–80 ms (TLS is already reused, §4.5).
- TTFT runs 0.5–1.5 s for 5–15k input tokens, plus ~30–80 output tok/s.
- Local tool execution: 2–540 ms (validate 0.5 s, and 5.4 s on 80 steps before 04#1).

| Scenario | Round trips | Estimated wall time today |
|---|---|---|
| Simple answer | 1–2 | 1.5–4 s |
| Edit + validate + explain | 4–6 | 6–15 s |
| 2 sub-agents (explorer + builder) | 6 + 2×6 = 18 | 25–50 s (sub-agents serial) |

### 4.2 Prompt size and prompt caching [M tokens, cl100k as a proxy]

| Piece | Tokens |
|---|---|
| Orchestrator system prompt (`agent.py:72`) | 215 |
| Orchestrator tool schemas (30 tools) | **4 230**. A len/4 approximation gives 3 825 |
| Sub-agent schemas: explorer / builder / quality / ml_prep / loader | 1 170 / 1 275 / 1 200 / 809 / 673 |
| History (`history[-30:]`, `api.py:497`) | 0–6 k [E] |
| Typical tool result: `get_spec` / `node_catalog` | 377 / 611. The cap is 24 000 chars, about 6 k tokens (`agent.py:252`) |

- **The constant prefix is ~4.45 k tokens per orchestrator call.** The full `convo` is resent on every step, so a 6-step turn sends ≈6×(4.45k + ~2k history) + the growing tool results (≈0.5k×15) ≈ **46 k input tokens**. 58% of that is the repeated system prompt and schemas [E].
- **There is no caching today:** `agent.py:206,216` sends a plain string system prompt and no `cache_control`.
- **Proposal**, at `agent.py:206-216`, gated on provider:
  - **Anthropic (via litellm):** put `cache_control: {"type":"ephemeral"}` on the system content block, and on the **last tool schema**, which caches system plus all tools as a prefix. Also put a second breakpoint on the **last message** of `convo` at each step, so each step reuses the previous step's whole prefix. The minimum cacheable prefix is 1 024 tokens for Sonnet and Opus (2 048 for Haiku). The orchestrator clears it. Sub-agents clear it only from step 2, once history is added. Cache reads cost 0.1× and writes 1.25×, and the cache lives for 5 minutes.
  - **OpenAI / Azure:** automatic prefix caching at ≥1 024 tokens. No code change is needed. Just keep the prefix stable (see the caveats).
  - **Gemini:** implicit caching on 2.5-family models. Explicit caching is not worth it here.
  ```python
  def _cached(system, schemas, convo, model):
      if not model.startswith(("anthropic/", "claude", "bedrock/anthropic", "vertex_ai/claude")):
          return convo, schemas
      sys_msg = {
          "role": "system",
          "content": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}],
      }
      schemas = [*schemas[:-1], {**schemas[-1], "cache_control": {"type": "ephemeral"}}]
      last = dict(convo[-1])
      ...  # wrap content as a block with cache_control (rolling breakpoint, max 4 total)
      return [sys_msg, *convo[1:-1], last], schemas
  ```
- **Caveats that make caching work:**
  - **Tool order must be stable.** Today it comes from `agent_tools()` order plus dict insertion order, so it is stable. Add a test.
  - Don't put volatile data, such as timestamps or the version, into the system prompt. The UI context line is appended to the *user* message (`agent.py:185`), which is correct.
  - The `history[-30:]` window slides by 2 messages per turn, so the **cross-turn** cache only hits the system+tools prefix. Cross-turn history caching would need fixed-size chunking: trim to the last multiple of 10.
- **Estimated savings for a 6-step orchestrator turn** [E, Anthropic pricing ratios]:
  - Breakpoint on system+tools only: 6×4.45k = 26.7k tokens billed at 0.1× after the first write. Input cost drops by ~**50%**.
  - Plus a rolling breakpoint on the last message: ~85–90% of the input is cache reads, so input cost drops by ~**75–80%**.
  - Latency: providers report up to ~80% lower TTFT on long cached prefixes. At 6–15k tokens, expect **~0.2–0.5 s less TTFT per step**, which is **1–3 s per 6-step turn** [E].

### 4.3 Fewer round trips and parallel work
1. **Run parallel `spawn_subagent` calls concurrently.** When one assistant message has ≥2 `spawn_subagent` calls, run them in a `ThreadPoolExecutor(max_workers=self.max_parallel)`, then append the tool messages **in the original order**.
   - Wall time goes from the sum to the max: 2 sub-agents of ~12 s each take **24 s → ~12 s** [E].
   - **Preconditions:**
     - a `threading.Lock` around `Staged` mutations and `self._spawned`/`_sub_traces`;
     - each sub-agent gets its own `JobTools` (`ws.tools(job_id)`), because DuckDB connections are per call in moyung (01 §1.4), so reads are safe;
     - edits stay proposals (`Staged`) and are serialized by the lock;
     - this counts against the LLM bulkhead (05 P2): a turn with 4 parallel sub-agents uses 4 provider connections, but only 1 AnyIO token.
   - Read-only tool calls (`sample_data`, `profile_region`, `get_spec`) emitted together can also run concurrently. That saves 0.1–0.5 s per multi-call step [E].
2. **Ask the model for parallel tool calls.** Add one line to `ORCHESTRATOR_PROMPT`: "call independent read tools in the same step". Anthropic and OpenAI both support multiple `tool_calls` per message. Each merged step saves one full round trip (1–3 s).
3. **Smaller schemas.** 30 tools cost 4.2k tokens. Moving rarely used tools (e.g. `apply_ml_preprocessing`, `plan_load`) to sub-agents only would cut the orchestrator prefix by ~15–25% [E]. With caching on, this matters less, so treat it as optional.
4. **Bound the tool results sent back:** the cap is 24 000 chars (≈6k tokens) per result (`agent.py:252`). Cap samples at ~8 000 chars and let the model page through them. This bounds the growth term in §4.2.
5. Timeouts, retries, deadline and breaker are covered in 05§4.1–4.3. **Don't add retries on top of litellm's** `num_retries`.

### 4.4 Streaming for perceived latency
- **Step-level progress (S, highest value):** emit `agent_step {agent, tool, step}` over the existing SSE before each `_invoke`, and `agent_text` for the assistant `content` that comes with tool calls. The user sees activity within ~1–2 s instead of waiting 6–50 s for `agent_turn`. Cost: one `emit` per step (µs). It needs an `on_step` callback passed to `Agent` from `api.py:497`.
- **Token streaming of the final answer (M):** `completion(..., stream=True)`, accumulating tool-call deltas with `litellm.stream_chunk_builder(chunks, messages=convo)`. Emit `agent_delta` events, coalesced every ~100 ms or 50 chars so the SSE stays below ~10 events/s.
  - Time to first visible token drops from the full generation time (2–8 s for a 200–400-token answer) to TTFT (~0.5–1.5 s) [E].
  - Coalesced deltas cost ~10 events/s × <200 B, which is negligible on loopback.
  - The deltas need no persistence. Keep them out of the 500-event log by sending them on an ephemeral channel, or the log fills up. Alternatively, store only the final text.
- `POST /chat` keeps returning the final `Turn`. Streaming is purely additive.

### 4.5 Connection reuse to the provider
litellm 1.111 caches its httpx/aiohttp clients in `litellm.in_memory_llm_clients_cache` (`litellm/llms/custom_httpx/http_handler.py:2044-2122`). The **TLS connection is already reused** across steps and turns in the same process, as long as the same provider and parameters are used. Implications:
- Don't pass a per-call `client=` or change `api_base`/timeout per call, because that creates new cache keys and new handshakes (~100–300 ms TLS+TCP to a remote region [E]). Set `timeout` once (05§4.1), as a constant.
- First-turn warm-up: optionally call `litellm.completion` with a 1-token prompt in the background at startup when a key is configured. That saves the cold DNS/TLS cost (~0.2–0.5 s) on the first real turn [E], but costs one tiny request, so put it behind a setting.
- Proxies: honour `HTTPS_PROXY`. httpx already does.

## 5. Expected latency improvements

| Item | Metric | Before | After | Basis |
|---|---|---|---|---|
| Notification-driven SSE (05 P1) | new-tab event latency, 40 streams | 12 559 ms | 38 ms | **[M] in 05** |
| Bulkheads (05 P2) | `/health` with stuck LLM turns | 18 039 ms | 25 ms | **[M] in 05** |
| orjson response class | serialize `/nodes` / `/jobs/{id}` / 600 KB chat | 97 / 48 / 2 576 µs | 10 / 5 / 214 µs | **[M]** |
| `timeout_keep_alive=60` | request after an idle gap of 5–60 s | 0.90 ms | 0.40 ms | **[M]** loopback |
| Shared SSE across tabs | fetch queueing with ≥6 tabs | unbounded (browser stalls) | none | [E] browser 6-connection limit |
| `changed`-scoped refresh + 304 (05 P5–P7 + §2.1 coalescing) | client work per agent turn | job+gates reload, 100–400 ms | 1–3 × ~1 ms 304 | [E] |
| Watcher stat-key skip | per 60 s tick, 500 MB folder | ~0.3–1 s of read+hash | <5 ms of stats | [E] |
| Watcher `scan` event | time until the UI shows the new file or run request | until the next manual reload | <100 ms | [E] |
| Prompt caching (Anthropic) | input cost of a 6-step turn | 46k tokens at 1.0× | ~50% (system+tools) to ~75–80% (rolling) lower | [E] tiktoken-counted prefix 4 445 tok **[M]** |
| Prompt caching | TTFT per step | 0.5–1.5 s | −0.2–0.5 s | [E] |
| Parallel sub-agents | turn with 2 sub-agents | ~25–50 s | ~13–28 s | [E] |
| Parallel tool calls (prompt hint) | 6-step turn | 6 round trips | 4–5 | [E] |
| Step events + token streaming | time to first visible feedback | 6–50 s (end of turn) | 1–2 s (first step) / TTFT for text | [E] |
| litellm client reuse | TLS handshake per step | already 0 | 0 (keep config constant) | code reading |

### Priority (new items only; 05's P1–P13 stay first)

| P | Change | Where | Effort |
|---|---|---|---|
| D1 | `agent_step`/`agent_text` events via `on_step` callback | `agent.py:216-256`, `api.py:497-522`, `App.tsx` chat | S |
| D2 | Anthropic `cache_control` on system + last tool + rolling last message; tool-order test | `agent.py:206-216` | S |
| D3 | Concurrent `spawn_subagent` (and read-only tools) with `Staged` lock | `agent.py:152-171,234-256` | M |
| D4 | Watcher: stat-key skip + `scan` event (pass `runner`) | `watch.py:34-41,103-125`, `api.py` lifespan | S |
| D5 | Event bus: `resync` on gap, server-side coalesced `refresh`, prune on job delete, `run_finished.text` 500 chars | `runner.py`, `api.py:695-707` | S |
| D6 | Shared SSE (SharedWorker/BroadcastChannel) or close the stream on hidden tabs | `web/src` | S–M |
| D7 | Token streaming with coalesced `agent_delta` (ephemeral) | `agent.py`, `api.py` events | M |
| D8 | orjson (`ORJSONResponse`, meta I/O) + `timeout_keep_alive=60` | `pyproject.toml`, `api.py:206,728`, `workspace.py` | XS |

## 6. If it became a multi-user server (short)
- **State:** the files under `MOYUNG_FLOW_HOME` and the in-memory `Runner._events/_busy` and `cancels` don't work beyond one process. The changes:
  - Postgres, or object storage plus a DB, for job state and meta, with row-level locks replacing `update_meta`'s process lock.
  - The event log moves to Redis Streams or Postgres `LISTEN/NOTIFY`, keeping the same seq/cursor model so `Last-Event-ID` works on any node.
- **Runs:** use a job queue (Celery/RQ/arq, or Postgres `SKIP LOCKED`) with dedicated workers that have DuckDB memory limits. Replace the per-job `_busy` set with a DB lock or lease, and make cancellation a queue message.
- **SSE:** stickiness is not required if events come from the shared log. Put SSE behind HTTP/2 at the proxy, which removes the 6-connection limit. Set proxy buffering off (`X-Accel-Buffering: no`) and an idle timeout above the 15 s ping.
- **LLM:** per-user API-key or quota isolation and a global concurrency limiter (a token bucket in Redis), plus rate-limit-aware retries. Prompt caching becomes more valuable, because the system+tools prefix is shared across users when the tool set is the same.
- **Caches:** the 04/05 LRUs move to a shared cache only when hit rates require it. ETag/`vtoken` validators already work across nodes because they derive from the stored state.
- **Files:** uploads go to shared storage, and the watch folder becomes per-tenant ingestion (an upload API or bucket notifications) rather than a local folder poll.
