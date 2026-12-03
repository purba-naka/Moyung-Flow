# Wave 3 rendering measurements (before = HEAD e99d6c2, after = working tree)

## Setup
- Both builds were built with `vite build --outDir` under `%TEMP%` (`mf_before_dist`, `mf_after_dist`). `before` came from `git archive HEAD web` with a junction to `web/node_modules`. `web/dist` and the repo were not touched.
- One backend (working-tree API, temp `MOYUNG_FLOW_HOME`, port 8791). `vite preview` on 5192 (before) and 5193 (after), both with `MOYUNG_FLOW_API=http://127.0.0.1:8791`.
- Data: `seed_demo.py` (3 projects), `pf-big` (81 nodes: 40 chained/forked filters, 39 outputs, 200-row CSV), `pf-small`, and 28 `pf-pNN` projects. That makes 33 projects, 31 of them with one run. The pf-* gates were approved before their runs.
- Playwright and Edge, headless, 1440x900, a fresh context per run, 5 runs per cell. CDP `setCPUThrottlingRate` 4 and 1. All values are medians, with the range in brackets. Scripts: `loadtest/measure_w3.mjs`, `probe.mjs`, `lcp.mjs`. Raw data: `loadtest/w3_raw.json`.
- Caveat: this is one machine, with an in-process local backend, so network is ~0. The measured numbers are the 4x column. The 1x column is a sanity check.

## Results (pf-big, 81 nodes)
| Metric | before 4x | after 4x | before 1x | after 1x |
|---|---|---|---|---|
| Flow cold open, time to first node painted (ms) | 1574 [1490-1838] | 1293 [1192-1488] | 555 [539-582] | 311 [309-336] |
| Long-task total during cold open (ms) | 1125 | 1004 | 71 | 72 |
| API requests during open (2.5 s) | 10 (`/jobs/{id}` x2, `/gates` x2) | 8 (`/jobs/{id}` x0, `/gates` x0, replaced by `/view`) | 10 | 8 |
| Node click -> inspector painted (ms) | 298 [108-348] | 157 [134-169] | 34.5 [31-36] | 26.6 [26-27] |
| Node click, max long task (ms) | 202 [84-249] | 257 [234-282] | 0 | 0 |
| Flow->Runs->Flow return, time (ms) | 1755 [669-1986] | 610 [463-853] | 186 [177-234] | 82 [81-90] |
| Return, max long task (ms) | 845 [310-921] | 296 [217-411] | 73 | 0 |
| Return, long-task sum (ms) | 1549 | 540 | 142 | 0 |
| Runs tab, first visit (ms, skeleton shown) | 415 | 429 | 344 | 336 |
| Discovery tab, first visit (ms, skeleton shown) | 629 | 637 | 473 | 461 |
| Approvals tab, first visit (ms, skeleton shown) | 416 | 412 | 327 | 329 |
| Runs tab, revisit (ms) / skeleton | 141 / yes | 124 / no | 45 / yes | 19 / no |
| Discovery tab, revisit (ms) / skeleton | 243 / yes | 160 / no | 156 / yes | 23 / no |
| JS heap after Flow, Runs, Discovery, Approvals, Runs, Discovery, GC (MB) | 7.1 | 7.5 | 7.2 | 7.6 |
| DOM nodes after the same tour | 353 | 489 | 353 | 489 |

Run click -> "Berjalan" visible (`demo-penjualan`, 7 nodes, no blocking gate): before 93 ms [72-122] at 4x and 48 ms at 1x. After 33 ms [33-34] at 4x and 10 ms at 1x.

Projects page, 33 projects, 5 runs each:
| | before 4x | after 4x | before 1x | after 1x |
|---|---|---|---|---|
| LCP (ms) | 616 [596-948] | 568 [524-588] | 236 | 236 [228-304] |
| CLS | 0.0035 | 0.0035 | 0.0035 | 0.0035 |

## Verdict against 13-continuous.md targets
| Item | Target | Measured | Verdict |
|---|---|---|---|
| W3-1 request dedup (job+gates) | Flow open 9 -> 6 calls, gates 2 -> 1 | 10 -> 8 calls (more calls than the doc's 9 baseline: includes `/health`, `/events`, `/nodes`). `/jobs/{id}` x2 and `/gates` x2 became `/view` | Partially. The duplicate fetches are gone, but the total is 8, not 6. Open time -280 ms at 4x, -245 ms at 1x. |
| W3-3 optimistic running | < 16 ms | 33 ms at 4x, 10 ms at 1x (was 93 and 48) | Partially. Met at 1x, not at 4x. The earlier 245-860 ms claim was not reproduced even for "before" (93 ms locally), so the gain is smaller than estimated. |
| W3-4 stale-while-revalidate | tab-switch skeleton ~0 | Revisits show no skeleton and take 124 ms at 4x, 19 ms at 1x. First visits still show the skeleton and take the same time as before (412-637 ms at 4x). | Met for revisits. Not applicable to first visits. |
| W3-5 keep-alive + layout memo | return to Flow 294 ms long task -> < 50 ms at 4x | Max long task 845 -> 296 ms on this 81-node project (long-task sum 1549 -> 540 ms); time 1755 -> 610 ms. At 1x the long task is 0. | Partially. About 2.9x better, but still 296 ms at 4x, far over 50 ms. Note the "before" here is worse than the 294 ms in 03 (this run measures the whole tour after clicking). |
| W3-6 node click INP | 339 -> 100-140 ms at 4x, 82 nodes | 298 -> 157 ms | Partially. Click-to-paint is 47% faster, but the 157 ms is above the 100-140 ms target. The max long task rose from 202 to 257 ms (the deferred panel render lands in a bigger task). |
| W3-7 id-maps and lineage | part of W3-6 | not separable | not measured separately |
| W3-10 lazy SwitcherMenu | (bundle size, not timing) | not measured here | out of scope |

## Regressions and notes
- Node click: the longest task at 4x grew (202 -> 257 ms), even though the click paints sooner. With `useDeferredValue`, the heavy work moves after the first paint but is still one large task. The click-to-paint median is the better user-visible number, but input during that task will wait.
- Memory with kept-alive tabs: JS heap +0.4 MB (7.1 -> 7.5 MB) and DOM nodes +38% (353 -> 489) after visiting 4 tabs. Small at this data size. It scales with tab content (large Runs or Knowledge lists), so recheck with big projects.
- First visit to Discovery, Runs and Approvals is unchanged (skeleton, 412-637 ms at 4x). No keep-alive or prefetch helps there. The W3-11 prefetch would be the lever.
- Projects LCP and CLS are unchanged (no W3 item targets them). The 0.0035 CLS is the same before and after.
- The old "294 ms" and "339 ms" baselines were not reproduced on this machine and run. "before" gave 845 ms and 298 ms, so absolute numbers differ and only the before/after ratios are comparable.
- `render_perf.mjs` was fixed to seed the pf-* projects (including approval and a run each). Its measuring part was replaced by `measure_w3.mjs`. Preview servers listen on `::1`, so the script uses `localhost`, not `127.0.0.1`.
