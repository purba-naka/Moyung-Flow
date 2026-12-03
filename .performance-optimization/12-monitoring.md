# moyung-flow: Production Performance Monitoring (12)

Date: 2026-12-03 · Inputs: `02-observability.md` (metric names, dashboards), `10-load-testing.md` (breaking points), `11-regression-testing.md` (budgets).
Proposed files live under `.performance-optimization/monitoring/`, which mirrors the repo layout. **No repository source was modified.**

## 0. Reality check: what "production" means here

moyung-flow is a **single-user desktop tool**: `uv run moyung-flow` serves on `127.0.0.1:8000` (`api.py:720-728`). There are no servers, no fleet and no on-call rota. That rules out the usual production stack by default:

| Product | Applies? | Why |
|---|---|---|
| DataDog / New Relic / Dynatrace | **No** | They need an agent or egress per install and a paid host per user. They would ship user data (paths, prompts) off the machine. There is also nobody to watch the dashboards. |
| PagerDuty / Opsgenie | **No** | There is nobody to page. The only person who sees an alert is the user at the app, so the alert belongs **in the app**. |
| OpenTelemetry | **Optional** | Vendor-neutral and local-only. Useful to power users and developers, and the base layer for any future hosted tier. |

Monitoring therefore has two tiers:
- **(a) Local tier, ships in the app.** Stdlib only, always on, no egress.
- **(b) Self-hosted tier, opt-in.** OTel, a collector, Prometheus, Grafana, Tempo and Alertmanager on `docker compose`, all bound to 127.0.0.1.

**When a hosted APM makes sense.** Adopt one, keeping OTel as the instrumentation and exporting OTLP to the vendor, only when at least one of these becomes true:
1. moyung-flow is deployed as a **shared multi-user server**: several users or teams, where availability is someone's job.
2. **Unattended watch-folder or scheduled loads** feed downstream systems, so a failure at 3 am matters before the user next opens the app.
3. **LLM spend has to be governed centrally**: cost per team, budgets.
4. There are **more than about 3 hosts**, so a self-hosted Prometheus/Grafana costs more to operate than a SaaS seat.

At that point Grafana Cloud is the cheapest swap for the stack below, because the dashboards and rules port unchanged. DataDog or New Relic make sense if the organisation already standardises on them. PagerDuty receives only `severity=critical` SLO fast-burn alerts.

---

## 1. Tier (a): local, in-app (`monitoring/src/moyung_flow/telemetry.py`, stdlib only)

### 1.1 What it does

| Feature | Implementation | Default |
|---|---|---|
| Structured JSON logs | `JsonFormatter`. Fields: `ts, level, logger, msg, request_id, route, method, status, duration_ms, phases, job_id, …`. Written to stderr and to `MOYUNG_FLOW_HOME/logs/server.jsonl` (`RotatingFileHandler` 5 × 5 MB). Level comes from `MOYUNG_FLOW_LOG_LEVEL`. | on |
| Timing middleware | **Pure ASGI** class `TimingMiddleware`. It does not use `BaseHTTPMiddleware`, which buffers and breaks SSE. Per request it: assigns or propagates `X-Request-Id`; sets `Server-Timing: gates;dur=…, duckdb;desc="n=12";dur=…, app;dur=…`, with sub-phases taken from `telemetry.timer("gates")` via a contextvar; resolves the route template (bounded label cardinality); and records the counter, histogram and ring buffer. For SSE it records time-to-headers as latency, logs the stream lifetime on close, and tracks the `mf_sse_streams_open` gauge. | on |
| Slow-request log | WARN `http.slow` when duration ≥ `MOYUNG_FLOW_SLOW_MS` (500). The last 100 are kept for the Diagnostics view. | on |
| Metrics registry | Counters, gauges and fixed-bucket histograms, using the 02 §4 names (`mf_http_request_duration_seconds`, `mf_run_duration_seconds`, `mf_llm_request_duration_seconds`, `mf_llm_tokens_total`, `mf_sse_streams_open`, `mf_duckdb_connects_per_request`, `web_vitals_*`, …). Extra names: `mf_sse_event_lag_seconds`, `mf_runs_total`, `mf_llm_requests_total`, `mf_http_slow_requests_total`. | on (in memory) |
| `GET /api/metrics` | JSON snapshot (`?window=900`): per-endpoint p50/p95/p99 from the 5k-request ring buffer, slow requests, recent errors, runs, LLM, process, SLO report. `?format=prom` gives Prometheus text 0.0.4. The route is inserted at `routes[0]` so the `StaticFiles` mount at `/` (`api.py:711`) cannot shadow it. | **`MOYUNG_FLOW_METRICS=1`** |
| `POST /api/_client-log` | Receives web-vitals, duplicate-call and client-error events from the frontend. | with metrics |
| Process stats | RSS and **handle count** via `ctypes` (Windows) or `/proc` (Linux); Python threads; AnyIO threadpool borrowed/limit. OS thread count, which includes DuckDB workers, is added if `psutil` happens to be importable. | sampled on read |

### 1.2 Wiring (patch to apply to the repo; small hooks only)

```python
# api.py, end of create_app() just before `return app` (line 713)
from . import telemetry

telemetry.install(app, ws.root)  # middleware + logs; /api/metrics iff MOYUNG_FLOW_METRICS=1

# api.py:699-705 SSE stream: report delivery lag per event
for e in batch:
    telemetry.observe_sse_lag(time.time() - e["at"])  # e["at"] set at runner.py:32
    ...

# runner.py:66-80 _run(): add timing + logger.exception (02 §3)
t0 = time.perf_counter()
try:
    report = ...
    telemetry.observe_run(
        job_id,
        time.perf_counter() - t0,
        ok=report.ok,
        trigger=by,
        nodes=[{"kind": n.kind, "seconds": n.seconds} for n in report.nodes],
    )
except Exception as e:
    telemetry.log.exception("run.crashed", extra={"job_id": job_id})
    telemetry.observe_run(
        job_id, time.perf_counter() - t0, ok=False, trigger=by, error=str(e)[:200]
    )

# agent.py:216 around self.completion(...)
t0 = time.perf_counter()
try:
    resp = self.completion(model=self.model, messages=convo, tools=schemas)
    u = getattr(resp, "usage", None)
    telemetry.observe_llm(
        self.model,
        time.perf_counter() - t0,
        "ok",
        getattr(u, "prompt_tokens", 0) or 0,
        getattr(u, "completion_tokens", 0) or 0,
        (getattr(resp, "_hidden_params", {}) or {}).get("response_cost"),
    )
except Exception as e:
    telemetry.observe_llm(
        self.model,
        time.perf_counter() - t0,
        "timeout" if "timeout" in type(e).__name__.lower() else "error",
    )
    telemetry.log.exception("llm.error")
    ...

# host.py:38 gates / host.py:71-77 rebind
with telemetry.timer("gates"):
    ...
with telemetry.timer("rebind"):
    ...
# dev flag (02 Tier 1): wrap moyung.nodes.base.connect with telemetry.timer("duckdb")
```

Frontend (`web/src`):
- `main.tsx`: a `PerformanceObserver` for `largest-contentful-paint`, `paint` and `longtask`, plus `event` for INP. It posts `{kind:"lcp", route, value}` batches to `/api/_client-log` with `navigator.sendBeacon`.
- `api.ts` `call()`: times each call. Report `kind:"api"` only when it is ≥ 500 ms. Report `kind:"duplicate"` when the same GET repeats within 1 s, which is 01 #3.
- `ui.tsx:13` `componentDidCatch`, plus `window.onerror` and `unhandledrejection`, report `kind:"boundary"|"onerror"|"rejection"`.

If metrics are off, the endpoint returns 404 and the client should silently stop sending.

### 1.3 Settings → Diagnostics view

A tab in Settings (`web/src/pages/Settings*.tsx`, lazy-loaded so it does not grow the main chunk, per the 11 bundle budget). It polls `GET /api/metrics?window=900` every 10 s, only while the tab is visible. If the response is 404 it shows "Enable with `MOYUNG_FLOW_METRICS=1`".

| Section | Source field | Display |
|---|---|---|
| **SLO banner** | `slo.*.alert` | Yellow banner for `warning`, red for `critical` or `exhausted`, for example "Project list is burning its error budget 8× (1 h). See runbook: slow /api/jobs". The banner links to the matching runbook text below, which ships as a static help string. A small dot badge appears on the Settings nav item as well. |
| Endpoints | `endpoints[]` | Table: endpoint, count, p50, p95, p99, errors. Sorted by p95. p95 cells are coloured against the SLO thresholds in §3. |
| Runs | `runs[]` | Last 20: job, seconds, status, trigger, error. Also run p50/p95. |
| LLM | `llm` | Calls, p50/p95 latency, prompt/completion tokens, errors, last 10 calls. |
| Slow requests | `slow_requests[]` | Time, route, ms, phases (gates/rebind/duckdb), request_id. Copying the request_id is enough to `grep` server.jsonl. |
| Errors | `recent_errors[]` | 5xx and client errors. |
| Process | `process` | RSS, handles, threads, threadpool borrowed/limit, open SSE streams, uptime. Coloured by the §4 thresholds. |
| Error budget | `slo.*.windows` | Per journey: SLI over 1 h, 6 h and 7 d; budget remaining as a bar; burn rate. |
| Actions | – | "Open logs folder", plus "Copy diagnostics" (the JSON snapshot, for bug reports). |

---

## 2. Tier (b): optional self-hosted (`monitoring/deploy/`)

```
deploy/docker-compose.yml          otel-collector, prometheus, alertmanager, ntfy, tempo, grafana (all 127.0.0.1)
deploy/otel-collector.yaml         OTLP in -> scrub prompts -> Tempo (traces) + spanmetrics -> :8889
deploy/tempo.yaml                  local traces, 7 d retention
deploy/prometheus/prometheus.yml   scrape app /api/metrics?format=prom (A) and collector (B)
deploy/prometheus/alerts.yml       64 rules: SLO recording, burn alerts, symptom alerts
deploy/alertmanager/alertmanager.yml  -> ntfy push (PagerDuty replacement), info -> null
deploy/grafana/provisioning/...    datasources (Prometheus uid=prometheus, Tempo) + dashboard provider
deploy/grafana/dashboards/mf-{api,engine,llm,web,process}.json
```

**Metrics path A (recommended):** Prometheus scrapes the stdlib registry. No OTel dependency is needed and the numbers match the Diagnostics view exactly.

**Traces path B:** add an optional extra `[otel]` containing `opentelemetry-distro`, `opentelemetry-exporter-otlp` and `opentelemetry-instrumentation-fastapi`. In `main()`, when `MOYUNG_FLOW_OTEL=1`:

```python
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

FastAPIInstrumentor.instrument_app(app, excluded_urls="/api/metrics,/api/_client-log,.*/events")
```

Then add manual spans that mirror `telemetry.timer`:
- `jobs.list` → `host.gates{job_id}` → `rebind` → `read_table_file` / `duckdb.connect`
- `run_pipeline` → `node{kind}`
- `llm.completion`, with the GenAI semantic-convention attributes `gen_ai.request.model` and `gen_ai.usage.input_tokens`/`output_tokens`

Make `telemetry.timer` also start an OTel span when OTel is importable and enabled, so each phase is instrumented once and appears in both views. The collector deletes `gen_ai.prompt` and `gen_ai.completion`.

**Run it:** `docker compose -f deploy/docker-compose.yml up -d`, then `MOYUNG_FLOW_METRICS=1 uv run moyung-flow`, then open Grafana at http://127.0.0.1:3000 (folder "moyung-flow").

On Windows, uvicorn binds 127.0.0.1. Docker Desktop's `host.docker.internal` normally reaches host loopback services. If it does not, run with `--network host` (WSL2) or scrape from a Prometheus installed on the host.

### 2.1 Dashboards (deliverable 1)

| File | Panels |
|---|---|
| `mf-api.json` | p95 and p50 per route; req/s by status; 5xx ratio; slow requests/min; `/api/jobs` p95 against the SLO (1 s) and the target (300 ms); DuckDB connects per request; SLO burn rate (1 h) |
| `mf-engine.json` | run p50/p95 by status; runs/min by status and trigger; failure ratio (1 h); slowest node kinds; active runs; per-job run p95 (top 10); gates eval p95 by caller; source ingests and bytes |
| `mf-llm.json` | LLM p50/p95 per model; outcomes/min; tokens/min by kind; cost over 24 h; chat-turn p95; stop reasons; threadpool borrowed vs. 40; tool calls by outcome |
| `mf-web.json` | LCP, FCP and INP p75 per route (Core Web Vitals thresholds); long tasks; client-side API p95; duplicate calls; client errors |
| `mf-process.json` | RSS; OS vs. Python threads; handles; open SSE streams vs. executor (24); SSE lag p95; threadpool borrowed; uptime; RSS slope (MB/min) |

Panel thresholds come from §4.

---

## 3. SLIs and SLOs per critical journey (deliverable 3)

Error budget window: **7 days, rolling**. A desktop app is not open for 30 days continuously, and 7 days keeps feedback timely. Only time when the app is actually serving counts. Targets are set so that the 10 **normal/peak** load meets them (with the known exception of `/api/jobs`). The 10 stress breaking points (≥ 20 VU) violate them, because that load is unrealistic for one user.

| Journey | SLI (good / valid) | Threshold | SLO | Grounding (10/11) |
|---|---|---|---|---|
| **Projects list** | `GET /api/jobs` non-5xx **and** < 1 s | 1 s | **95 %** | 10: normal p50 696 / p95 1 844 ms, peak p95 2 344. 11: 4.96 s at 30 *run* projects. **Expected to burn today**; that is intended, it flags the P1 fix (01 #1). Aspirational target after the fix: 300 ms p95, then tighten to 99 % < 500 ms. |
| **Open flow** | GETs on `/jobs/{id}`, `/gates`, `/flow`, `/runs/last`, `/nodes`, `/chat`, `/api/nodes` non-5xx and < 300 ms | 300 ms | **99 %** | 10 normal/peak: gates p95 231–248, others ≤ 75 (p99 ≤ 271). Flow page ready ≈ 950 ms. Stress: violated from 20 VU (gates p95 374). 11 budget: gates 500 ms, light GETs 100 ms. |
| **Run pipeline** | Run finishes `ok` and in < 30 s, counted per run in `observe_run` | 30 s | **99 %** | 01: 812 ms at 10k rows, 8.2 s at 80 steps. 11 budget: 4 s at 10k. 30 s covers 200k-row files without counting legitimately large data as "bad". Failed runs caused by user data errors (422) are excluded. |
| **Chat turn** | `POST /chat` non-5xx and < 30 s. 409 "already answering" is excluded. | 30 s | **95 %** | 10: fake-LLM p95 42 ms, so real latency is provider-bound. Stuck-LLM: 10 s per step means 20 s turns are fine. The client times out at 60 s, so 30 s leaves margin. LLM provider latency is reported separately (`mf_llm_request_duration_seconds`) and has no SLO, because it is outside our control. |
| **SSE event delivery** | event lag (`send − event.at`) < 1 s | 1 s | **99 %** | 10: new-tab → `run_started` 6–62 ms normally. 11.4–26.5 s with ≥ 24 burst streams. 11: xfail at 16.9 s; target ≤ 1 000 ms, and ≤ 100 ms after 05 #1. |
| Availability (all `/api/*`) | non-5xx | – | **99.9 %** | 10: errors ≤ 0.07 % at peak, ≤ 0.36 % even at stress. |

The identical table lives in `telemetry.SLOS` (in-app) and in `alerts.yml` (`mf:slo_*` recording rules). Change all three together.

---

## 4. Alert rules and thresholds (deliverable 2)

### 4.1 SLO burn alerts (multiwindow, multi-burn-rate)

| Alert | Prometheus (`alerts.yml`) | In-app equivalent (`Registry.slo_report`) |
|---|---|---|
| Fast burn, **critical** | `burn_rate:1h > 14.4 and burn_rate:5m > 14.4` for 2 m | `critical` when the 1 h burn is > 14.4 and the 6 h burn is > 6, with ≥ 20 events in the hour → red banner |
| Slow burn, **warning** | `burn_rate:6h > 6 and burn_rate:30m > 6` for 15 m | `warning` when the 1 h burn is > 6 and the 6 h burn is > 3 → yellow banner |
| Budget exhausted | `slo_budget_remaining:7d < 0` for 1 h | `exhausted` with ≥ 50 events in 7 d → red banner "budget spent" |

The in-app version applies a minimum event count (20/h) because a single user generates few events: one slow `/api/jobs` call out of 3 should not raise a banner.

### 4.2 Symptom alerts (thresholds from 10)

| Alert | Condition | Severity | Basis |
|---|---|---|---|
| MfProjectsListSlow | `/api/jobs` p95 > 2 s for 10 m | warning | normal p95 1.8 s; peak 2.3 s |
| MfEndpointP95Over1s | any other route p95 > 1 s for 15 m | warning | 10 §8 pass criterion |
| MfSseStarvationRisk | `mf_sse_streams_open ≥ 20` for 1 m | warning | breaks at exactly 24 = `min(32, cpu+4)`. On machines with fewer cores, use `cpu+4-4`. |
| MfSseEventLag | SSE lag p95 > 1 s for 2 m | critical | 11–26 s during a starvation event |
| MfThreadpoolSaturated | `mf_threadpool_borrowed ≥ 32` (of 40) for 1 m | critical | UI stalls 18 s once 40 are held |
| MfLlmSlowOrFailing | LLM p95 > 60 s, or > 20 % non-ok, for 5 m | warning | client timeout 60 s |
| MfThreadExplosion | threads > 1 000 or handles > 3 000 for 5 m | critical | idle 7–30 threads / 202 handles. 1.7k / 3.8k at 30 VU. 6.4k / 7.1k at 40 VU. |
| MfMemoryHigh | RSS > 600 MB for 10 m | warning | idle 107, peak 147, stress 801 MB |
| MfMemoryLeakSuspect | RSS deriv > 1 MB/min over 1 h | warning | soak slope −0.12 MB/min |
| MfRunFailures | ≥ 3 failed runs in 1 h | warning | soak: 19/19 ok |
| MfClientErrors | > 5 web errors in 1 h | info | stale-bundle signature |
| MfTargetDown | `up == 0` | info → null | closing the app is normal |

**In-app equivalents** (Diagnostics banner or badge, computed from `/api/metrics` in the browser):
- open SSE ≥ 20 → "Many tabs open; close some";
- threadpool ≥ 32/40;
- handles > 3 000 or threads > 1 000;
- RSS > 600 MB;
- the last run failed;
- an LLM call took more than 60 s, or the last 5 calls were errors.

These use the same numbers as the table, in a shared constant.

**Routing:** Alertmanager sends to ntfy (desktop/phone push) and drops `info`. A fast burn inhibits the matching slow burn. There is no paging.

---

## 5. Runbooks (deliverable 4)

General diagnosis tools:
- `MF=http://127.0.0.1:8000`
- `curl -s $MF/api/metrics | jq` (needs `MOYUNG_FLOW_METRICS=1`)
- the log `%USERPROFILE%\.moyung-flow\logs\server.jsonl`
- Server-Timing in the DevTools Network → Timing tab

```bash
jq -c 'select(.msg=="http.slow")|{ts,route,duration_ms,phases}' ~/.moyung-flow/logs/server.jsonl | tail -20
jq -c 'select(.request_id=="<id>")' ~/.moyung-flow/logs/server.jsonl
```

### R1: Slow `/api/jobs` (projects list)
- **Symptoms:** Projects page takes 1–5 s or more. Banner: "projects_list burning". Slow log is full of `/api/jobs`.
- **Metric:** `mf_http_request_duration_seconds{route="/api/jobs"}` p95. `Server-Timing gates/rebind`. `mf_gates_eval_duration_seconds{caller="list"}`.
- **Diagnose:**
  - `curl -s -o /dev/null -D - $MF/api/jobs | grep -i server-timing`. If `gates` and `rebind` dominate, the cause is B1.
  - `jq '.endpoints[]|select(.endpoint=="GET /api/jobs")'` on the metrics.
  - Count the projects and the sizes of their source files: `du -sh ~/.moyung-flow/jobs/*`. The cost is O(projects × file size), and projects that have been run are much worse (11).
- **Mitigate:**
  - Now: archive or delete unused projects, and move big sources out of projects you rarely open.
  - Fix: P1. Cache gates/rebind keyed by source mtime/size (01 #1, 04), and stop computing gates in the list endpoint (lazy per row).
  - Verify: `tests/perf/test_api_budgets.py` ratio ≤ 3 and p95 < 300 ms.

### R2: SSE starvation (events arrive late, the UI "hangs" after a restart or resume)
- **Symptoms:** After a server restart or laptop resume with many tabs open, new tabs wait 10–26 s for run updates. `/api/health` is still fast.
- **Metric:** `mf_sse_streams_open` (≥ 24 means starvation), `mf_sse_event_lag_seconds` p95, `mf_threadpool_borrowed`.
- **Diagnose:**
  - `curl -s $MF/api/metrics | jq '.gauges.mf_sse_streams_open, .process'`.
  - Compare the stream count with `min(32, cpu+4)` (`python -c "import os;print(min(32,os.cpu_count()+4))"`).
  - `jq 'select(.msg=="sse.closed")'` shows stream lifetimes.
- **Mitigate:**
  - Now: close tabs, or reload one tab at a time.
  - Fix: P0, 05 #1, notification-driven SSE with no `asyncio.to_thread` per stream (PROTO: 26.5 s → 28 ms). Optionally raise the default executor size at startup.
  - Verify: `test_sse_starvation.py` turns from xfail to pass; `sse_burst` at 60 streams < 100 ms.

### R3: Stuck LLM (chat never answers, UI reads stall)
- **Symptoms:** Chat spinner for more than 60 s, then a client timeout. With many stuck turns, all reads slow down (18 s at more than 40).
- **Metric:** `mf_llm_request_duration_seconds` p95 and `outcome="timeout"|"error"`, `mf_threadpool_borrowed` (≥ 32/40), chat-turn SLI.
- **Diagnose:**
  - `curl -s $MF/api/metrics | jq '.llm, .process.threadpool_borrowed'`.
  - `jq 'select(.msg=="llm.error")' server.jsonl`.
  - Check the provider status page and the key/model in `/api/settings`.
- **Mitigate:**
  - Now: `POST /api/jobs/{id}/chat/stop` on the stuck projects, or restart the app. If the provider is degraded, switch the model in Settings.
  - Fix: 05 #2. LLM bulkhead `CapacityLimiter(4)`, plus a provider `timeout=` on the litellm call (≈ 45 s), plus a fast 503 "busy" when the queue is full (10 §4.2 showed that a bare limiter turns starvation into 60 s timeouts).

### R4: DuckDB connection explosion / thread and handle blowup
- **Symptoms:** The machine becomes sluggish, the fan spins up, RSS climbs, and Task Manager shows thousands of threads or handles on python.exe. Heavy endpoints (validate/profile/gates) take more than 1 s.
- **Metric:** `mf_process_threads`, `mf_process_handles` (alert at > 1 000 / > 3 000), `mf_duckdb_connects_per_request` (p95 > 3 is the 02 target), `Server-Timing duckdb;desc="n=…"`.
- **Diagnose:**
  - `curl -s $MF/api/metrics | jq .process`.
  - On Windows: `Get-Process python | Select Id,Threads,HandleCount,WS`.
  - On Linux: `ls /proc/<pid>/task | wc -l`.
  - Look at the slow log for concurrent validate/profile bursts (10 §3: 20 VU+). The per-request connect count is in Server-Timing.
- **Mitigate:**
  - Now: stop rapid repeated validate/profile (for example, an autosave loop), then restart the app. Threads drain once requests finish (soak: back to 12–18).
  - Fix: 10 §8 #2. Use a shared DuckDB or a pool, `SET threads=2`, a `memory_limit` far below the 4 GB default, a global HEAVY semaphore of 4, and reuse the parser connection (01 #2).
  - Verify: the `counts` fixture in 11.

### R5: Large source runs and memory
- **Symptoms:** A run on a big file takes tens of seconds, RSS goes above 600 MB, and the run SLI burns (> 30 s).
- **Metric:** `mf_run_duration_seconds` per job, `mf_run_node_duration_seconds{node_kind="source"}`, `mf_process_rss_bytes`, `mf_source_ingest_total` per run (target 1; today 2–3).
- **Diagnose:**
  - `jq '.runs[]|select(.seconds>10)'` on the metrics.
  - In the run report, the per-node `s` column shows the slowest node.
  - Check the file size and row count. Watch RSS during the run with `jq .process.rss_bytes`, polled.
- **Mitigate:**
  - Now: split or filter the source, convert CSV to Parquet, and avoid opening several big projects at once.
  - Fix: load the source once (01 B4), bound DuckDB `memory_limit`, and add a run semaphore.
  - If RSS keeps rising across runs with no load (MfMemoryLeakSuspect), capture a `tracemalloc` snapshot and open an issue.

### R6: Stale `index.html` (old UI after an upgrade, chunk 404s, blank page)
- **Symptoms:** After `git pull` or an upgrade, the UI shows old behaviour, or it fails to load with errors like "Failed to fetch dynamically imported module". The ErrorBoundary reports errors.
- **Metric:** `web_errors_total{kind="onerror"|"rejection"}` spike, and `/api/<unmatched>` or `<static>` 404s in `endpoints`.
- **Diagnose:**
  - Check whether `web/dist` matches the version: `ls -l web/dist/index.html web/dist/assets | head`.
  - `curl -sI $MF/ | grep -i -E "cache-control|etag|last-modified"`.
  - `jq 'select(.msg=="client.error")' server.jsonl`.
  - Note that `main()` prints "web/dist not found" when no build exists.
- **Mitigate:**
  - Now: run `cd web && npm ci && npm run build`, then hard-reload (Ctrl+Shift+R).
  - Fix: serve `index.html` with `Cache-Control: no-cache`, and hashed `/assets/*` with `immutable, max-age=31536000`, through a `StaticFiles` subclass. Also add one automatic reload on a chunk-load error (sessionStorage guard), and expose the build hash in `/api/health` so the client can compare.

---

## 6. Error budget tracking (deliverable 5)

### 6.1 Local tier (in-app)
- **Data:** `Registry.minutes[slo]` is a deque of `[minute, good, total]`, `maxlen = 7 × 1440`. It is filled by the middleware (HTTP journeys and availability), `observe_run`, and `observe_sse_lag`. This uses about 10k small lists per SLO, roughly 1 MB in total. The 5k-request `recent` ring buffer is used only for exact percentiles.
- **Computation** (`Registry.budget(slo, window)`):
  - `sli = good/total`
  - `bad_ratio = 1 − sli`
  - `burn_rate = bad_ratio / (1 − target)`
  - `budget_remaining = 1 − burn_rate` over the 7-day window
  - It is reported for 1 h, 6 h and 7 d in `/api/metrics → slo.<name>.windows`, together with the `alert` level.
- **Persistence (recommended follow-up, about 20 lines):** every 60 s, and at shutdown in `lifespan`, append the closed minute buckets to `logs/slo.jsonl`. On startup, reload the last 7 days. Without this, the budget resets on each app restart. That is acceptable for v1, and the Diagnostics view says "since app start" until persistence lands.
- **Example:** projects_list target 95 %. If 12 of the last 40 calls in an hour were ≥ 1 s, then `bad_ratio = 0.30` and `burn = 6.0`, which shows a yellow banner when the 6 h burn is > 3.

### 6.2 Self-hosted tier (PromQL, in `alerts.yml`)
```promql
# error ratio per SLO/window (recording rule, example projects_list, 1h)
1 - ( sum(rate(mf_http_request_duration_seconds_bucket{route="/api/jobs",method="GET",status!~"5..",le="1"}[1h]))
    / clamp_min(sum(rate(mf_http_request_duration_seconds_count{route="/api/jobs",method="GET"}[1h])), 1e-9) )
# burn rate
mf:slo_error_ratio:1h / on(slo) group_left() (1 - mf:slo_objective)
# budget remaining over 7d (Grafana stat / gauge)
1 - (mf:slo_error_ratio:7d / on(slo) group_left() (1 - mf:slo_objective))
# minutes of budget left at current 1h burn
(mf:slo_budget_remaining:7d * 7 * 24 * 60) / clamp_min(mf:slo_burn_rate:1h, 1e-9)
```

Latency thresholds match histogram bucket bounds exactly. `HTTP_BUCKETS` includes 0.3, 1, 30 and 60; `RUN_BUCKETS` includes 30; `SSE_BUCKETS` includes 1. This keeps the bucket-based SLI exact rather than interpolated. Note that `rate()` over a window in which the app was closed has no data. That is intended: downtime of a desktop app does not count as SLO-bad.

---

## 7. Verification performed

The script `C:\tmp\mfmon\check.py` is outside the repo. It loads `telemetry.py` by path and mounts it on a real `create_app(root=<tempdir>)`, with `MOYUNG_FLOW_HOME` set to the tempdir, through `TestClient`. **Result: ALL OK.** It asserted:
- `/api/health` returns `Server-Timing: app;dur=…` and `X-Request-Id`;
- after 5 × `GET /api/jobs` and 1 × `/api/jobs/nope`, `/api/metrics` JSON contains `GET /api/jobs` count = 5 and the template `GET /api/jobs/{job_id}` (the 404 was resolved to its template, not a raw path);
- `slo.projects_list.windows.1h.total == 5`;
- LLM tokens and runs were recorded;
- `process` holds rss_bytes (≈ 69 MB) and handles (≈ 233) on Windows via ctypes;
- `/api/_client-log` was accepted;
- `?format=prom` contains the expected `mf_http_request_duration_seconds_bucket{…,le="+Inf"} 5` and the run, LLM, SSE, web-vitals and error series;
- `/api/metrics` does not measure itself;
- `logs/server.jsonl` was written as valid JSON lines.

Two bugs were found and fixed during verification:
- The 64-bit handle truncation in `ctypes` (needed explicit `HANDLE` argtypes).
- The HTTP buckets lacked 0.3, 30 and 60 for the SLO thresholds.

**Config files:** all YAML (compose, collector, tempo, prometheus, alerts with 64 rules, alertmanager, Grafana provisioning) and all 5 dashboard JSONs parse with PyYAML and json. `promtool check rules` and a `docker compose up` were **not run**, because the Docker daemon was not running. Run `docker run --rm --entrypoint promtool -v $PWD:/w prom/prometheus:v2.55.1 check rules /w/alerts.yml` before adopting.

**Not verified:**
- SSE streaming through the middleware under a real uvicorn. The middleware is pure ASGI and only rewrites `http.response.start`, so it should not buffer. Add a check to `tests/perf/test_sse_starvation.py`.
- The OTel path and the Grafana rendering.
- The Diagnostics UI, which is a design only.

## 8. Rollout order
1. `telemetry.py` + `install()` + logging, replacing the silent excepts (02 §1). Ship it on by default; `/api/metrics` is off by default.
2. Hooks: `runner._run`, `agent` completion, SSE lag, and `timer("gates"/"rebind")`.
3. Diagnostics tab + banner, then frontend `_client-log`.
4. `slo.jsonl` persistence.
5. `[otel]` extra + `deploy/` for power users. Add a `tests/test_telemetry.py` based on `C:\tmp\mfmon\check.py` to the normal test suite.
