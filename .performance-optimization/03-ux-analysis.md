# moyung-flow — UX / Core Web Vitals Analysis (03)

Date: 2026-12-03. Input baseline: `01-profiling.md`.
Setup: temp `MOYUNG_FLOW_HOME=C:\tmp\mfux\home` with the API on :8124 and `vite preview --port 4181` (`MOYUNG_FLOW_API=http://127.0.0.1:8124`, see `web/vite.config.ts:6`). The data was `seed_demo.py` (3 projects), 30 × 400-row projects (`small-00..29`), and `big-200000` (200k-row CSV, 5 steps, one run). That makes 34 projects. Playwright (Node, `web/node_modules`) drove Edge (`channel:'msedge'`) headless at 1440×900. Each page load used a fresh context, with 3 runs per page and the median reported. PerformanceObserver collected LCP, CLS, and longtask data, and TBT was computed as Σ(longtask−50 ms). The CPU throttle used CDP `Emulation.setCPUThrottlingRate` at 1× and 4×. Scripts are in `C:\tmp\mfux\pw\ux.mjs` (outside the repo). Both servers were stopped afterward, no source was modified, and `~/.moyung-flow` was not touched.

**No RUM exists.** There is no web-vitals reporting, no analytics, and no timing telemetry in `web/src` or the API, so every number below is lab data. Legend: **[M]** measured, **[E]** estimated.

Note: in this run, `/api/jobs` with 34 projects took **~0.7 s** [M], against 2.9 s in 01. Here the 30 extra projects have 400-row files, while 01 used 10k–200k-row files. The list cost scales with Σ(source file sizes) (01 §2.1), so real analyst projects will sit between the two numbers.

---

## 1. Core Web Vitals (median of 3, cold load per page) [M]

"Ready" means the target content is visible: project cards, `.react-flow__node`, or no `[aria-busy]` left. "Skel" is when the `Loading` skeleton (`web/src/ui.tsx:63`) first appeared.

### 1× CPU
| Page | FCP | Skel | LCP | Ready (TTI proxy) | CLS | TBT | max long task |
|---|---|---|---|---|---|---|---|
| Projects (34) | 112 | 135 | **784** | 965 | 0.0035 | 0 | 0 |
| Flow demo-penjualan | 120 | 146 | 424 | 1 022 | **0.0205** | 2 | 52 |
| Flow big-200000 | 124 | 148 | **1 120** | 1 497 | **0.0205** | 0 | 0 |
| Runs demo-penjualan | 120 | 148 | 412 | 435 | 0.0024 | 0 | 0 |
| Discovery demo-rkap | 120 | 155 | 632 | 586 | **0.0154** | 0 | 0 |
| Approvals demo-gudang | 124 | 155 | 472 | 464 | 0.0009 | 0 | 0 |

### 4× CPU throttle
| Page | FCP | Skel | LCP | Ready | CLS | TBT | max long task |
|---|---|---|---|---|---|---|---|
| Projects (34) | 416 | 516 | 1 120 | 1 388 | 0.0035 | 118 | 141 |
| Flow demo-penjualan | 452 | 588 | 820 | 1 200 | 0.0205 | **341** | **247** |
| Flow big-200000 | 456 | 561 | 888 | 1 241 | 0.0205 | **353** | **246** |
| Runs | 440 | 572 | 800 | 921 | 0.0024 | 131 | 139 |
| Discovery | 428 | 559 | 1 108 | 1 054 | 0.0152 | 123 | 135 |
| Approvals | 424 | 565 | 912 | 905 | 0.0009 | 120 | 133 |

Verdict: every page meets the "good" thresholds (LCP < 2.5 s, CLS < 0.1) at both 1× and 4×. With the 01 dataset (big files), Projects LCP was **3.1 s**, which is "needs improvement" and is purely API-bound. On Flow, the gap between LCP and Ready is about 0.4–0.6 s. That gap is the lazy Flow chunk plus a second job+gates fetch plus the node layout.

**INP proxy** [M]: clicking a node to open the inspector took 113 ms at 1× and **339 ms at 4×** (one 103 ms long task). That is "needs improvement" at 4×. Switching back to the Flow tab at 4× produced a **294 ms** long task (React Flow mount plus dagre layout), which would be a poor INP if the user typed or clicked during it. At 1× no interaction exceeded 53 ms.

**CLS sources** [M]: the 0.0199 shift on Flow occurs at data arrival (~490 ms, or ~1.17 s on big), when the skeleton is replaced by the canvas and header banners ("Run terakhir …", gate callouts). The 0.0145 shift on Discovery occurs when the `workbook_map` result arrives. Both values are small, but they are the only shifts.

---

## 2. User journey performance [M unless marked]

| Journey | 1× | 4× | Notes |
|---|---|---|---|
| Open app → projects list | 965 ms (01 dataset: 3.5 s) | 1.39 s | A skeleton shows at ~135 ms, which is good. The whole list waits for `/api/jobs`, so nothing renders progressively. |
| Open project → Flow canvas | 1.0 s (small) / 1.5 s (200k) | 1.2–1.4 s | Job+gates load in `App.tsx:168-171`, then Flow fetches flow/runs/last/spec/nodes (`Flow.tsx:43`). Gates is fetched twice (01). Wide-80 takes 1.5 s (01). |
| Tab switch → Runs | 371 ms | 520 ms | The tab remounts and shows the skeleton again (no cache). |
| Tab switch → Approvals | 359 ms | 421 ms | Same: skeleton flash each time. |
| Tab switch → Discovery | **881 ms** | **1 135 ms** | Sequential `workbook_map` then profile/sample (`Discovery.tsx:34-42`), each re-reading the file server-side. The map is also fetched by `Files.tsx:27` (duplicate per 01). |
| Tab switch → Flow (back) | 99 ms | 718 ms (294 ms long task) | The chunk is cached, but the canvas is re-laid out. |
| Copilot panel open | 64 ms | 434 ms (184 ms long task) | Local state only, no network. LLM turn latency was not measured (no key). |
| Run pipeline, demo (400 rows): click → "running" feedback | 245 ms | 304 ms | After POST, the UI waits for `reload()` (job + **gates**) before showing the running state (`Flow.tsx:346-351`). The button's busy state covers part of the wait. |
| Run pipeline, demo: click → result visible | **1.32 s** | 1.48 s | Run ~0.8 s, then SSE `run_finished` + 250 ms debounce (`App.tsx:176`) + job+gates (~150 ms) + 4 Flow refetches. |
| Run, big-200000: click → running feedback | **860 ms** | 919 ms | The gates call (~340 ms) sits on the feedback path. |
| Run, big-200000: click → result visible | **2.06 s** | 2.24 s | Engine ~1.2 s (01). About 0.6 s is UI-side overhead (debounce + gates + refetch waterfall). |
| Run wide-80 (01) | 8.2 s [M in 01] | – | Engine-bound (DuckDB connect per step). |

### Perceived-performance observations
- **Good:** a skeleton (`Loading`, `ui.tsx:63`, `aria-busy`) appears within ~150 ms on every route, so there is never a blank screen. FCP is ~120 ms. There are no full-screen spinners. Idle pages make no refetches (01).
- **Skeleton flash on every tab switch**: `useAsync` has no cache (`lib.ts:40`, `loading: state.for !== want`), so Runs, Approvals, and Discovery show the skeleton for 300–900 ms even when revisited seconds later.
- **Whole-shell reload after events**: each `run_finished`, `approved`, or `agent_turn` reloads job and gates. The Flow `data.loading && !data.data` guard (`Flow.tsx:270`) avoids a skeleton on refetch (stale-while-revalidate), which is good. The cost is that the result appears late, after the slowest call (gates).
- **Small layout shifts when data arrives** on Flow (header banners) and Discovery (map summary). Reserving height for these would remove them [E].
- **Projects list is all-or-nothing**: it cannot render until every project's gates have been computed server-side.

---

## 3. Business impact (single analyst, local tool) [E]

Assumed day: 15 app opens, 60 tab switches, 40 Flow opens or project switches, 30 runs, 20 Discovery views, 10 copilot opens.

| Item | Per-event wait [M] | Count | Per day |
|---|---|---|---|
| Projects list (realistic files, 01: 3.5 s; here 1.0 s) | 1–3.5 s | 15 | 15–52 s |
| Flow open | 1.0–1.5 s | 40 | 40–60 s |
| Tab-switch skeletons | 0.36–0.9 s | 60 | ~30 s |
| Discovery | 0.6–0.9 s | 20 | ~15 s |
| Run → result (small/big) | 1.3–2.1 s (8 s at 80 steps) | 30 | 40–65 s (up to 4 min with wide specs) |
| **Total** | | | **~2.5–3.5 min/day; up to ~6 min with large or wide projects** |

The total time is modest. The bigger cost is interruption. Waits over ~1 s (Projects with real files, Flow on big projects, runs, wide-spec runs at 8 s) break the edit → run → inspect loop. With 30 iterations a day, 0.6 s of avoidable UI overhead per run plus a 0.25–0.9 s "running" feedback delay makes the tool feel sluggish even though the engine is fast. On low-end laptops (the 4× numbers), Flow interactions produce 250–300 ms jank, which users notice as lag when they click nodes. The projects list grows linearly with project count and file size, so the first screen of the day gets slower as the analyst's workspace grows. That is the main risk to retention.

---

## 4. Prioritized improvement opportunities

| # | Change | Where | Expected gain |
|---|---|---|---|
| 1 | Stop running `rebind` for each project in the list. Cache the gate count keyed on state mtime and file sha, or store it at write time. | `src/moyung_flow/api.py:285-286`, `src/moyung_flow/host.py:71-77` | Projects LCP drops from 1–3.1 s to ~0.25 s [E]. Removes linear growth. |
| 2 | Show "running" optimistically right after the POST, without waiting for `reload()` (job+gates). | `web/src/pages/Flow.tsx:346-351` | Run feedback drops from 245–860 ms to under 100 ms [E]. |
| 3 | Remove the duplicate job+gates fetch on Flow open, and fetch gates lazily or in parallel with the Flow data. | `web/src/App.tsx:168-171`, `web/src/pages/Flow.tsx:43` | −100 to −400 ms per Flow open (01 measured gates ×2). |
| 4 | Cut post-run latency: drop or shorten the 250 ms debounce for `run_finished`, and include the run report in the SSE payload so the 4 Flow refetches are not needed. | `web/src/App.tsx:173-178` | −0.3 to −0.6 s per run [E]. |
| 5 | Add a stale-while-revalidate cache to `useAsync`, keyed by job+endpoint, so returning to a tab shows cached data. | `web/src/lib.ts:~25-40` | Tab-switch skeletons drop from 360–880 ms to ~0 ms perceived [E]. |
| 6 | Discovery: dedupe `workbook_map` (page plus `Files.tsx`) and cache profile/map server-side by file sha. | `web/src/pages/Discovery.tsx:34-42`, `web/src/components/discovery/Files.tsx:27`, `src/moyung_flow/host.py:123` | Discovery drops from 0.88 s to ~0.3 s [E]. |
| 7 | Memoize the dagre layout across remounts (by graph hash), and keep FlowPage mounted or hidden while on other tabs. | `web/src/pages/Flow.tsx` (layout + `ReactFlow` mount) | Removes the 294 ms long task at 4× on return to Flow, and the 247 ms on load [M→E]. |
| 8 | Reserve space for the header banners and Discovery summary. | `web/src/pages/Flow.tsx:230-265`, `Discovery.tsx` | CLS drops from 0.02 to ~0 [E]. |
| 9 | Engine: reuse a DuckDB connection for parse/bind (upstream `moyung/nodes/sqlexpr.py:197`, `nodes/base.py:296`). | upstream | wide-80 run drops from 8.2 s to ~2 s (01 [E]). |
| 10 | Add lightweight RUM: `web-vitals` or PerformanceObserver logging to a local `/api/telemetry`, or the console in dev. | `web/src/main.tsx` | Visibility into real workspace sizes. |
