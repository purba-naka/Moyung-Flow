# moyung-flow: Load Testing (10)

Date: 2026-12-03 · Host: Windows dev box, 20 logical cores, Python 3.12, uvicorn with one process, Edge headless (Playwright `channel: msedge`).
Server: the real `create_app` with the scripted fake LLM from `tests/e2e_server.py` and the folder watcher on (`watch_interval=5 s`), through `loadtest/server.py`. Each test run gets a fresh temp home and is torn down at the end. `~/.moyung-flow` was not touched, no source files were modified, and all servers were stopped.
Data per run: `scripts/seed_demo.py` (3 projects, 3 runs) plus 30 `lt-*` projects (400-row CSV, 2-step spec, gates approved), 33 projects in total. One project (`demo-penjualan`) watches a temp drop folder.
**Status:** none of the planned optimizations are implemented. Everything labelled **PROTO** runs against the 05 prototype (`--proto`: notification-driven SSE with no thread per stream, `CapacityLimiter(4)` for chat, GZip). It is applied as a runtime patch, copied from `C:\tmp\mfbe\srv2.py`.

Legend: **[M]** = measured, **[E]** = estimated/inferred. All latencies are in ms, measured client-side over loopback.

---

## 1. Tooling and scripts (`.performance-optimization/loadtest/`)

| file | purpose |
|---|---|
| `lt.py` | Driver built on asyncio, httpx and psutil. It starts the server, seeds it, runs the scenario, samples the server process (CPU %, RSS, threads, Windows handles) every 1 s (every 5 s in soak), writes `results/<scenario>[-proto].json`, prints markdown tables, and kills the server. Scenarios: `normal`, `peak`, `stress`, `soak`, `sseidle`, `chatstuck`. |
| `server.py` | Starts the real app with the fake LLM and the watcher. `--proto` applies the 05 prototype patches. Setting `LT_LLM_SLEEP=s` makes each fake LLM step block (a hung provider). |
| `seed.py` | Runs `seed_demo.py --api …`, then adds N × `lt-*` projects. |
| `browser.mjs` | Edge headless: N cold loads of `/#/demo-penjualan/flow`, waiting for the first `.react-flow__node`. Reports ready time, FCP, LCP and per-API timings. |
| `sse_burst.py` | Opens N EventSources at the same moment (reconnect storm), then probes how long a new tab waits for `run_started`. |
| `run_all.sh` | The exact commands used. |
| `results/*.json`, `results/sse_burst.txt` | Raw results. |

k6 was not installed. Artillery via npx was possible, but it cannot measure SSE event latency or sample server threads and handles, so I used a Python asyncio driver (`uv run --with psutil`, httpx is already a project dependency).

**Error definition:** a transport error or timeout, any 5xx, or an unexpected 4xx. A 409 on `POST runs` or `POST chat` ("already running/answering") is counted separately as *conflict*. That is the app's own back-pressure.

**Probes running in every scenario:**
- **health:** `GET /api/health` once per second.
- **SSE new tab:** open a new EventSource, `POST runs`, and time how long `run_started` takes to arrive on that tab. The probe uses a dedicated job, and run_started events are counted so that replayed ones are ignored.
- **Edge Flow-page load.**

**Load profiles:**
| level | definition |
|---|---|
| normal | 1 user, 3 tabs: 3 SSE streams plus 3 browsing loops. Each loop opens a Flow page (job+gates ×2, flow, runs/last, chat, nodes; the same 8 calls Playwright sees) with 3–8 s think time. Every 5th view also opens the project list. Runs for 60 s. |
| peak | 5 tabs with 1–4 s think time, `POST runs` every 10 s, `POST chat` every 15 s. Runs for 90 s. |
| stress | 7 stages × 30 s with virtual users / SSE streams at 1/0 → 5/10 → 10/20 → 20/30 → 30/40 → 40/50 → 50/60. Each VU is a closed loop with 0.2–0.8 s think time over a weighted mix: job 20, gates 15, runs/last 15, spec 7, flow 8, jobs-list 5, nodes 5, profile 5, validate 5, POST runs 5, POST chat 5, health 5. Requests target a random project, with `demo-penjualan` weighted ×3. |
| soak | Normal load for 10 min, plus `POST runs` every 30 s and a new CSV dropped into the watched folder every 60 s. |
| sseidle / burst | Idle SSE streams 0→60, opened gradually (`sseidle`) or all at once (`sse_burst`). |
| chatstuck | 4, 20 and 45 concurrent chats on separate projects. The fake LLM sleeps 10 s per step (2 steps per turn), while UI reads continue. |

---

## 2. Results: normal and peak [M]

| level | req/s | errors | CPU avg/max (% of 1 core) | RSS avg/max MB | threads avg/max | handles max |
|---|---|---|---|---|---|---|
| idle (33 projects, watcher on) | – | – | 1 / 3 | 107 | 7 | 202 |
| **normal** (3 tabs) | 4.9 | 0 % | 21 / 124 | 116 / 126 | 29 / 117 | 389 |
| **peak** (5 tabs + run/10 s + chat/15 s) | 14.9 | 0.07 % (1 × POST runs) | 67 / 200 | 128 / 147 | 67 / 318 | 629 |

| endpoint | normal p50 / p95 / p99 | peak p50 / p95 / p99 | 01 baseline p50 / p95 |
|---|---|---|---|
| GET /api/jobs (33 projects) | 696 / 1 844 / 1 951 | 353 / 2 344 / 3 024 | 2 904 / 2 979 (33 projects incl. 200k-row files) |
| GET /jobs/{id} | 27 / 47 / 58 | 26 / 55 / 75 | 5.6 / 28.5 |
| GET /gates | 165 / 248 / 271 | 174 / 231 / 258 | 103.5 / 115.6 |
| GET /flow | 36 / 56 / 62 | 34 / 65 / 158 | 2.9 / 19.9 |
| GET /runs/last | 39 / 58 / 66 | 38 / 70 / 170 | 4.4 / 25.3 |
| GET /chat | 38 / 57 / 65 | 37 / 71 / 156 | 2–4 / 14–26 |
| GET /nodes | 29 / 51 / 52 | 25 / 54 / 149 | 6.5 / 31 |
| POST /chat (fake LLM, 2 steps) | – | 29 / 42 / 43 | not measured in 01 |
| POST /runs (202) | – | 14 / 37 / 39 | – |
| health probe | 3 / 12 / 24 | 3 / 14 / 32 | – |
| SSE new tab → run_started | 62 | 6 | – |
| **Edge Flow page** ready / FCP / LCP (3 cold loads) | 937–954 / 124–680 / 400–680 | 931–976 / 120–640 / 404–640 | 966 / 124 / 388 |

Reading:
- **Normal and peak are healthy.** There are no errors that matter, and Flow-page load matches 01 within noise (≈950 ms ready).
- **The only call over 1 s is the project list.**
- **Light GETs are 5–10× slower than in 01** (p50 25–40 ms against 3–6 ms). Two things cause this:
  - The page issues its 8 calls in parallel, and they queue behind the two `/gates` calls, which hold the GIL inside rebind and DuckDB ingest.
  - The 5 s watcher pass over 33 projects adds to it.
- **`/gates` is 165–195 ms rather than 103 ms** for the same reason: two gates calls run concurrently on every page view (the duplicate fetch, 01 #3).
- **`/api/jobs` is O(projects × file size), not just O(projects).** With 33 small (400-row) files it takes 330–700 ms p50. 01's 2.9 s came from 33 projects that included the 10k–200k-row files. Its p95 of 1.8–2.3 s comes from the call overlapping with gates and runs.

---

## 3. Results: stress, current app [M]

| stage VU/SSE | req/s | err % | CPU avg/max | RSS avg/max MB | threads avg/max | handles max | health p95 | SSE new tab ms | Edge Flow ready / LCP |
|---|---|---|---|---|---|---|---|---|---|
| 1 / 0 | 2.6 | 0 | 28 / 192 | 113 / 125 | 30 / 214 | 457 | 12 | 27 | 1 056, 937 / 748, 640 |
| 5 / 10 | 7.1 | 0 | 101 / 214 | 127 / 154 | 99 / 321 | 612 | 8 | 63 | |
| 10 / 20 | 13.4 | 0 | 183 / 377 | 148 / 191 | 164 / 719 | 1 017 | 22 | 110 | |
| 20 / 30 | 20.5 | 0.16 | 353 / 506 | 203 / 329 | 690 / 1 723 | 2 261 | 134 | 134 | 1 629, 963 / 1 220, 592 |
| 30 / 40 | **24.7** (peak) | 0.13 | 409 / 501 | 353 / 474 | 1 741 / 3 133 | 3 779 | 128 | 195 | |
| 40 / 50 | 18.8 ↓ | 0.36 | 398 / 531 | 527 / 801 | 3 061 / **6 367** | **7 131** | 457 | 174 | |
| 50 / 60 | 21.7 | 0.26 | 352 / 489 | 553 / 776 | 2 825 / 6 083 | 6 841 | 652 | 206 | 1 635, **2 583** / 1 496, **2 292** |

Per-endpoint p50 / p95 / p99 (ms) by stage:

| endpoint | 1/0 | 10/20 | 20/30 | 30/40 | 40/50 | 50/60 |
|---|---|---|---|---|---|---|
| GET /api/jobs | 492 / 549 / 554 | 461 / 680 / 1 066 | 746 / **1 323** / 1 417 | 1 269 / 2 175 / 2 534 | 3 921 / 9 682 / 12 547 | 6 065 / 15 500 / 16 451 |
| POST spec/validate | 457 / 472 / 474 | 494 / 660 / 1 580 | 859 / **3 212** / 10 278 | 3 604 / 9 668 / 11 200 | 11 755 / 15 859 / 16 046 | 9 520 / 22 034 / 22 535 |
| GET profile | 327 / 346 / 347 | 285 / 317 / 323 | 513 / 903 / 9 972 | 843 / **1 231** / 2 922 | 1 495 / 3 217 / 8 927 | 2 378 / 13 448 / 13 449 |
| GET gates | 11 / 117 / 184 | 13 / 182 / 198 | 22 / 374 / 1 737 | 38 / 722 / 828 | 105 / **2 060** / 6 316 | 192 / 2 274 / 12 138 |
| GET job | 15 / 23 / 23 | 10 / 28 / 258 | 17 / 51 / 834 | 27 / 366 / 2 069 | 78 / 719 / 3 094 | 107 / 709 / 5 498 |
| GET runs/last | 7 / 25 / 25 | 10 / 769 / 2 489 | 17 / 39 / 772 | 22 / 73 / 306 | 58 / 723 / 2 517 | 105 / 704 / 2 503 |
| GET flow | 20 / 25 / 25 | 7 / 27 / 559 | 13 / 315 / 3 547 | 20 / 306 / 3 885 | 49 / 744 / 863 | 72 / 626 / 6 562 |
| POST chat (fake LLM) | 12 | 22 / 36 / 39 | 26 / 60 / 111 | 63 / 748 / 7 861 | 263 / 891 / 1 152 (1 × 500) | 143 / **1 926** / 9 253 (1 × 500, 1 ReadError) |
| POST runs | 9 | 8 / 20 / 28 | 18 / 997 / 3 411 (4 × 409) | 87 / 334 / 631 | 107 / 422 / 723 (12 × 409) | 135 / 728 / 811 (11 × 409) |
| GET health (in mix) | 4 | 4 / 11 / 28 | 5 / 23 / 570 | 7 / 310 / 3 343 | 36 / 1 040 / 3 479 | 40 / 427 / 646 |

(The 5/10 stage is in `results/stress.json`. In it, gates p95 is 638, nodes p95 1 148 and profile p95 1 281, all caused by one long validate/profile burst.)

### Stress against PROTO (same mix and stages) [M]

| stage | req/s | err % | CPU avg/max | RSS max | threads max | handles max | /api/jobs p95 | validate p95 | GET job p95 | Edge ready |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 / 0 | 2.7 | 0 | 25 / 84 | 127 | 208 | 427 | 518 | 429 | 25 | 990, 1 013 |
| 10 / 20 | 13.2 | 0 | 176 / 389 | 171 | 505 | 791 | 726 | 486 | 31 | |
| 20 / 30 | 23.1 | 0.14 | 316 / 506 | 274 | 1 385 | 1 723 | 709 | 1 262 | 50 | 1 001, 960 |
| 30 / 40 | 26.8 | 0.25 | 402 / 537 | 525 | 4 194 | 4 719 | 2 592 | 6 995 | 159 | |
| 40 / 50 | **33.2** (peak) | 0.50 | 477 / 589 | 587 | 3 699 | 4 238 | 9 268 | 11 394 | 450 | |
| 50 / 60 | 21.6 | 0.13 | 372 / 595 | 682 | 4 787 | 5 571 | 11 289 | 13 555 | 847 | 3 204, **6 001** |

The prototype moves the throughput peak from 30 to 40 VUs (+34 %). It also stops SSE streams from using threads, so the thread peak drops from 6.4k to 4.8k and RSS max from 801 to 682 MB. It **does not** move the CPU-bound breaking point: the expensive endpoints (`/api/jobs`, validate, profile, gates) are still rebind/DuckDB bound, which is the 01/04 work. This is the expected outcome, because 05 is about isolation, not capacity.

---

## 4. Targeted repros from 05 at scale [M]

### 4.1 SSE thread starvation (05 §1.1)

**Reconnect storm.** `sse_burst.py` opens N idle streams at the same moment, as happens when the server restarts and every tab reconnects. A fresh server is used per row.

| idle SSE streams | current: new tab → run_started (3 probes) | PROTO |
|---|---|---|
| 0 | 4 / 17 / 15 | 18 / 16 / 13 |
| 10 | 5 / 3 / 18 | 20 / 19 / 20 |
| **24** | **14 757 / 11 474 / 11 418** | 18 / 18 / 16 |
| 40 | 15 009 / 11 449 / 11 496 | 17 / 24 / 20 |
| 60 | 14 952 / **26 535 / 26 479** | 28 / 21 / 16 |

- **The breaking point is exactly 24 streams.** That is the default asyncio executor size, `min(32, cpu+4)` on 20 cores, and it confirms the 05 diagnosis.
- At 60 streams a new tab waits up to 26.5 s for its first event.
- `/api/health` is not affected (3–23 ms, with a 350–400 ms first call). The starvation is specific to `asyncio.to_thread` users.
- PROTO stays flat at 13–28 ms.

**Gradual opening.** When streams open gradually (`sseidle`, +10 per stage, which is how tabs normally open), the current app only degrades to **1 314 ms** at 60 streams, with 4–91 ms below that. In the stress run, the background runs keep waking and releasing executor threads, so the probe stayed at ≤ 206 ms even at 60 streams.

So starvation is a **burst/synchronization** failure: all the 15 s `wait_for` timeouts line up. It is not a steady-state one, and it hits after a server restart or laptop resume with ≥ 24 tabs open.

### 4.2 Stuck LLM (05 §1.2), fake LLM blocked 10 s per step

| concurrent chats | current: health p95 / p99 / max | current: GET job p95 / max | PROTO: health p99 | PROTO: GET job p95 | PROTO: chat outcome |
|---|---|---|---|---|---|
| 4 | 5 / 7 / 8 | 42 / 46 | 13 | 36 | 20.0 s, OK |
| 20 | 13 / 16 / 16 | 38 / 41 | 12 | 38 | 12 / 20 ReadTimeout at 60 s (queued behind the limiter of 4) |
| **45** | 6 / **15 365 / 19 698** | **8 184 / 18 143** | 12 | 32 | 41 / 45 timeouts |

- **Current app:** it holds up until the stuck chats exceed the 40 AnyIO tokens. At 45, UI reads stall for up to 18–20 s and chats take 40 s, double their normal time, because they queue too.
- **PROTO:** UI reads stay isolated (≤ 40 ms). However, with a hard limit of 4 slots, 20 or more concurrent chats queue past the client's 60 s timeout. The bulkhead needs the 05 follow-ups: an LLM timeout, plus a fast 503 "busy" (or a queued state) when the LLM queue is full.

---

## 5. Soak: 10 min normal + run/30 s + watcher drop/60 s [M]

| minute | req/s | err | CPU avg | RSS avg MB | threads avg | gates p50/p95 | GET job p95 | /api/jobs p50/p95 | health p99 |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 5.2 | 0 | 23 | 126 | 23 | 182 / 229 | 54 | 423 / 1 649 | 19 |
| 3 | 5.1 | 0 | 22 | 126 | 12 | 177 / 232 | 50 | 329 / 391 | 9 |
| 5 | 5.1 | 0 | 20 | 118 | 14 | 180 / 236 | 52 | 375 / 441 | 10 |
| 7 | 5.4 | 0 | 24 | 118 | 28 | 188 / 232 | 53 | 339 / 374 | 17 |
| 9 | 5.4 | 1 (ReadError on gates) | 24 | 126 | 12 | 195 / 233 | 72 | 349 / 366 | 12 |
| 10 | 5.6 | 0 | 20 | 120 | 42 | 108 / 242 | 75 | 364 / 445 | 15 |

- 3 128 requests, 1 error (0.03 %), and 19 runs, all of them 202.
- **No leak:** the RSS least-squares slope is **−0.12 MB/min** (first 2 min 122.6 MB, last 2 min 123.8 MB). Threads return to 12–18 between bursts, and handles return to 260–295; the peaks of 113–213 threads and 470 handles are transient, during runs.
- Latency is flat across all 10 minutes.
- **Unverified:** I did not confirm that the watcher actually ingested the dropped CSVs (the temp home is deleted at teardown). Watcher passes caused no errors or latency drift.

---

## 6. Breaking points and scalability analysis

| criterion | first crossed at (current) | PROTO |
|---|---|---|
| p95 > 1 s, `/api/jobs` (33 projects) | normal load already (p95 1.8 s when it overlaps gates/runs; p50 0.35–0.7 s) | same |
| p95 > 1 s, `POST spec/validate` | **20 VU** (3.2 s) | 30 VU (7.0 s); 20 VU 1.26 s |
| p95 > 1 s, gates | **40 VU** (2.1 s) | not reached (≤ 1.2 s at 50) |
| p95 > 1 s, light GETs (job/flow/runs/last) | not reached at p95 (≤ 770 ms); p99 > 1 s from 20 VU | not reached at p95 (job p95 847 ms at 50) |
| health p95 > 300 ms | 30 VU (mix), 40 VU (probe) | 50 VU |
| errors > 1 % | **never** (max 0.36 %: ReadError / 500 on chat / 1 × 500) | never (max 0.50 %) |
| throughput saturation | **~25 req/s at 30 VU**, dropping to 19–22 req/s past it | ~33 req/s at 40 VU |
| thread starvation, SSE | **24 simultaneous streams → 11–26 s**; gradual: 60 streams → 1.3 s | none |
| thread starvation, chat | **> 40 concurrent stuck chats → UI 18 s** | none (chats queue/time out) |
| Edge Flow page ready > 2 s | 50 VU (2.6 s, LCP 2.3 s) | 50 VU (6.0 s; the mix had shifted toward heavy calls) |
| resources at 40–50 VU | **6.4k threads, 7.1k handles, RSS 0.8 GB**, CPU ≈ 4–5 cores | 4.8k threads, 5.6k handles, 0.68 GB |

Analysis:
1. **The bottleneck is CPU/GIL plus per-request DuckDB, not I/O.** CPU plateaus at 400–600 % of one core while throughput falls. Python holds the GIL for rebind, pydantic deepcopy and the `_refuse_dropped_lines` scan. DuckDB uses multiple cores per connection.
   - Every gates, profile, validate and run call opens fresh DuckDB connections, and each connection spins up worker threads. That is why the thread count explodes to over 6 000 and handles to over 7 000.
   - This is a real stability risk: Windows per-process handle and commit pressure, with RSS growing from 110 to 800 MB. DuckDB's `MEMORY_LIMIT=4GB` per connection (04 #11) means memory is not bounded either.
   - Fix direction: one shared DuckDB, or `threads=2` plus a connection pool, and a global semaphore on heavy work (05 HEAVY = 4).
2. **Heavy endpoints dominate tail latency for everyone.** Validate (≈ 450 ms of work) and profile (≈ 300 ms) at 5 % of the mix each are enough to push light GET p99 over 1 s at 20 VU, through GIL contention. The 01/04 fixes are the capacity levers: cache gates/drift, reuse the parser connection, and stop loading the source twice. Those numbers were estimated in 04 and not tested here.
3. **`/api/jobs` scales with project count × file size**, and it is already above 1 s p95 under normal multi-tab use with 33 small projects. With the 01 dataset (big files) it is 2.9 s with no load at all. This is the first thing a real user hits.
4. **Isolation bugs are reproducible at realistic counts:**
   - SSE starvation needs only 24 tabs reconnecting at once.
   - Chat starvation needs more than 40 concurrent stuck turns, which is unrealistic for one user but possible with a hung provider plus retries.

   PROTO removes both. Its LLM bulkhead needs a timeout and a fast "busy" response so that queued chats don't turn into client timeouts.
5. **For the intended workload (one user, a few tabs) the app has ample headroom.** Peak runs at about 15 req/s against a saturation point of about 25 req/s. Error rate is ≤ 0.1 % and the soak showed no leaks. Only the project list exceeds the 1 s SLO.

---

## 7. Comparison with 01 baselines

| metric | 01 baseline (no load) | 10, normal / peak | 10, stress worst | delta / comment |
|---|---|---|---|---|
| GET /api/jobs, 33 projects | 2 904 p50 (big files) | 696 / 353 p50 (400-row files), p95 1.8–2.3 s | 6 065 p50 / 15.5 s p95 at 50 VU | O(files × size) confirmed; under load ×5–×20 |
| GET gates, demo-penjualan | 103 p50 | 165–195 p50 | 2.3 s p95 | +60–90 % from the duplicate concurrent fetch |
| GET /jobs/{id} | 5.6 p50 / 28.5 p95 | 26–27 / 47–55 | 107 / 709 (50 VU) | ×5 p50 from parallel page fetches behind gates |
| POST spec/validate | 230–467 p50 | – | 9.5 s p50 / 22 s p95 | ×20 at 50 VU |
| GET profile | 147–290 | – | 2.4 s p50 / 13.4 s p95 | – |
| POST run → done | 812 ms (10k) | 202 in 9–28 ms; runs complete in the background | 409 conflicts up to 12 per 30 s | – |
| Flow page ready / LCP (demo-penjualan) | 966 / 388 | 931–976 / 400–680 | 2 583 / 2 292 (50 VU) | unchanged at normal/peak |
| RSS | 73.6 MB idle, 154 MB during a 200k run | 107 idle / 116–147 | 801 MB max | no leak in 10 min soak |
| SSE new-tab latency | not measured | 6–62 ms | 26.5 s (24–60 streams burst) | 05: 12.6 s at 40, reproduced and exceeded |

---

## 8. Recommendations from this test (priority)

1. **SSE without threads (05 #1).** Measured 26.5 s → 28 ms with 60 streams. This is the one real-world-reachable starvation.
2. **Bound DuckDB per process:** shared connection or pool, `SET threads`, a global HEAVY semaphore and a run semaphore. Without these, threads reach 6.4k, handles 7.1k and RSS 0.8 GB at 40 VU.
3. **Cache the `/api/jobs` and gates rebind (01 #1, 04).** These are the only endpoints over the SLO at normal load.
4. **LLM bulkhead (05 #2), with a provider timeout and 503-when-full.** The PROTO run showed that a bare limiter turns starvation into client timeouts.
5. **Frontend:** dedupe the double job+gates fetch (01 #3). It doubles the most expensive per-page call.

Re-run after each change with `loadtest/run_all.sh`. Pass criteria: stress at 30 VU with every endpoint's p95 < 1 s, `sse_burst` at 60 under 100 ms, and soak slope ≈ 0.
