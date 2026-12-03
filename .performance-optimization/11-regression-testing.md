# moyung-flow: Performance Regression Testing (11)

Date: 2026-12-03 · Inputs: 01-profiling (baselines), 04/05 (root causes), 10-load-testing (load numbers).
Status: **plan with ready-to-use files**. No existing source, test or workflow was changed. Everything proposed lives under `.performance-optimization/regression/`, laid out with the same paths it will have in the repo. All files were run locally against the current code (§6).

**Deployment context.** moyung-flow is a local desktop tool. Users run `uv run moyung-flow` on their own machines, so there is no production environment, no canary and nothing to roll back automatically. In this plan, "automatic rollback" means three things:
- a **required CI check that blocks the merge**;
- a **release tag that is only cut when the perf budget is green**;
- **`git revert` guidance** for regressions found after merge (§5).

---

## 1. Design principles

1. **Count, don't time, in the PR gate.** The bottlenecks found in 01/04/05 are *amounts of work*: DuckDB connections, source re-ingests, duplicate HTTP fetches and threads per stream. Counting them gives the same result on every run and on any runner, so there is no noise and no flakiness. Counts are taken with `monkeypatch` on `duckdb.connect` (moyung calls it through the module attribute) and on `read_table_file` in `moyung.rebind` and `moyung.engine`, and with a Playwright `page.on('request')` listener.
2. **Ratios over absolutes for timing.** One example is `/api/jobs` with 3 vs 30 projects in the same process. Bundle sizes are compared with the PR build against a `main` build **in the same runner**. Any remaining absolute timing budgets are 3–5× the 01 baselines, use the median of N after a warm-up, allow 1 retry, and run **nightly only**.
3. **The ratchet: ceilings plus strict xfail targets.**
   - Each bottleneck has a **ceiling** test at today's count plus a little slack. It passes now and fails if things get worse.
   - Each bottleneck also has a **target** test at the post-fix value, marked `xfail(strict=True)` (Playwright: `test.fail()`). When the fix lands, the target test XPASSes, and strict mode turns that into a failure. That failure forces the author to remove the xfail and lower the ceiling, so the gain is locked in.
   - Exception: timing-based targets use `strict=False`.
4. **Hermetic.** Every test gets a temp home: `tmp_path` in pytest, `mkdtemp` in `e2e_server.py`. Ports are free or dedicated (8775/5185, never 8000/5173). The perf build goes to `dist-perf`, so `web/dist` is untouched. Nothing touches `~/.moyung-flow`.
5. **Opt-in for pytest.** `tests/perf/conftest.py` skips everything unless `--perf` or `MF_PERF=1` is set. The existing `uv run pytest -q --cov-fail-under=95` in `test.yml` is therefore unchanged: it reports 16 skipped and coverage is unaffected.

---

## 2. Deliverable 1: the suite (files under `regression/`, with their target repo paths)

| file (repo path) | kind | what it checks |
|---|---|---|
| `tests/perf/__init__.py` | – | makes relative imports work (`tests/` itself stays without `__init__`) |
| `tests/perf/conftest.py` | fixtures | `--perf` opt-in and the `perf`/`slow` markers; tmp-home `client`; `make_project`/`wait_idle`; the **`counts`** fixture (DuckDB connects, `source_load` split into rebind/engine) with `counts.window()`; `median_ms`, `free_port`, `wide_spec(n)` |
| `tests/perf/test_counts.py` | **PR, deterministic** | sources and connections per `/api/jobs`, `/gates`, run and validate-per-step: 5 ceilings and 4 strict-xfail targets |
| `tests/perf/test_api_budgets.py` | nightly (`slow`) | `/api/jobs` scaling ratio for 3 → 30 projects (ceiling and target); absolute medians for light GETs, gates and validate; run wall time at 10k rows |
| `tests/perf/test_sse_starvation.py` | nightly (`slow`) | real uvicorn on a free port. It opens `min(32,cpu+4)+6` idle SSE streams at once (a reconnect storm), then measures `/api/health` latency (control) and how long a new tab waits for `run_started` (strict xfail). A no-streams control proves the probe itself works. |
| `web/scripts/check-bundle-size.mjs` | **PR, deterministic** | gzip sizes for the main, Flow and total JS, CSS, the largest lazy chunk, font bytes and the number of non-latin font files. It checks absolute budgets and, when `--baseline <main dist>` is given, growth above 5 %. It reports `knownOver` metrics without failing, prints a "ratchet" hint once one of them gets back under budget, and can write `--json`. |
| `web/perf-budgets.json` | config | bundle budgets plus `knownOver` entries for the tracked font bottleneck |
| `web/playwright.perf.config.ts` | config | `testDir: ./e2e-perf`, API on 8775 and web on 5185 (overridable through env), build into `dist-perf`, `cwd`-aware webServers, JSON report written to `perf-results/` |
| `web/e2e-perf/perf-helpers.ts` | helpers | a seeded project (spec, approve, one run so that binds exist and gates does real rebind work), `recordApi(page)`, `openFlow` |
| `web/e2e-perf/request-counts.spec.ts` | **PR, deterministic** | Flow open: ≤ 10 API calls, ≤ 2 gates calls, ≤ 1 SSE stream; **gates and job exactly once** (`test.fail`, the 01 #3 duplicate); idle Flow page makes 0 requests in 10 s; Projects page makes exactly 1 `/api/jobs`; `run_finished` triggers ≤ 2 gates reloads |
| `web/e2e-perf/web-vitals.spec.ts` | nightly (`@timing`) | median of N cold contexts for ready, FCP, LCP and long-task total, on the Flow and Projects pages |
| `web/lighthouserc.json` | nightly | LHCI performance score, FCP, LCP, TBT, CLS and resource sizes for `/` and `/#/demo-penjualan/flow` |
| `.github/workflows/perf.yml` | CI | see §3 |

How to run them locally once the files are copied into the repo:
```
uv run pytest tests/perf --perf -m "perf and not slow"        # ~1 min
uv run pytest tests/perf --perf -m slow                       # ~4 min
cd web && npm run build && node scripts/check-bundle-size.mjs
cd web && npx playwright test -c playwright.perf.config.ts    # ~1 min
```
On Windows from Git Bash, set `MOYUNG_FLOW_PYTHON=C:/…/.venv/Scripts/python.exe` with forward slashes. Bash strips the backslashes from the default path. The existing `playwright.config.ts` has the same issue.

**Lighthouse on Windows.** LHCI works with Edge if `CHROME_PATH` points at `msedge.exe`, but in practice it is fragile: a separate Chrome launcher, profile locks, and Defender slowing down the first runs. Edge-only dev boxes (01/10 used `channel: msedge` because the bundled Chromium was not installed) therefore use the Playwright `web-vitals.spec.ts` as the primary timing signal. LHCI runs only in the nightly Ubuntu job, where Chrome is standard. LHCI was **not run locally**; it is untested here.

---

## 3. Deliverable 2: CI/CD integration (`.github/workflows/perf.yml`)

| job | trigger | runtime | gate |
|---|---|---|---|
| `backend-counts` | PR, push main, tag, nightly | ~1–2 min | **required check**: `pytest tests/perf --perf -m "perf and not slow"` |
| `bundle-size` | same | ~2 min | **required**: builds the PR **and** the PR base in the same runner, then `check-bundle-size.mjs --baseline` (absolute + ≤ 5 % growth) |
| `e2e-counts` | same | ~3 min | **required**: `playwright -c playwright.perf.config.ts --grep-invert @timing` (Chromium) |
| `backend-timing` | nightly, `v*` tag, manual | ~5 min | `-m slow`; on failure, a single `--lf` retry |
| `web-timing` | nightly, `v*` tag, manual | ~6 min | Playwright `@timing` (5 samples, 1 retry) + LHCI autorun (seeded with `scripts/seed_demo.py`) |
| `report` | nightly failure | – | opens a `perf-regression` issue that links the run |

Every job uploads `perf-results/`: JUnit XML, `bundle.json` and the Playwright JSON. These are the trend data.

Integration steps:
1. Copy `regression/*` to the repo root.
2. Optionally add `markers` to `pyproject.toml` (the conftest already registers them).
3. Add `web/dist-perf` and `web/perf-results` to `.gitignore`.
4. Make the 3 PR jobs **required status checks** under branch protection.

`test.yml` stays as it is.

---

## 4. Deliverable 3: budgets and thresholds

Units: [count] = deterministic, ms = median. "Today" is measured with this suite on the 20-core Windows dev box unless another source is cited.

### 4.1 Backend work counts (PR gate)

| metric | 01/10 evidence | today [M] | ceiling (fails if >) | target after fix (strict xfail) | plan item |
|---|---|---|---|---|---|
| source loads per `GET /api/jobs`, 6 run projects | 01 §1.1: 31 rebinds for 33 projects | **6** (1/project) | N | **0** (warm cache) | P1 (01 #1) |
| DuckDB connects per `GET /api/jobs` | – | 6 | N + 2 | – | P1 |
| source loads / connects per `GET /gates` | 01 §1.2 | 1 / 1 | 1 / 2 | **0 / 0** on a repeat call | P1 (04) |
| source loads per run | 01 #4: 2× | **2** (rebind + engine) | 2; connects ≤ 12 (today 10, 2-step spec) | **1** | P2 (01 #4) |
| DuckDB connects per spec step (validate) | 01 #2: 26 ms per connect | **3.0** (7 at 2 steps, 37 at 12) | 3.5 / step | connects(12) ≤ connects(2) + 2 | P3 (01 #2, upstream moyung) |

### 4.2 Frontend request counts (PR gate)

| metric | 01 evidence | today [M] | ceiling | target |
|---|---|---|---|---|
| API calls when Flow opens (non-SSE) | 9 | ≤ 10 (pass) | 10 | 7 |
| `/gates` and `/jobs/{id}` calls when Flow opens | 2× each | 2× (`test.fail` confirmed) | 2 | **1** (F1, 01 #3) |
| SSE streams per open project | 1 | 1 | 1 | 1 |
| requests from an idle Flow page over 10 s | 0 | 0 | 0 | 0 |
| `/api/jobs` calls when Projects opens | 1 | 1 | 1 | 1 |
| gates reloads per `run_finished` | 1 (debounced) | ≤ 2 | 2 | 1 |

### 4.3 Bundle (PR gate; bytes, gzip level 9)

| metric | 01 | today [M] | budget | growth vs main | target |
|---|---|---|---|---|---|
| main JS (index) gz | 136.0 kB | 134 426 | **145 000** | ≤ 5 % | ≤ 120 kB after code-split |
| Flow chunk gz | 127.6 kB | 125 996 | 135 000 | ≤ 5 % | – |
| total JS gz | – | 309 042 | 335 000 | ≤ 5 % | – |
| CSS gz | 21.4 kB | 21 090 | 24 000 | ≤ 5 % | – |
| largest other lazy chunk gz | 8 kB | 8 302 | 15 000 | ≤ 5 % | – |
| font bytes (woff2) | ≈ 303 kB | 302 728 | 110 000 (**knownOver**) | ≤ 5 % (still enforced) | ~100 kB, latin only (F2) |
| non-latin font files | 8 | 8 | 0 (**knownOver**) | – | 0 (F2) |

### 4.4 Timing (nightly; median of N; absolute ≈ 3–5× the baseline)

| metric | 01 / 10 baseline | today [M] | budget | target after fixes |
|---|---|---|---|---|
| `/api/jobs`, 3 projects | 01: 100.7 ms | 475 ms (TestClient, every project already run) | – | – |
| `/api/jobs`, 30 projects | 01: 2 904 (big files); 10: 330–700 (small, **never run → no rebind**) | **4 957 ms** | ≤ 10 000 and ratio ≤ 14 | **ratio ≤ 3 and ≤ 300 ms** (P1) |
| `GET /jobs/{id}`, `/flow`, `/runs/last` | 3–6 ms | pass | 100 ms each | 20 ms |
| `GET /gates` | 103 ms | pass | 500 ms | 20 ms (cached) |
| `POST validate` (2 steps) | 230 ms | pass | 1 200 ms | 100 ms (P3) |
| run, 10k rows, POST → idle | 812 ms | ≤ 1.6 s (test incl. seeding) | 4 000 ms | 600 ms |
| SSE storm (executor + 6 streams): new tab → `run_started` | 10: 11–26 s at ≥ 24 | **16 887 ms** (30 streams, executor 24) | xfail; target ≤ 1 000 | ≤ 100 ms (10 §8 pass criterion) |
| SSE storm: `/api/health` (keep-alive) median | 10: 3–23 ms | pass | 200 ms | 20 ms |
| Flow page ready / FCP / LCP / long tasks | 966 / 124 / 388 / 0 | 1 032 / 140 / 432 / 58 | 2 500 / 1 000 / 2 000 / 300 | 800 / – / 400 / – |
| Projects page ready / LCP, 3 projects | – (33 projects: LCP 3 092) | 963 / 796 | 2 500 / 2 500 | 33 projects: LCP ≤ 1 000 |
| LHCI performance score (Projects, Flow) | – | not run | ≥ 0.85; CLS ≤ 0.1 | ≥ 0.95 |

Load-level budgets stay in the manual `loadtest/run_all.sh`, which is too long for CI. The criteria are those of 10 §8: at 30 VU every endpoint's p95 < 1 s, `sse_burst` at 60 < 100 ms, and soak RSS slope ≈ 0. Run it before each release tag and attach the results to the release.

---

## 5. Deliverable 4: regression detection rules

| rule | signal | action |
|---|---|---|
| R1 count ceiling exceeded | any `test_counts` / `request-counts` ceiling fails | **blocks merge**. Counts are deterministic, so there is never a retry. Either fix the code or, if the extra work is intended, raise the ceiling in the same PR with a justification. That justification is a reviewable diff. |
| R2 strict XPASS | a target xfail passes | **blocks merge** until the xfail is removed and the ceiling is lowered to the new count (the ratchet). |
| R3 bundle absolute | a metric exceeds `max` and is not `knownOver` | blocks merge |
| R4 bundle relative | any group grows > 5 % against a base built in the same runner (this applies to `knownOver` metrics too) | blocks merge. Override with a `perf-budget-override` label plus a budget edit. |
| R5 timing budget | a nightly `slow`/`@timing` test fails twice in a row (job retry plus `--lf`) | opens an issue, and the next release tag is blocked |
| R6 timing drift | nightly medians, read from the artifacts: > 20 % worse than the 7-night median on 3 consecutive nights | issue, then triage (this is a trend check and not yet automated; the data is collected in the `perf-results` artifacts) |
| R7 starvation | `test_new_tab_event_not_starved_by_sse` gets worse, or the health control fails | treated as a P0 regression (the user-visible freeze from 10 §4.1) |
| R8 knownOver resolved | the bundle script prints "ratchet: …" | delete the `knownOver` entry in the same PR |

Noise policy:
- Counts and bytes are never retried.
- Timing is retried once, as a median of ≥ 3 (or 5) samples after a warm-up, using a keep-alive HTTP client. A new loopback connection costs 200–700 ms on Windows (measured), which would hide the real signal.
- Ratios are taken inside one process or runner.

---

## 6. Deliverable 5: "rollback" for a locally run tool

There is no server to roll back. Each automatic-rollback trigger maps to a local-tool equivalent:

| classic trigger | moyung-flow equivalent |
|---|---|
| block deploy on failing perf gate | the 3 PR jobs are **required checks**, so a regression cannot reach `main` |
| canary / automatic rollback | **release gating**: a `v*` tag runs the full perf workflow, including the nightly jobs. Only cut or publish the tag (the README or `uv tool install` instructions point at tags) when it is green. If it is red, delete the tag (`git push --delete origin vX`) and re-tag after the fix. |
| post-deploy alarm → rollback | nightly on `main` fails twice (R5) → an issue is opened automatically. The responder runs `git bisect run uv run pytest tests/perf --perf -m "perf and not slow" -x` (deterministic, so bisect is reliable), then `git revert <sha>` in a PR. That PR must pass `perf.yml` before it merges. |
| user-side rollback | users pin a known-good version: `uv tool install moyung-flow@vX.Y.Z`, or `git checkout vX.Y.Z && uv run moyung-flow`. Release notes record the perf budget results. Data is forward-compatible JSON in `~/.moyung-flow`, so the pin is safe (verify this when the state schema changes). |
| hard triggers (revert without discussion) | SSE starvation gets worse (R7), a count ceiling is exceeded on `main` because a check was skipped, the bundle main chunk grows > 10 %, or `/api/jobs` scaling ratio > 14 |

---

## 7. Local verification results (2026-12-03, Windows, 20 cores, Python 3.12, Node 22, Chrome)

Method:
- **pytest:** run from `.performance-optimization/regression/` (rootdir = regression, importing the installed `moyung_flow` from `.venv`) with `-p no:cacheprovider`. Data lives in `tmp_path`.
- **Playwright:** the `regression/web` files were copied to `C:\tmp\mfperf-pw` (with a junction to `web/node_modules`), using `MF_WEB_DIR=web`, ports 8775/5185 and the build in a temp `dist`. Everything was removed afterwards; the junction was removed with `rmdir` first.
- **Bundle:** the script was run against the existing `web/dist`.
- **Lint:** `ruff check` and `ruff format` pass at line length 100.
- **Default run:** without `--perf` the suite reports `16 skipped`.

| test | result | measured |
|---|---|---|
| counts: jobs list source loads ceiling | **PASS** | 6 loads / 6 projects |
| counts: jobs list loads no sources | **XFAIL** (P1) | 6 |
| counts: jobs list connections ceiling | **PASS** | 6 |
| counts: gates ceiling | **PASS** | 1 load / 1 connect |
| counts: gates repeat is cached | **XFAIL** (P1) | 1 / 1 again |
| counts: run source loads ceiling | **PASS** | 2 loads, 10 connects |
| counts: run loads source once | **XFAIL** (P2) | 2 |
| counts: validate connections per step ceiling | **PASS** | 7 → 37 (3.0/step) |
| counts: validate connections constant in steps | **XFAIL** (P3) | 37 vs 7 |
| slow: jobs list scaling ceiling | **PASS** | 475 → 4 957 ms (×10.4) |
| slow: jobs list scaling target | **XFAIL** (P1) | ratio 10.4 > 3 |
| slow: endpoint absolute budgets | **PASS** | all within budget |
| slow: run wall time 10k | **PASS** | ≤ 1.6 s incl. seeding |
| slow: SSE storm, health (keep-alive) | **PASS** | under 200 ms (see note) |
| slow: SSE storm, new tab → run_started | **XFAIL** (P0, 05 #1) | **16 887 ms** at 30 streams |
| slow: SSE baseline without streams | **PASS** | < 1 s |
| e2e: flow open total requests ceiling | **PASS** | – |
| e2e: gates + job fetched exactly once | **EXPECTED FAIL** (F1) | duplicate confirmed |
| e2e: idle flow page, no requests | **PASS** | 0 in 10 s |
| e2e: projects page, single `/api/jobs` | **PASS** | 1 |
| e2e: run_finished reload ≤ 2 gates | **PASS** | – |
| e2e @timing: flow vitals | **PASS** | ready 1 032 / FCP 140 / LCP 432 / long 58 ms |
| e2e @timing: projects vitals | **PASS** | ready 963 / FCP 124 / LCP 796 ms |
| bundle budgets | **PASS** (fonts **KNOWN-OVER**) | main 134 426 / Flow 125 996 / CSS 21 090 / fonts 302 728 B, 8 non-latin files |
| bundle `--baseline` self-compare | **PASS** | 0 % growth |
| Lighthouse CI | **not run** | intended for the Ubuntu nightly only (§2) |

Totals: PR-gate pytest **5 passed and 4 xfailed in 55 s**. Nightly pytest **5 passed and 2 xfailed in 3 min 36 s**. Playwright **7 passed (1 expected failure) in 1.1 min**.

Findings while writing the suite:
1. **`/api/jobs` is far worse once projects have run.** `gates` only rebinds when `state.binds` exists, and binds are only recorded by the first run. The 30 `lt-*` projects in 10 were approved but never run, which is why 10 measured 330–700 ms. With every project run, 30 projects take ≈ 5 s even on 400-row files, so the real-world cost is closer to 01's 2.9 s or worse. Any seed for perf work must include a run.
2. **New loopback connections cost 200–700 ms on this Windows box** (httpx, without keep-alive). Every latency probe must reuse its connection. This also makes the "health is affected" signal unreliable without a keep-alive client: an early draft measured 491 ms and that turned out to be noise.
3. The SSE starvation reproduces deterministically in-process: 30 streams against an executor of 24 → 16.9 s. That gives the P0 fix a direct regression test.
