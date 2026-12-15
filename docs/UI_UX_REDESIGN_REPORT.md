# UI/UX redesign report

Branch `feat/moyung-flow-ui-ux-overhaul`, based on `7eda73c`. Frontend only: no backend, API, spec
format or business-rule changes (`git diff 7eda73c -- src tests pyproject.toml` is empty).
Visual evidence: `.ui-design/shots/gallery.html` and `.ui-design/moyung-flow-screenshots.zip`
(local artefacts, not part of the patch).

## 1. Starting point

* `7eda73c` already had light/dark themes, a two-level header, a left side panel per page, an
  inspector with Co-pilot tab, typography/radius tokens and a strong test suite (673 unit, 82 e2e).
* An uncommitted "glass/map" Projects dashboard and a new `/api/overview` endpoint were found in the
  working tree. They contradict the brief (glassmorphism, hero, decorative map) and were parked,
  unchanged, on branch `wip/projects-dashboard-v2`. The overhaul starts from `7eda73c`.
* Baseline screenshots were captured from a clean worktree of `7eda73c` with the same fixtures.

## 2. Issues found and what changed

| Area | Issue at baseline | Change |
|---|---|---|
| Design system | Blue primary shared with links and selection; decorative gradients/glow (logo, Co-pilot orb, buttons, dashboard aurora); control borders and light-theme edges below 3:1; 12px button text | Brief palette (teal action, blue link/selection) in both themes, verified contrast; gradients and glows removed; radius 4/6/8/10; global density (Ringkas/Standar/Lega); `cn` fixed for custom font sizes (it was dropping button text colours) |
| Wording | Backend enums as labels (`ok`, `partial`, `run`, `belum run`), checkpoint ids as titles | Berhasil / Berhasil sebagian / Gagal / Dilewati / Menunggu persetujuan / Belum dijalankan; "eksekusi" in UI text; decision titles from §22 |
| Flow canvas | All node types shared one card shape; selection teal ring looked like success; lineage only dimmed; no search; no arrow heads; empty pipeline was one sentence; on phones the graph shrank to unreadable | Category geometry; blue selection ring; *hulu/hilir* tags + coloured lineage paths; arrow heads; Cari node (`/`) with keyboard; F / + / − shortcuts; guided empty pipeline that depends on files; **Daftar langkah** list view (default on phones); node toolbar reveals the inspector; dirty-form-safe selection |
| Inspector / panels | Side panel could cover a phone screen entirely | Drawer below 768px with its own remembered state; explicit actions reveal the panel |
| Data Explorer | Sample was a plain table of 20 rows; no indication of scope; workbook map default even for CSV | Data / Struktur / Profil / Kualitas / Usulan dataset; tables open on Data; **DataGrid** (sticky header, row numbers, type marks, sort and search within the sample, NULL shown as *kosong*, cell detail + copy, arrow keys); real backend sampling strategies (awal+akhir, awal, akhir, acak, duplikat, kosong pada kolom, kondisi) up to 200 rows; scope always stated; **Kualitas** findings derived from the full profile only |
| Execution | Failure listed issues without guidance; older runs had no comparison | Diagnosis: "Eksekusi gagal", real impact, where it failed, **Buka node** (opens Alur on that node), **Lihat log**; comparison of an older run with the latest from history lines with "tidak tercatat" for missing values; KPI strip auto-fits |
| Approvals | Checkpoint ids as list text and headings; no scope; no statement that approving does not run | Titles, *Mengapa diperlukan*, *Cakupan* (project, version, what it holds, affected data only when the backend names it), effects, risk, collapsible *Detail teknis*; action bar says approval does not run the pipeline (or SQL); mobile action bar fixed |
| Projects | Hero + animated counters; no search/filter; ID-first rows; wide table on phones | Compact header, 5-metric strip (two of them filter), search over name/ID/filenames, filters, sorting, no-results state, name-first rows, phone cards, §17 empty state, ID suggested from the title |
| Co-pilot | Gradient chrome; no hint when the model is misconfigured | Flat AI accent; configuration problem shown with the backend message and a link to Pengaturan; "membahas node X" context |
| Muat & ML | Started on warehouse even with nothing to load | **Hasil data** tab (written and skipped outputs of the last run); warehouse tab first when a load decision, plan or record exists; empty state links to Alur |
| Otomasi / Pengetahuan / Pengaturan | Rules dense; ids as labels; settings mixed editable and read-only | *Cara kerja* in three plain steps, technical rules collapsible, "Eksekusi otomatis: tidak pernah"; knowledge sections show their purpose, read-only marked, unload warning when dirty; settings grouped with editable vs env-controlled marked |
| Responsive | Project pages unreachable below 768px; long project ids pushed the header 45px off-screen; tab rows clipped | Second-row project nav, switcher truncates, tab rows scroll, drawers, card lists |

## 3. New and changed components

New: `flow/NodeSearch`, `flow/StepList`, `flow/EmptyPipeline`, `discovery/DataGrid`,
`discovery/Quality`, `load/OutputsPanel`, run `Compare` (in `pages/Runs.tsx`), `BrandMark` (in
`App.tsx`), `useNarrow` and `suggestId` (in `lib.ts`), `useDensity` (in `theme.ts`),
`lineageSplit`, `issueNodeId`, `compareRuns`, `parseSample`, `qualityFindings`.
Reworked: tokens, Button, SideBar, FlowNode, FlowEdge, flow.css, Discovery, Runs, NoticePanel,
Approvals, Projects, Load, Automation, Knowledge, Settings, Copilot empty state, WorkflowBar.
No new dependencies.

## 4. Business rules kept

* Execution still starts only from a person pressing Jalankan; Co-pilot and folder monitoring only
  request runs (copy states it on Approvals, Otomasi and Co-pilot).
* Blocked runs remain blocked; the blocked button explains and leads to Persetujuan.
* High-risk approvals keep the confirmation dialog. Approval and execution are separate steps
  (e2e `hitl`, `user-journeys`).
* Nothing is fabricated: data grid samples, quality findings, outputs, comparisons and diagnoses come
  from backend responses; missing values are labelled.

## 5. Tests

| Suite | Total | Passed | Failed | Skipped | Existing failures | New failures | Notes |
|---|---|---|---|---|---|---|---|
| Unit and component (Vitest) | 698 | 698 | 0 | 0 | 0 | 0 | baseline 673; +25 new tests |
| Playwright e2e | 88 | 87 | 0 | 1 | 0 | 0 | baseline 82; +5 (responsive ×2, a11y audit ×3); the skipped spec is the screenshot capture (`SHOTS` unset) |
| Playwright perf (`playwright.perf.config.ts`) | 7 | 7 | 0 | 0 | 0 | 0 | request-count budgets and vitals budgets |
| Backend (pytest) | 578 | 561 | 0 | 17 | 0 | 0 | unchanged backend; run for completeness |
| Lint (oxlint) | – | – | 0 errors | – | 7 warnings | 0 | same 7 warnings as baseline |
| TypeScript / build | – | ok | – | – | – | – | `npm run build` |

Assertions changed only where wording or structure changed intentionally (status words, "eksekusi",
tab names, decision titles, button names). Known flake (pre-existing, documented): *Runs paging*
under full-suite load.

## 6. Accessibility

* `e2e/a11y-audit.spec.ts`: names of all interactive controls, labels of all fields, duplicate ids, and
  text contrast (with composited tints) on 9 pages × 2 themes: **0 findings**. A self-test injects a
  nameless button, an unlabeled field, low contrast and a low-contrast tint and asserts all are found.
* Keyboard: node search, data grid, step list, dialogs and shortcuts are keyboard operable; focus ring
  kept; dirty forms protected.
* Not done: manual screen-reader pass (NVDA/VoiceOver), browser zoom 200% sweep, axe-core (not added
  to avoid a new dependency).

## 7. Performance

Measured with the repository perf suite, same machine, n=3, medians:

| Metric | 7eda73c | After | Change |
|---|---|---|---|
| Flow page ready | 973 ms | 1022 ms | +49 ms (+5%) |
| Flow LCP | 456 ms | 464 ms | +8 ms |
| Flow long tasks | 0 ms | 0 ms | – |
| Projects ready | 180 ms | 171 ms | −9 ms |
| Projects LCP | 120 ms | 196 ms | +76 ms (larger first paint: metric strip + table) |
| JS+CSS bundle, gzip | 410 KB | 423 KB | +13 KB (+3%) |

Request-count budgets (one `/api/jobs`, no polling, single reload after a run) all pass. Memoisation,
node/edge identity caches, virtualisation and semantic zoom are unchanged; search indexes the laid-out
nodes once per graph. Not measured: 250/500-node graphs in the browser and memory over time; the perf
suite has no large-graph fixture.

## 8. Remaining limitations

* Data grid: no column resizing or hiding.
* Execution: timeline rows do not navigate to nodes; history has no search/filter.
* Node toolbar can be clipped at the canvas edge on 1024px screens.
* Screenshots cover 12 states × 6 viewports × 2 themes after (2 viewports before), not all 30 states of
  §37: failure, validation-failure, JSON editor, AI proposal and disconnected-server states were not
  captured as images (they are covered by e2e tests).
* Final logo not approved; `BrandMark` is the single place to replace it.
* Heuristic scores in Lampiran C were not re-rated by independent reviewers.

## 9. Recommendations

1. Add a large-graph perf fixture (250/500 nodes) and a memory check to `e2e-perf`.
2. Add column resize/visibility to `DataGrid` and timeline → node navigation.
3. Run a moderated session with one analyst and one reviewer on Journeys 1 and 4.
4. Consider `@axe-core/playwright` if a dev dependency is acceptable.
