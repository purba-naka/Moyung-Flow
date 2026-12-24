# Moyung Flow design system

Moyung Flow is a desktop-first workspace for building, checking and running data pipelines on
spreadsheets. This document describes the visual language and the component rules that the frontend
(`web/`) follows. Values live in `web/src/tokens.css`; Tailwind utilities are mapped to them in
`web/src/index.css`. Change a token there and every page follows.

> Useless by name. Useful by design. The interface stays quiet so the data can speak.

## 1. The idea: paper and ink

The product works on spreadsheets, so it looks like a well-kept ledger: soft sheets of paper on a
desk, fine lines between rows, ink.

1. **Data first.** Tables, the canvas and row counts get the space. Navigation recedes.
2. **Data and operations look different.** A table is a sheet. An operation is a stamp on the line.
   A check is a note under the table it tests. An output is a tag.
3. **Ink acts, blue points.** The main button is solid ink. Blue means selection, link or focus.
4. **Red is for the cause.** Only what failed is red. What it held back is neutral and says why.
5. **Never colour alone.** Every state has an icon or a word as well.
6. **Say what is real.** Only numbers a run reported are shown, and they are right from the first
   frame (nothing counts up). What was not recorded stays empty or says so.
7. **Calm motion.** Things ease in, unfold and slide away in about a fifth of a second; no decorative loops, `prefers-reduced-motion` honoured.

Avoid: cards inside cards, rows of equal metric tiles, pills for metadata, uppercase labels, coloured
edge stripes, gradients, glows, and cream-with-serif "paper" cliches. The greys are only slightly warm.

## 2. Colour

Light is the default for new users; dark is equally supported. The choice is stored in
`localStorage['mf-theme']` and applied before first paint by the inline script in `web/index.html`.

| Role | Token | Light | Dark |
|---|---|---|---|
| Desk | `--canvas`, `--sidebar` | `#EFEFEB` | `#141413` |
| Paper | `--surface` | `#FCFCFA` | `#1D1D1B` |
| Raised | `--raised` | `#F0F0EC` | `#292926` |
| Line between rows | `--border` | `#E6E6E0` | `#2E2E2B` |
| Strong line | `--border-strong` | `#CFCFC7` | `#45453F` |
| Control border | `--control-border` | `#85857C` | `#7D7D74` |
| Text | `--t1` / `--t2` / `--t3` | `#1A1A18` / `#45453F` / `#61615A` | `#ECEBE6` / `#C0BFB8` / `#9F9E95` |
| Ink fill (main button, written output) | `--primary-fill` | `#1A1A18` | `#ECEBE6` |
| Blue (selection, link, focus) | `--primary`, `--link` | `#2438C9` | `#8CA6FF` |
| Success | `--success` | `#1F6B3A` | `#6CC08B` |
| Warning | `--warning` | `#855000` | `#E0AE54` |
| Failure | `--error` | `#B3261E` | `#F2837A` |
| Co-pilot | `--agent` | `#0B6670` | `#5DBFC4` |

In Tailwind, `bg-primary` is the **ink fill** and `text-link` is the blue.

Rules: no raw hex in components. Text meets 4.5:1 on desk, paper and raised in both themes
(`e2e/a11y-audit.spec.ts` checks every page, compositing translucent layers).

## 3. Typography

One family, IBM Plex, bundled locally (`fonts.css`, 80 KB of an 88 KB budget).

| Face | Used for |
|---|---|
| Plex Sans (variable) | everything, including data rows; numbers use `tabular-nums` so digits line up |
| Plex Sans Condensed 500 (`font-narrow`) | column names and rules in tight places |
| Plex Mono 400 (`font-mono`) | code only: rules, JSON, raw output, and the fields where they are typed |

| Utility | Size | Use |
|---|---|---|
| `text-caption`, `text-xs` | 13 | metadata, table headers |
| `text-body` | 14 | body, data |
| `text-sm` | 15 | emphasis |
| `text-title` | 17 | panel titles, figures |
| `text-xl` / `text-2xl` | 20 / 24 | title of a run / page title, leading figure |

Sizes are for a laptop. They are written in rem, and the size of `html` is the scale of the whole
interface (`tokens.css`): 16px, 17px from 1800px of window width, 18.5px from 2300px. Never write a text,
control or column size in px; a script that needs one multiplies by `uiScale()` (`uiStyle.ts`). Only the
canvas nodes stay in px: there the zoom does it, and the opening zoom follows `uiScale()`.

Nothing is smaller than 13px. Hierarchy comes from size and weight, never capitals. Copy is
Indonesian, sentence case. Truncated values keep the full text in `title` or a detail view.

## 4. Spacing, geometry, density

4px scale (`--s1`…`--s6`). A sheet has a soft shadow (`--shadow-card`); menus and dialogs a deeper one
(`--shadow-pop`).

**Global density** (Pengaturan → Tampilan, `localStorage['mf-density']`, `html[data-density]`):

| Mode | `--control-h` | `--row-h` |
|---|---|---|
| Ringkas | 28px | 28px |
| Standar | 32px | 32px |
| Lega | 36px | 40px |

Buttons with `size="md"` / `icon-md` and the data grid follow these. The canvas detail toggle is
separate (`flow-density`).

**Shape.** Radius grows with the size of the thing: marks 5, controls 8, sheets 12, dialogs 16 (`--r-*`).

* A block of content is a **sheet** (`paper` in `index.css`): surface colour, round corners, a soft shadow and no
  drawn border. The desk colour runs through the rail and the top line, so only content stands out.
* Something that says something is a sheet with a tint (`note-warning`, `note-error`, `note-success`,
  `note-agent`). No coloured stripe along an edge.
* Lines are for rows inside a sheet, one step lighter than before. A title row and its first row share no line.
* Text fields keep a clear border (3:1): that is how people find where to type.
* Hover and pressed shades are translucent ink (`--accent`), so they show on the desk and on a sheet alike.

**Movement.** `--ease` (160 ms) for a control, `--move` (240 ms) for what moves or unfolds; both slow down gently.
CSS only.

* `page-in`: a page or tab body fades in and rises 6px. `fold` and `<details>` unfold to their own height.
  `panel-in` and `panel-out`: a side panel slides; the page gets its room back at once, and the panel is inert on
  its way out (`useLeaving`).
* A card that is open when a page opens is simply there; only a later change unfolds.
* Skeletons wait 140 ms, so an answer that comes at once does not flash.
* `prefers-reduced-motion` stops all of it: things go straight to their end state.

## 5. Layout

```
Rail         | Top line       project · spec version · last run            page actions
Data         +--------------------------------------------------------------------------
Susun dan    | workspace                                                   [right panel]
  jalankan   |
Kirim        | Alur: the panel under the canvas (Data | Eksekusi | Persetujuan)
```

* **Rail** (`components/shell/Rail.tsx`): the five project pages as words, grouped by stage of work,
  184px wide with 36px lines of 15px text (all scaled as in section 3).
  Collapses to icons, starts collapsed under 1100px, and remembers the choice.
* **Top line** (`TopLine.tsx`): part of the layout, never floating. A page puts its actions there with
  `<TopActions>` (`shell/slot.ts`).
* **Two kinds of page.** A page to read (Proyek, Pengetahuan, Otomasi, Pengaturan) scrolls as a whole, with a
  second column on the right from 1200px of page width, so no monitor shows an empty strip. A page to look
  through (Alur, Eksplorasi, Hasil) fills the window and its table or canvas scrolls.
* **Runs and decisions are not pages.** They are tabs of the panel under the canvas, next to the pipeline they
  are about. The addresses `#/<job>/runs` and `/approvals` still work and open that tab (`DOCK_TABS`, `pageOf`
  in `route.ts`).
* **Side panels** (`SideBar`): on the right, only while something is selected. Resizable (drag, arrow keys,
  double-click resets); the width is remembered.
* **Low panels.** `.dock` (under the canvas) and `.side` (right) in `index.css` lower the controls and rows and
  set 13px text from 48rem of window width. On phones both keep the normal sizes and 44px targets.
* Below 768px the rail becomes a scrollable row of pages and panels become drawers.

## 6. Components (where they live)

| Area | Components |
|---|---|
| Primitives (`components/ui`) | Button (`default` ink, `outline`, `secondary`, `ghost`, `link`, `destructive`, `blocked`), Badge, Input, Textarea, Checkbox, Tabs, Dialog, AlertDialog, Popover, Tooltip, Command, Kbd, Table |
| Shared blocks | `ui.tsx`: Field, NativeSelect, Callout, Empty, ErrorBox, Loading, Status, MetaLine, PanelHeader, Toaster. On its own, to stay out of the main bundle: `TabRow` |
| Shell (`components/shell`) | Rail, PageRow (phones), TopLine, ProjectSwitcher, TopActions |
| Alur, canvas | `FlowNode/`, `FlowEdge`, `flow/CanvasBar`, `flow/NodeSearch`, `flow/StepList`, `flow/EmptyPipeline`, `flow/fitView`, `flow/JsonEditor` |
| Alur, draft | `draft.ts` (pure edits of the spec), `flow/useDraft` (undo, redo, kept in the browser), `flow/useDraftCanvas`, `flow/DraftRows`, server: `drafts.py` |
| Alur, right panel | `inspector/Inspector`, `flow/NameTitle`, `flow/StepEditor` (fields per operation: `stepFields.ts`, controls: `fields.tsx`), `flow/Prop`, `condition.ts` |
| Alur, panel under the canvas | `flow/DataDock`, `flow/DockBar`, `flow/DockList`, `flow/DockGrid` |
| Eksekusi (tab) | `flow/RunsTab`, `flow/RunLines` (model: `runLedger.ts`), `runs/runParts`, `runs/RunLog` |
| Proyek | `pages/Projects.tsx` |
| Persetujuan (tab) | `flow/ApprovalsTab`, `approvals/Decision`, `approvals/reviews`, `approvals/SpecEvidence`, `approvals/ResultRows` (model: `specChanges.ts`, wording: `plainSpec.ts`) |
| Eksplorasi | `pages/Discovery.tsx`, `explore/TableExplorer` (shared with Hasil), `explore/SourceGrid`, `explore/ColumnShape`, `explore/ColumnPanel`, `explore/RepairNotice`, `explore/FileDetails` (model: `columnFacts.ts`) |
| Pengetahuan | `pages/Knowledge.tsx`, `knowledge/Rows`, `knowledge/Questions` |
| Hasil | `pages/Load.tsx`, `load/OutputCards`, `load/OutputRows`, `load/Held`, `load/Numbers`, `load/SendPanel`, `load/TargetForm`, `load/MlPanel` (models: `sendModel.ts`, `mlColumns.ts`) |
| Otomasi, Pengaturan | `pages/Automation.tsx` (model: `watchModel.ts`), `pages/Settings.tsx`, `settings/Connections`, `diagnostics/Diagnostics` |
| Data | `discovery/DataGrid` (`dense` for low panels), `discovery/MapView`, `discovery/Files` |

Labels and status words are centralised in `web/src/labels.ts` and `components/approvals/model.ts`.
Pills (`Badge`) are for status only; versions, hashes, dates and sizes are plain text.

moyung answers in English, for agents. Where a person reads it, a small module turns the sentences it is known to
write into Indonesian: `gates.ts`, `drift.ts`, `sendModel.ts`, `mlColumns.ts`, `watchModel.ts`, `plainSpec.ts`.
A sentence none of them knows is shown as it came, never hidden or guessed at.

## 7. States

| State | Treatment |
|---|---|
| Hover | `bg-raised` |
| Focus | 2px blue ring, never removed |
| Current / selected | a sheet in the rail, a tinted rounded row in lists and tabs, blue outline on the canvas |
| Disabled | 45% opacity, `cursor-not-allowed` |
| Blocked | `variant="blocked"`: amber outline and lock; the click opens the Persetujuan tab |
| Loading | `role=status`, stable dimensions; refreshes keep old content |
| Empty | what the section is, why it is empty, one next action |
| Error | `ErrorBox` with message and "Coba lagi" |
| Co-pilot stopped | "LLM gagal dipanggil" only when the call failed; otherwise "Belum selesai" with the reason |

Status words: **Berhasil**, **Berhasil sebagian**, **Gagal**, **Dilewati**, **Menunggu persetujuan**,
**Belum dijalankan**.

## 8. The canvas (Alur)

| Item | Drawn as |
|---|---|
| Source | a sheet with a tab under it naming the file role |
| Step | a small rounded stamp on the line (icon, operation, rule, rows changed) and the sheet it makes |
| Check | a line under the table it tests; a failed one says why |
| Output, load | a tag: solid ink once written, dashed until then, struck through when skipped |

* A sheet shows its name, first three columns with `abc` / `123` / `tgl` marks, rows and columns.
  Before a run it is dashed. Success needs no icon.
* `flowLayout.ts` owns every size and puts it on `data.size`; row heights in `flow.css` must add up to
  the same numbers. Every node takes its line 15px from the top, so neighbours join in a straight line.
* A check is a React Flow child of its table (it moves with it). Its edge exists for lineage but is
  hidden.
* A join or union claims no row change: its reported rows in are the *sum* of its inputs.
* The canvas opens at 85% or more, so text stays readable; long pipelines run off the edge. "Muat
  semua" shows everything. Zoomed out, a node is never an empty box: below 80% names grow and all else
  stays; below 45% (55% in light mode) the columns give way to a large name and row count.
* The user's view is left alone, apart from the smallest pan that keeps the selected node visible.
* A version that waits for approval is marked on the canvas itself: new and changed nodes say so, against the
  version approved last. There is no second, smaller drawing of the same change.

**Editing is a draft.** Every change on the canvas or in the right panel is local until it is saved as a new
version. It can be undone, survives a reload, and shows rows computed for looking ("Pratinjau, belum
dijalankan"). When someone else saved a version meanwhile, saving is refused, never overwritten.

**The right panel** says what a node is and lets it be changed, in as few lines as that takes.

* The name is the heading and is edited in place. Under it one line: the operation and its rows.
* A label of one to three words stands beside its control (`flow/Prop`), above it when the control is made of
  parts. The explanation waits behind an icon; on phones, which have no hover, it is plain text.
* A node without a form (source, check, load) says what it does in a sentence, not in JSON.
* An operation this app has no form for falls back to its raw settings.

**The panel under the canvas** has up to three tabs on one line, and that line stays when it is closed.

* **Data** follows the selection: rows, columns, statistics. Rows of sources and steps are recomputed from the
  last run (`GET /api/jobs/{id}/tables/{name}/sample`) and labelled so; the server refuses when a source file
  changed or the row count does not match.
* **Eksekusi** and **Persetujuan** (sections 9 and 11). Persetujuan is there only while something waits.
* A tab puts its summary on the tab line (`DockBar`), so the first row under it is already content.
* A click on the canvas shows the data of that node; a click on a name in the panel points at the node and stays
  on the tab.

## 9. The ledger (Eksekusi)

A run is an account of rows: read, processed, written. The list on the left picks the run. Each line says what
was done to a table, how many rows came out and what changed, with a bar on one shared scale: solid for kept,
hatched for dropped, outlined for added. A failed run lists the step it stopped at and what never ran. Older runs use the same ledger from what the history kept, and say what differs from the latest run.

**Quiet by default.** The tab opens on what someone needs to decide: the outcome and one line of facts on the tab
line, then the ledger. What went wrong is always written out, with its fix when there is one; what went right is
a mark. **Rincian** adds the rest and is remembered: rows in, time, passed checks with their rule, hashes, the
raw log.

* No fact is written twice. Rows in equal the line above, so they are a detail.
* Number and word together ("2 output ditulis"), no label column; "1 dari 2" only when they differ.
* Groups are told apart by a gap and one soft line, not by headings.
* Rules are in everyday words (`plainSpec.ts`), never `row_count ≥ 20`.

Behind it: NN/g heuristic 8 and progressive disclosure, Linear's 2026 refresh (not everything carries equal
weight), "Designing Tables to be Read" (A List Apart), "Labels are a last resort" (Refactoring UI), Primer's
and Carbon's data tables.

## 10. The index (Proyek)

The home page answers one question first: what needs me? Every project appears once, under **Perlu
Anda**, **Beres** or **Belum dijalankan**. A row shows the actual files in and outputs written, not
counts of them. Each need (a failed run, a failed check, a waiting decision) is a line under the
project with a link to the page where it is dealt with. There are no metric tiles.

## 11. The decisions (Persetujuan)

Nobody can approve what they cannot see, so the evidence is on the screen with the button, and the canvas above
marks what is new. Decisions are listed in working order: what holds the run, questions, the run, the load.
**One is shown at a time**, the first unless another is picked. Answering brings up the next and moves the focus
there, so there is one main button on the screen.

* A title asks for something ("Setujui pipeline v3?"), one line beside it says what it is about, and the answers
  stand on the same row. That row stays in place while the evidence scrolls.
* **Setujui dan jalankan** is the main answer only when this decision is the last thing that holds the run;
  **Setujui saja** stands beside it. Otherwise approving never starts anything.
* Each change is a sentence anyone can read (`plainSpec.ts`). A changed setting also shows its old value.
  **Rincian** adds the name and the rule exactly as written in the spec, with every setting; no change may be
  hidden.
  A new step type needs a sentence there; until then it falls back to its technical name.
* A changed part is a link to its node on the canvas.
* **Lihat hasilnya** computes a few rows of what the waiting version makes (`drafts.py`, a temporary folder),
  only when asked. Seeing the result says more than any description of it.
* Ways to look closer stand under the evidence, away from the answers.
* What an approver needs in the first seconds: what is asked, what changed since the last yes, what waits for
  it, what happens after. Everything else is one click away (UX Signal Studio, "Design for the approver who has
  four seconds"; agentconsent.dev, "Action preview"; NN/g heuristic 8).
* **Minta perbaikan** is the other answer: the note goes to the Co-pilot as a draft the person sends.
  It approves nothing and is not recorded, because the server can only record approvals.
* Say a thing once. Risk is mentioned only when high; its effects are in the confirmation.
* Two gates on the same version show the changes once; the second refers to the first.
* Who approved the version before is under **Rincian**; there is no list of past approvals.

## 12. The file (Eksplorasi)

Two questions: was this file read correctly, and what is in it. The answer is one line under the file name;
the rows follow at once. There are no tabs.

* **Verdict**: "Tidak ada yang perlu dicek", or each problem as a link to the rows it is about. Problems also
  mark their column.
* **Table** (`explore/SourceGrid`, TanStack Table): a heading shows type, name, the shape of the column and how
  much is empty. Few columns share a wide screen; many keep their width and scroll. Columns can be resized,
  kept on the left and hidden. Row numbers are the real ones, also in a filtered view.
* **Column panel** (`explore/ColumnPanel`): opened by a heading. Every bar and value can be clicked to see its
  rows; the active filter is named above the table and has one button to undo it.
* **Workbooks** open on the first table found; sheet and table are chosen by name, never typed.
* **Misread CSV** (`explore/RepairNotice`, server: `repair.py`): title rows read as headings, and numbers read
  as text. The notice shows the corrected table from the real engine, every row it drops and every value it
  empties. Accepting it makes a spec version that waits for approval; the file is not touched. When a file
  does not settle how its numbers are written ("1.250"), nothing is offered.
* **Rincian** holds what only a pipeline author needs (delimiter, source JSON, workbook map).

## 13. The briefing (Pengetahuan)

What a new colleague would need to be told, on one page: **Tentang proyek**, **Istilah**, **Aturan**, **Hasil yang
diharapkan**. The co-pilot gets all of it with every message (`notes.py`), rules first, up to 6,000 characters;
the page shows the very text and says how many entries did not fit.

* **It saves itself** (`knowledge/Rows`). Leaving a field saves it; the bar at the bottom says so and offers
  Urungkan. A row that is incomplete or double stays on the page with the reason. The version saved before
  stands until the row is right: a mistake in one row never removes a saved entry.
* **Questions from the data** (`knowledge/Questions`, server: `questions.py`): codes, short column names, vague
  columns and zeros found by plain rules, three at a time. An answer becomes a term or a rule. Skipped
  questions stay away in this browser.
* Examples in empty fields start with "Contoh:" and sit in a visible frame, so they are not taken for content.

## 14. The results (Hasil)

What the last run wrote, and where it goes from there. The page was called "Muat & ML"; the address is still
`/load`. One card per output says its size and where it stands: saved as a file, not sent yet, sent, held back
by a check, or not made yet. The chosen one is shown below.

* **Isi** is the same table as Eksplorasi (`explore/TableExplorer`): verdict, rows, column panel.
* **Periksa angka** puts the sum of each number column next to its source, and the steps in plain words with the
  rows they removed beside it. A difference is a fact to compare with those steps, not an error.
* **Kirim ke database** (`load/SendPanel`, `sendModel.ts`, server: `sending.py`, `warehouse.py`). What is in the way
  comes first, and nothing else until it is solved. Then the address and one main button, **Kirim sekarang**: only
  a click sends, never a finished run, a watched folder or the co-pilot. Replacing a table is asked once more with
  its full address. While it is on its way one line says what is happening; the result is recorded by itself.
* **SQL by hand** stays for platforms without a login, and as **Buat SQL saja** for the others: three steps, one open
  at a time. The SQL and the address are kept in this browser, because the server does not keep them; opening the
  page again continues where the work stopped.
* A platform never tried with a real account says so next to the button (`proven` in `warehouse.py`).
* The engine's plan and refusals are English text. `sendModel.ts` and `mlColumns.ts` turn the known sentences into
  Indonesian and show an unknown one as it came, so nothing is hidden when moyung changes.
* **Siapkan untuk ML** gives each column one advice and its reason, then writes the request for the co-pilot as a
  draft. Nothing is sent or trained from here.

## 15. The folder (Otomasi)

First whether the folder is really being watched, then every file that was found and what became of it.

* **Watching** says the folder, which source a new file replaces, how often it is checked and how many files are
  there. A folder that was moved or a drive that is gone is an error (`GET /watch/folder`); before, every check
  just found nothing.
* **The form** asks in kinds of files (Excel, CSV), not extensions, and offers the sources the pipeline has.
* **The list** (`watchModel.ts`) is history told in the present: only the newest file that still waits for the
  person has a button, and a file replaced by a newer one says so.

## 16. The settings (Pengaturan)

* **What is wrong comes first**, with the very `.env` lines that solve it (`config_fix` in `config.py`), where to
  write them and a copy button. A key is named, never shown and never guessed.
* **Tampilan** is the only part that can be changed here; it works at once, in this browser. The choices are real
  radio buttons.
* **Database tujuan** (`settings/Connections`): whether each platform has a login, a test that only looks, and for one
  that is not set up the lines of `.env` still missing. A token is set or not, never shown.
* Everything else says its value in words, with the exact variable beside it. The backend's names for tools and
  sub-agents are translated; an unknown one shows as it is.
* Server performance numbers are read only when that part is opened.

## 17. Interaction and keyboard

| Key | Action | Scope |
|---|---|---|
| Ctrl/Cmd+K | project switcher | global |
| `/` | Cari node | Alur |
| `V` | Validasi | Alur |
| `R` | Jalankan (only without blockers) | Alur |
| `F`, `+`, `-` | show everything, zoom in, zoom out | Alur |
| Ctrl/Cmd+Z, Ctrl/Cmd+Y, Delete | undo and redo in the draft, remove the selected step | Alur |
| Arrow keys, Enter, Esc | lists, search results, data grid cells | contextual |

Single-key shortcuts never fire while typing, with modifiers, or inside dialogs (`useKey`). Dirty forms
(node configuration, JSON editor, Pengetahuan) ask before being discarded.

## 18. Accessibility

Target WCAG 2.2 AA: landmarks, named controls, labelled fields, visible focus, `aria-current` for
navigation, live regions, a list alternative to the canvas (**Daftar langkah**), reduced motion.
`e2e/a11y-audit.spec.ts` checks names, labels, duplicate ids and contrast on every page in both themes
and includes a self-test. Automated checks do not prove compliance; manual screen-reader passes are
still needed.

## 19. Responsive

| Width | Behaviour |
|---|---|
| ≥1100 | rail with words |
| 768–1099 | rail with icons |
| <768 | page row, panels as drawers, Daftar langkah by default, controls at least 44px |

No page may overflow the viewport sideways (`e2e/responsive.spec.ts`), and canvas controls may not
cover each other (`e2e/flow-panel.spec.ts`).
