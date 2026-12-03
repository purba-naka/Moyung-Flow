# moyung-flow: Observability Assessment (02)

Date: 2026-12-03 · Input: `01-profiling.md` · Scope: FastAPI host `src/moyung_flow/*`, engine `moyung` (.venv), `web/`, litellm agent, SSE.
Context: this is a single-user local desktop tool. Recommendations aim for **proportionate** instrumentation: stdlib structured logs, Server-Timing, local JSONL metrics, and optional OTel behind an env flag. No SaaS APM.

---

## 1. Current state, with evidence

| Area | What exists | Evidence | Verdict |
|---|---|---|---|
| Logging | **None** in the host package. No `import logging` or `getLogger` anywhere in `src/moyung_flow`. The only output is startup `print`s. | `api.py:722-727` | ❌ Uvicorn access log only. |
| Error swallowing | Broad `except Exception` handlers turn errors into payloads or drop them, and none of them log. | `api.py:297-298` (list_jobs per-job error into JSON), `runner.py:70-71` (run crash becomes a string, traceback lost), `watch.py:124` (silent `continue`), `agent.py:217-218` (LLM error becomes reply text) | ❌ Tracebacks are lost. |
| HTTP error mapping | `WorkspaceError` returns 404. `host_call` maps `USER_ERRORS` to 422. `ok()` returns 409/422. | `api.py:214-239`, `224-227` | ✅ Consistent, but not logged or counted. |
| Request timing | None: no middleware, no Server-Timing, no `perf_counter` in the host. | grep `perf_counter` gives only the engine | ❌ |
| Engine timing | `RunReport.seconds` and per-node `seconds` (`perf_counter`) appear in the run report text (`run: ok, 1.16s`, `id\|node\|rows\|cols\|s`). | `moyung/engine.py:83,111,220,256-262,463,506,556,668,973` | ✅ Best signal today. Persisted in job state `runs[]`, but no breakdown into connect/parse/bind/load. |
| Events / audit | In-memory per-job event log (`seq`, `kind`, `at`), trimmed to `LOG_KEEP`, streamed over SSE. **Nothing is persisted** (no events.jsonl), so the log is lost on restart. Kinds: `run_started`, `run_finished(ok,text)`, `approved`, `agent_turn`. | `runner.py:25-43`, `67-80`, `api.py:695-702` | ⚠️ Good domain events, but no durations and no persistence. Durable audit lives in moyung state (`hitl`, `history.versions`, `runs`). |
| LLM metrics | Total tokens per turn (`usage.total_tokens`, summed across sub-agents), checked against `token_budget`, and returned in the chat response. No latency, no prompt/completion split, no per-call model or cost, no tool-call counts. | `agent.py:100,195,212,220,332-334`, `api.py:508,528` | ⚠️ Partial. |
| Health | `GET /api/health` returns `{ok,user,model}` statically. It does not check that the workspace dir is writable, that duckdb imports, or that an API key is set (`/api/settings` reports that). | `api.py:241-243`, `245-249` | ⚠️ Liveness only. |
| Usage telemetry | `editor_usage` counters (saves and sections) are kept in job meta. | `api.py:330,405` | ✅ Local product metric. |
| Frontend errors | Each route and tab is wrapped in an `ErrorBoundary`, which shows `ErrorBox` with retry. There is no `componentDidCatch` and no reporting. No `window.onerror` or `unhandledrejection` hook. No web-vitals. | `web/src/ui.tsx:13-21`, `App.tsx:44,197-203` | ⚠️ Handles errors for the user, but they are invisible to the developer. |
| Profiling tooling | None in the repo. 01 used ad-hoc cProfile, psutil, and Playwright. | `01-profiling.md:4` | ❌ Not repeatable. |

**Summary:** the engine records run/node durations, and the agent records total tokens. Everything else is dark. None of the 01 bottlenecks (gates in list, DuckDB connect per parse, duplicate fetches, double source load) can be seen at runtime without attaching a profiler.

---

## 2. Instrumentation gaps tied to the 01 bottlenecks

| # | Bottleneck (01) | Missing signal | Where to instrument |
|---|---|---|---|
| B1 | `GET /api/jobs` = 2.9 s at 33 projects. 94% is `host.gates` → `rebind`. | Request duration. Per-job gates time and count. Source bytes ingested per request. | Timing middleware (`api.py` around `create_app`). Span or timer around `host.gates` (`host.py:38`) and the loop at `api.py:285-286`. |
| B2 | `duckdb.connect()` ≈ 26 ms, 161 per 80-step run. `sqlexpr._parse` opens a connection per parse. | Connection-open count and cumulative ms per request/run. Parse count. | Monkey-patch wrapper (dev flag) on `moyung.nodes.base.connect` and `sqlexpr._parse`, or add upstream counters in `moyung`. Emit `duckdb_connect_total` and `duckdb_connect_seconds`. |
| B3 | `/gates` fetched twice per Flow open, and again after each SSE event. | Client request counter per route per page view. Duplicate-call detector. | `web/src/api.ts` `call()` wrapper: record `performance.now()` deltas. Dev-only console warning when the same GET repeats within 1 s. Server-side: `Server-Timing` lets DevTools show it. |
| B4 | Source loaded 2× (rebind + `_load_table`). `_refuse_dropped_lines` reads it a 3rd time. | `read_table_file` calls and bytes per operation. | Wrapper on `moyung.nodes.source.read_table_file`, keyed by the current request/run context (contextvar). |
| B5 | `/profile` re-loads the file (290 ms). | Duration, plus a cache hit/miss counter once a cache exists. | Middleware plus a `cache_hits_total{cache="profile"}` counter. |
| B6 | `state` deep-copy (227 copies in the list call). | Count of `Job.open` and `.state` accesses per request. | Dev-flag counter wrapper on `moyung.state.Job.open` and `Job.state`. |
| B7 | SSE holds a threadpool worker per tab. | Open SSE streams, AnyIO threadpool in-use vs. limit. | Gauge incremented and decremented in `events()` (`api.py:696`). Read `anyio.to_thread.current_default_thread_limiter().borrowed_tokens`. |
| B8 | 428 kB main chunk, LCP 3.1 s on Projects. | Real FCP/LCP/long tasks per route. | `PerformanceObserver` in `web/src/main.tsx`, POSTed to a local `/api/_telemetry` endpoint (dev flag) or logged. |
| – | LLM `/chat` latency not measured (01 §5). | Per-call latency, prompt/completion tokens, tool-call count, errors by type, steps per turn. | `agent.py:216` around `self.completion(...)`. Read `usage.prompt_tokens` and `completion_tokens`, plus litellm `response_cost` when available. |
| – | Run crashes lose their traceback (`runner.py:70`). | `logger.exception`, run failure counter. | `runner.py:70`. Add a `duration` to `run_finished`. |

---

## 3. Monitoring recommendations (proportionate)

**Tier 0: do now (stdlib only, no new dependencies)**
1. **Structured logging.** Configure `logging` once in `main()` (`api.py` ~line 720). Use a JSON formatter with fields `ts, level, logger, msg, request_id, job_id, route, duration_ms`. Write to stderr and to a rotating file `MOYUNG_FLOW_HOME/logs/server.jsonl` (`RotatingFileHandler`, 5 × 5 MB). Level comes from `MOYUNG_FLOW_LOG_LEVEL`. Replace the silent excepts at `runner.py:70`, `api.py:297`, `watch.py:124`, and `agent.py:217` with `logger.exception(...)`, and keep the current user-facing behaviour.
2. **Per-request timing middleware.** One `@app.middleware("http")` that does the following:
   - generates a `request_id` (contextvar)
   - measures `perf_counter`
   - logs `http.request` with `method, route template, status, duration_ms`
   - sets a `Server-Timing: app;dur=…` header, plus sub-timings (`gates;dur=`, `rebind;dur=`, `duckdb;desc="n=12";dur=`) collected in a contextvar
   - logs a WARN when the request is slower than `MOYUNG_FLOW_SLOW_MS` (default 500)
   - skips the SSE route body timing and logs only connect/disconnect.
   Chrome/Edge DevTools then show the per-phase breakdown with zero extra UI work.
3. **Durations on domain events.** Add `seconds`, `rows`, `status`, and `node_count` to `run_finished` (data is already in the RunReport). Add `seconds`, `tokens`, `llm_calls`, and `tool_calls` to `agent_turn`. **Persist** events by appending to `jobs/<id>/events.jsonl`. This gives a durable audit and timeline for free and survives restarts.
4. **Richer health.** Add `GET /api/health?deep=1`, which returns workspace writable, free disk, duckdb version, moyung version, model configured, key present (bool), uptime, open SSE streams, and active runs. Keep the plain call cheap, because Playwright polls it.
5. **Frontend.** Add `componentDidCatch` in `ErrorBoundary` (`ui.tsx:13`), plus `window.onerror` and `unhandledrejection`. Send each to `POST /api/_client-log` so it lands in the same JSONL. In `api.ts`, time every call and keep a ring buffer exposed in a hidden "Diagnostics" panel on the Settings page.

**Tier 1: opt-in, dev/perf work (`MOYUNG_FLOW_METRICS=1`)**
- An in-process metrics registry: a tiny dict of counters and histograms, or `prometheus_client` if adding the dependency is acceptable. Expose it at `GET /api/_metrics` (Prometheus text) and snapshot it to `logs/metrics.jsonl` every 60 s.
- Engine hooks behind the flag: wrap `duckdb.connect`, `sqlexpr._parse`, `read_table_file`, `Job.open`, and `rebind` with counters and timers. This is the cheapest way to confirm the B1/B2/B4/B6 fixes and keep them fixed. Better long term: upstream optional hooks in `moyung`.
- `MOYUNG_FLOW_PROFILE=1` adds a `?_profile=1` query param that returns a pyinstrument/cProfile HTML for that request (dev only).

**Tier 2: optional OpenTelemetry (`MOYUNG_FLOW_OTEL=1`, extra `[otel]`)**
- `opentelemetry-instrumentation-fastapi` plus manual spans: `jobs.list` → `host.gates{job}` → `rebind` → `read_table_file` / `duckdb.connect`. Also `run_pipeline` → `node{id,kind}`, and `llm.completion{model}` following GenAI semantic conventions (`gen_ai.usage.input_tokens`, etc.).
- Export over OTLP to a **local** Jaeger or Grafana LGTM (`docker run grafana/otel-lgtm`) only while investigating. Leave it off by default, with no network egress.

**When heavier APM makes sense:** move to a hosted APM, SLO alerting, and on-call paging only if moyung-flow becomes a shared server with multiple users or teams, unattended scheduled/watch-folder loads that feed downstream systems, or LLM spend that needs a budget. Even then, keep OTel as the vendor-neutral layer.

**Alerting (local):** no paging. Show in-app toasts or Settings badges instead: "last run failed", "slow request > 2 s", "LLM error rate", "token budget hit". Watch-folder failures should surface in the UI (today `watch.py:124` hides them).

---

## 4. Recommended metrics

Naming follows Prometheus style. Labels are low-cardinality: `job_id` is acceptable because the project count is small, about 100.

| Metric | Type | Labels | Emit at |
|---|---|---|---|
| `mf_http_request_duration_seconds` | histogram (buckets .005…10) | `method, route, status` | middleware |
| `mf_http_requests_total` | counter | `method, route, status` | middleware |
| `mf_gates_eval_duration_seconds` | histogram | `job_id, caller` (`list`\|`gates`\|`event_reload`) | `host.gates` (`host.py:38`) |
| `mf_gates_blocking` | gauge | `job_id` | `host.gates` |
| `mf_rebind_duration_seconds` | histogram | `job_id` | `host.py:71-77` |
| `mf_source_ingest_total` / `_bytes_total` / `_duration_seconds` | counter/counter/histogram | `format, caller` | `read_table_file` wrapper |
| `mf_duckdb_connect_total` / `_duration_seconds` | counter/histogram | `caller` (`parse`\|`bind`\|`run`) | `base.connect`, `sqlexpr._parse` |
| `mf_duckdb_connects_per_request` | histogram | `route` | middleware (from contextvar) |
| `mf_state_open_total`, `mf_state_deepcopy_total` | counter | `route` | `Job.open` / `.state` |
| `mf_run_duration_seconds` | histogram | `job_id, status, trigger` (`ui`\|`agent`\|`watch`) | `runner._run` (`runner.py:66`) |
| `mf_run_node_duration_seconds` | histogram | `node_kind` (not node id) | from `RunReport.nodes[].seconds` |
| `mf_run_rows_out` | gauge | `job_id, output` | RunReport |
| `mf_runs_active` | gauge | – | `runner._busy` |
| `mf_validate_duration_seconds` | histogram | `step_bucket` (`1-5`, `6-20`, `21+`) | `/spec/validate`, PUT `/spec` |
| `mf_profile_duration_seconds`, `mf_cache_hits_total` | histogram/counter | `cache` | `host.py:123` |
| `mf_llm_request_duration_seconds` | histogram | `model, outcome` (`ok`\|`error`\|`timeout`) | `agent.py:216` |
| `mf_llm_tokens_total` | counter | `model, kind` (`prompt`\|`completion`) | `agent.py:220` |
| `mf_llm_cost_usd_total` | counter | `model` | litellm `response_cost` |
| `mf_agent_turn_steps`, `mf_agent_tool_calls_total` | histogram/counter | `tag, tool, outcome` | `agent._loop` |
| `mf_agent_turn_stopped_total` | counter | `reason` (`cancelled`\|`max_steps`\|`error`\|`budget`) | `agent.py:210-218` |
| `mf_sse_streams_open` | gauge | – | `api.py:696` |
| `mf_threadpool_borrowed` | gauge | – | anyio limiter, sampled |
| `mf_process_rss_bytes` | gauge | – | 15 s sampler (psutil, already used in 01) |
| `mf_watch_scan_errors_total` | counter | `job_id` | `watch.py:124` |
| `web_vitals_lcp_ms`, `web_vitals_fcp_ms`, `web_longtask_ms` | histogram | `route` | `PerformanceObserver` sends to `/api/_client-log` |
| `web_api_call_duration_ms`, `web_api_duplicate_calls_total` | histogram/counter | `route, page` | `web/src/api.ts` `call()` |
| `web_errors_total` | counter | `kind` (`boundary`\|`onerror`\|`rejection`) | `ui.tsx` ErrorBoundary + window hooks |

### Targets (from the 01 baselines, to track the fixes)
- `GET /api/jobs` p95 < 300 ms at 33 projects (today 2.98 s).
- `/gates` p95 < 50 ms with a cache (today 100–420 ms). Gates calls per Flow open = 1 (today 2).
- `mf_duckdb_connects_per_request{route="/runs"}` ≤ 3 regardless of step count (today 161 for 80 steps).
- `source_ingest_total` per run = 1 (today 2–3).
- Run of 80 steps on 2k rows < 1.5 s (today 8.2 s).

### Dashboards
For local use, a **Settings → Diagnostics panel** reading `/api/_metrics` JSON is enough. When OTel is on, use a Grafana LGTM board.
1. **API latency:** p50/p95 per route, a slow-request log table, and a Server-Timing breakdown (gates / rebind / duckdb / state).
2. **Engine internals:** DuckDB connects per request/run, source ingests and bytes, deep-copies per request, and run duration vs. step count (scatter).
3. **Runs:** success/fail over time, duration per job, slowest node kinds, active runs, last failure plus its traceback link (from `server.jsonl`).
4. **LLM / agent:** call latency p50/p95, tokens by kind, cost, steps per turn, stop reasons, and tool-call error rate.
5. **Frontend:** LCP/FCP per route, long tasks, duplicate API calls per page, and client errors.
6. **Process:** RSS, open SSE streams, threadpool borrowed vs. 40, and uptime.
