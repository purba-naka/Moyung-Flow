# moyung-flow — Performance Profile (01)

Date: 2026-12-03 · Host: Windows dev box, Python 3.12, duckdb 2.0.1, Edge (Playwright `channel: msedge`, bundled Chromium not installed).
Tooling: no APM, no py-spy. Used: `time.perf_counter` HTTP timings over loopback (urllib), `cProfile` with endpoint functions called **directly** (TestClient adds threading noise), `psutil` RSS sampler (10 ms), `vite build`, Playwright + PerformanceObserver (FCP/LCP/longtask).
Data: temp `MOYUNG_FLOW_HOME=C:\tmp\mfperf\home`, API on :8123, `vite preview` on :4179 with `MOYUNG_FLOW_API=http://127.0.0.1:8123`. Both servers were stopped afterward. `~/.moyung-flow` was not touched, and no source files were modified.

Datasets: `seed_demo.py` (3 projects) + `big-10000/50000/200000` (CSV 0.34/1.7/6.8 MB, 5 filter steps, 4 outputs, 1 check) + 27 × 400-row projects (total 33) + `wide-80` (2 000 rows, 80 filter steps).

Legend: **[M]** = measured, **[E]** = estimated/inferred.

---

## 1. Profile

### 1.1 `GET /api/jobs` with 33 projects: 3.09 s [M] (cProfile, 1 call)
| cum s | calls | function |
|---|---|---|
| 3.088 | 1 | moyung_flow/api.py:278 list_jobs |
| 2.909 | 33 | moyung_flow/host.py:38 gates |
| 2.680 | 31 | moyung/rebind.py:336 rebind |
| 2.025 | 31 | moyung/nodes/source.py:410 read_table_file (CSV → DuckDB) |
| 1.353 | 31 | source.py:496 _create_table |
| 0.671 | 31 | source.py:475 _refuse_dropped_lines (re-reads whole file in Python) |
| 0.302 | 227 | moyung/state.py:397 state → pydantic model_copy (deepcopy) |
| 0.113 | 66 | state.py:375 Job.open (JSON parse) |
| 0.053 | 32 | state.py:475 read_file (sha256 of upload) |

94% of the time goes to `host.gates`. It calls `rebind()`, which **loads every project's source file into a fresh DuckDB** just to count blocking gates.

### 1.2 `GET /gates` for big-200000: 192 ms/call [M]
rebind 172 ms → read_table_file 148 ms (_create_table 114, _refuse_dropped_lines 34), state deepcopy 10 ms, file sha256 ~9 ms.

### 1.3 `POST /spec/validate` for big-200000: 541 ms/call [M]
engine.validate 529 ms: `_run_steps` 318 ms, of which `check_expression` 208 ms → `sqlexpr._parse` 175 ms for 10 calls (each opens `duckdb.connect()`); `_load_sources` 187 ms (full CSV load); `infer_schema/bind` 109 ms.

### 1.4 `run_pipeline` for wide-80 (80 steps, 2 000 rows): 8.53 s [M]
| tottime s | calls | function |
|---|---|---|
| 3.107 | 161 | moyung/nodes/base.py:296 connect (new DuckDB per call) |
| 3.064 | 160 | moyung/nodes/sqlexpr.py:197 _parse (`duckdb.connect()` per parse) |
| 0.605 | 80 | sqlexpr.py:216 _check_expression |
| 0.599 | 160 | nodes/general.py:166 infer_schema (each step bound twice: build + run) |
| 0.350 | 2 | source.py:496 _create_table (source loaded twice: rebind + load) |

Micro-benchmark [M]: `duckdb.connect()` = **25.9 ms**, and `json_serialize_sql` on a reused connection = **0.75 ms**. About 72% of the run (6.2 s) is connection setup.

### 1.5 `run_pipeline` for big-200000: 1.16 s [M]
_run_steps 0.51 s, read_table_file ×2 0.29 s (rebind + _load_sources), check_expression 0.22 s, verify 0.10 s, sha256_file ×4 0.054 s, write outputs 0.017 s.

### 1.6 Memory [M]
`run_pipeline` on 200k rows (6.8 MB CSV), in-process: RSS baseline 73.6 MB → peak **153.7 MB** (+80 MB). DuckDB `MEMORY_LIMIT="4GB"` per connection (base.py). Output dir 0.8 MB, state JSON ~8 KB per job.

---

## 2. Bottlenecks ranked by impact

1. **Project list is O(projects × source-file size)**: `src/moyung_flow/api.py:285-286` calls `host.gates()` for each job, and `src/moyung_flow/host.py:71-77` (`_open_all` + `rebind` + `_drifted`) re-reads and re-parses every CSV into DuckDB. Measured 100 ms with 3 projects, then **2.9 s with 33**. Projects page LCP is 3.1 s. Fix direction: cache the gate/drift result keyed on (state mtime, file sha) or skip rebind in the list (store the blocking count at write time).
2. **New DuckDB connection per expression parse/bind** (moyung package): `moyung/nodes/sqlexpr.py:197 _parse` and `nodes/base.py:296 connect` cost ~26 ms each. They are called 2× per step for parse and 2× per step for bind, so every step costs ~100 ms before data. Run, validate, and spec PUT scale linearly with step count: 80 steps → validate/PUT **5.4 s**, run **8.2 s** on 2k rows [M]. Fix in upstream moyung: reuse one parser connection (thread-local) and avoid the duplicate infer_schema in `general.py:176 run`.
3. **`/gates` on every job-shell load, fetched twice**: `web/src/App.tsx:168-171` loads job+gates, and the Flow page triggers a second job+gates fetch (Playwright shows `/jobs/X` and `/gates` twice on every Flow open). Gates costs 100–420 ms depending on file size and steps (wide-80 gates: 340–420 ms). [M]
4. **Source loaded twice per run/validate**: rebind (`rebind.py:264`) and `engine._load_table` both call `read_table_file`. `_refuse_dropped_lines` (`source.py:475`) reads the whole file into Python a third time when SkipRows>0. About 0.15–0.3 s of each run at 200k rows [M].
5. **`/profile` re-loads the whole file per request**: 290 ms at 200k rows, 140 ms at 10k [M] (`host.py:123`). Not cached.
6. **State reads deep-copy**: `moyung/state.py:397 state` uses `model_copy(deep=True)` on every `.state` access. 227 copies cost 0.3 s in the list call, ~2 ms per GET [M]. Repeated `Job.open` happens in `api.py` (`flow`, `last_run` open the job and then `tools()` opens it again, `api.py:441-443`).
7. **SSE holds a threadpool worker per open tab** [E]: `api.py:699-701` uses `asyncio.to_thread(runner.events_after, timeout=15)`, so each EventSource blocks one AnyIO worker (default 40). Low risk for a single-user desktop app, but many tabs could starve sync endpoints.
8. **Frontend main chunk 428 kB (136 kB gz)** [M]. Fonts ship all subsets (≈300 kB woff2 total, only latin needed) [M]. Flow chunk 381 kB (128 kB gz, @xyflow + dagre) is lazy-loaded correctly.

---

## 3. Baseline metrics: critical journeys (Edge headless, vite preview → API) [M]

| Journey | ready (selector visible) | FCP | LCP | long tasks | API calls |
|---|---|---|---|---|---|
| Open projects list (33 projects) | 3 509 ms | 608 ms | **3 092 ms** | none | `/jobs` 2 960 ms |
| Open Flow, demo-penjualan (7 nodes) | 966 ms | 124 ms | 388 ms | none | 9 calls, gates 103+115 ms (duplicated) |
| Open Flow, big-200000 (11 nodes) | 987 ms | 108 ms | 392 ms | none | gates 191+209 ms |
| Open Flow, wide-80 (82 nodes) | 1 455–1 491 ms | 112 ms | 1 052–1 184 ms | 89, 52–94, 53 ms | gates 341–423 ms ×2 |
| Discovery, demo-rkap-berantakan | 139 ms | 116 ms | 560 ms | none | `tools/workbook_map` 76 ms **×2** (duplicate) |
| Run pipeline (POST + poll until done) | 10k: 812 ms · 50k: 947 ms · 200k: 1 193 ms (avg of 3) · wide-80 (2k rows): 8 182 ms | | | | |
| Upload CSV | 0.34 MB 20 ms · 1.7 MB 27 ms · 6.8 MB 68 ms | | | | |
| Spec PUT (5 steps) | 10k 455 ms · 50k 505 ms · 200k 539 ms · 80 steps 5 439 ms | | | | |
| Seed script (3 projects, 3 runs) | 3.06 s wall | | | | |

Idle Flow page over 30 s: **0 extra HTTP requests** [M]. There is no polling. Updates arrive over one SSE stream, and it reloads job+gates (debounced 250 ms) only on `run_finished`, `approved`, or `agent_turn` (`App.tsx:173-178`). Each event-driven reload costs a gates call (100–400 ms) [E].

React Flow render: 82 nodes give two long tasks (~90 ms and ~53 ms) and an LCP of about 1.1 s. About 0.7 s of that is waiting on the API (gates ×2) [M/E split]. Rendering alone is not a bottleneck at this size.

---

## 4. Storage profiling (file I/O + DuckDB)

- Layout per `src/moyung_flow/workspace.py:1-8`: `state/job-<id>.json` (moyung FileStore, 1–8 KB), `jobs/<id>/flow.json` (meta), `files/`, `out/`.
- JSON state I/O is cheap. `Job.open` takes ~1.7 ms, and `read_meta` is sub-ms [M]. Most "light" GETs (`/`, `/flow`, `/spec`, `/knowledge`, `/chat`, `/scan-log`, `/runs/last`) have a p50 of 2–5 ms. The 200k-row job raises `/` and `/runs/last` to ~15 ms because of the larger last-run report and the deepcopy.
- `ws.list()` (`workspace.py:87-93`) reads every `flow.json`, and `list_jobs` reads it again (`api.py:287`). The cost is negligible next to rebind [M].
- **DuckDB is ephemeral and in-memory per operation.** No database persists across requests, so every gates/profile/validate/run re-ingests the CSV. At 200k rows: read_table_file ≈ 148 ms, `_create_table` ≈ 114 ms, sniff/dropped-lines ≈ 34 ms, sha256 of the 6.8 MB file ≈ 9–13 ms per call [M]. The ingest cost scales roughly linearly: gates 103 ms at 10k vs 193 ms at 200k.
- Connection cost dominates small data: ~26 ms per `duckdb.connect()` on Windows [M], which is larger than the query work at <50k rows.
- `update_meta` uses a process-wide lock and an atomic tmp+replace. That is fine for a single user.

---

## 5. API response times (loopback HTTP, uvicorn single process) [M]

N=30 for the seeded projects and N=15 for the big ones (profile N=3–7). Most endpoints show a p95 tail of ~15–25 ms on the first or cold request of each series. That tail is loopback/connection noise.

| Endpoint | project | p50 ms | p95 ms |
|---|---|---|---|
| GET /api/jobs | 3 projects | 100.7 | 117.8 |
| GET /api/jobs | 33 projects | **2 904** | 2 979 |
| GET /api/nodes | – | 6.5 | 31 |
| GET /jobs/{id} | demo-penjualan | 5.6 | 28.5 |
| GET /jobs/{id} | big-200000 | 15.8 | 29.0 |
| GET /gates | demo-penjualan | 103.5 | 115.6 |
| GET /gates | demo-rkap (no spec) | 1.6 | 15.2 |
| GET /gates | big-10000 | 103.1 | 126.9 |
| GET /gates | big-200000 | 193.4 | 199.2 |
| GET /gates | wide-80 (browser) | 341–423 | – |
| GET /flow | demo-penjualan / big-200000 | 2.9 / 3.8 | 19.9 / 24.8 |
| GET /runs/last | demo-penjualan / big-200000 | 4.4 / 15.2 | 25.3 / 25.9 |
| GET /spec | any | 2.3–3.3 | 13–27 |
| GET /knowledge, /chat, /scan-log | any | 2–4 (chat 14 on big-10000) | 14–26 |
| GET /profile?file= | demo-rkap / demo-penjualan | 69 / 147 | 80 / 157 |
| GET /profile?file= | big-10000 / big-200000 | 138 / 290 | – |
| POST /spec/validate | demo-penjualan (2 steps) | 230.6 | 245.3 |
| POST /spec/validate | big-10000 / big-200000 (5 steps) | 467 / 563 | 489 / 583 |
| POST /spec/validate | wide-80 (80 steps) | 5 444 (single) | – |
| PUT /spec | 5 steps (10k→200k) | 455–539 (single) | – |
| POST /files | 0.3→6.8 MB | 20→68 (single) | – |
| POST /runs → done | 10k / 50k / 200k / wide-80 | 812 / 947 / 1 193 / 8 182 | – |
| POST /tools/workbook_map | demo-rkap | 76 (browser) | – |

Not measured: `/chat` POST (LLM via litellm; latency depends on the external model, so no key was used), the watch folder scan, and `load/plan`.

---

## Frontend build (vite 8 / rolldown, 480 ms build) [M]
| chunk | raw | gzip |
|---|---|---|
| index (React, radix, cmdk, lucide, app shell) | 427.8 kB | 136.0 kB |
| Flow (lazy; @xyflow/react, dagre) | 380.5 kB | 127.6 kB |
| index.css | 113.9 kB | 21.4 kB |
| Runs / Discovery / Knowledge / Load / Approvals / Automation / Settings | 27 / 24 / 20 / 18 / 15 / 13 / 5 kB | 8 / 8 / 6.5 / 6 / 4.7 / 4.9 / 1.9 kB |
| fonts (Inter + JetBrains Mono, all subsets incl. cyrillic/greek/vietnamese) | ≈303 kB woff2 | – |

Routes are lazy (`web/src/App.tsx:7-14`). Warning: the `react-compiler-runtime` "use no memo" directive may not be preserved when bundled. For a local desktop app, network transfer size matters less than API latency.
