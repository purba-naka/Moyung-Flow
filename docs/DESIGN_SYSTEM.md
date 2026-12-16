# Moyung Flow design system

Moyung Flow is a desktop-first workspace for building, checking and running data pipelines. This
document describes the visual language and the component rules that the frontend (`web/`) follows.
The single source of truth for values is `web/src/tokens.css`; Tailwind utilities are mapped to those
tokens in `web/src/index.css`. Change a token there and every page follows.

> Useless by name. Useful by design. The interface stays quiet so the data can speak.

## 1. Principles

1. **Data first.** Tables, graphs and numbers get the space; chrome is thin (48px header, 44px
   workflow bar) and panels can be collapsed.
2. **One meaning per colour.** Teal = primary action, blue = link/selection/info, green = verified
   success, amber = pending decision or warning, red = failure/danger, violet = AI. Category colours
   identify node types only and never mean "passed".
3. **Never colour alone.** Every status pairs colour with an icon and a word.
4. **Say what is real.** Only values reported by the backend are shown. Missing history values say
   "tidak tercatat"; samples say they are samples; approvals say they do not run anything.
5. **Progressive disclosure.** Plain language first, identifiers and raw values under *Detail teknis*.
6. **Calm motion.** 100–220ms transitions, no decorative loops, `prefers-reduced-motion` honoured.

## 2. Colour

Both themes are first-class. Theme is stored in `localStorage['mf-theme']` and applied before first
paint by an inline script in `web/index.html` (`html[data-theme=light|dark]`).

| Role | Token | Light | Dark |
|---|---|---|---|
| Canvas | `--canvas` | `#F3F5F7` | `#10151B` |
| Surface | `--surface` | `#FFFFFF` | `#171E26` |
| Raised | `--raised` | `#F7F9FA` | `#202A34` |
| Sidebar | `--sidebar` | `#F8FAFB` | `#141B22` |
| Border | `--border` | `#DCE2E7` | `#303B47` |
| Border strong | `--border-strong` | `#BCC7D0` | `#455463` |
| Control border | `--control-border` | `#7F8B96` | `#6C7A87` |
| Edge | `--edge` | `#77838E` | `#728190` |
| Text primary | `--t1` | `#17212B` | `#E8EDF2` |
| Text secondary | `--t2` | `#435263` | `#B7C2CE` |
| Text muted | `--t3` | `#5C6B7A` | `#929FAC` |
| Primary (text/icon/ring) | `--primary` | `#00796B` | `#4BC6B1` |
| Primary fill (buttons) | `--primary-fill` | `#00796B` | `#087565` |
| Primary hover | `--primary-hover` | `#006457` | `#0A8573` |
| Link / selection | `--link` | `#1D5BD8` | `#7AA7FF` |
| Success | `--success` | `#087A50` | `#41C68C` |
| Warning | `--warning` | `#8F5A00` | `#E5B454` |
| Error | `--error` | `#C93642` | `#F17B82` |
| AI accent | `--agent` | `#7048B5` | `#AE95F2` |

Contrast (WCAG formula, verified by script and by `e2e/a11y-audit.spec.ts` on every page in both
themes): all text tokens ≥ 4.5:1 on canvas, surface and raised; white button labels ≥ 4.55:1 on
primary fill and hover; control borders and graph edges ≥ 3:1. Tints (`bg-warning/10` etc.) are
composited in the audit, not skipped.

**Domain tokens.** Node categories: `--cat-source`, `--cat-step`, `--cat-check`, `--cat-output`,
`--cat-load`, `--cat-ml`. Execution states: `--state-ok|failed|blocked|waiting|idle|running`.
Edges: `--edge`, `--edge-strong`, `--edge-failed`. Lineage uses `--link` (blue) so it never collides
with a status.

**Rules.** No raw hex in components (`grep` finds none outside tokens). Decorative gradients, glows
and glass are removed; `--glow-*` tokens are transparent and kept only for compatibility.

## 3. Typography

Inter (interface) and JetBrains Mono (identifiers, numbers, code), bundled locally (`fonts.css`).

| Use | Utility | Size / weight |
|---|---|---|
| Page title | `text-xl font-semibold` | 20 / 600 |
| Section title | `text-lg` / `text-sm font-semibold` | 18 or 14 / 600 |
| Body | `text-body` | 13 / 400 |
| Emphasis, nav | `text-sm`, `text-body font-medium` | 14 / 500 |
| Metadata | `text-caption` | 12 |
| Overline (uppercase only) | `text-micro` + tracking | 11 / 600 |

Numbers use `tabular-nums`. Indonesian copy, sentence case; uppercase only for short overlines.
Truncated values expose the full value through `title` or a detail view (data grid cell detail).

## 4. Spacing, geometry, density

4px scale (`--s1`…`--s6`). Radius: 4 small (`--r-sm`, `rounded-sm`), 6 controls (`--r-control`,
`rounded-md`), 8 panels (`--r-panel`, `rounded-lg`), 10 dialogs (`--r-dialog`, `rounded-xl`).
Shadows only on floating layers (`--shadow-pop`): popovers, menus, dialogs, canvas controls.

**Global density** (Pengaturan → Tampilan, `localStorage['mf-density']`, `html[data-density]`):

| Mode | `--control-h` | `--row-h` |
|---|---|---|
| Ringkas | 28px | 28px |
| Standar | 30px | 32px |
| Lega | 34px | 40px |

Standard buttons (`size="md"`) and the data grid follow these tokens. The pipeline node detail toggle
on the canvas is separate and still stored in `flow-density`.

## 5. Layout

```
Header (48)   brand · project switcher (Ctrl/Cmd+K) · project pages · theme · settings
Workflow bar  project · spec version · last execution · pending decisions · page actions
Body          [side panel, resizable/collapsible] [main workspace]
```

* One side panel per page, on the left, resizable (drag, arrow keys, double-click resets) and
  collapsible to a rail. Width and open state are remembered per page.
* Below 768px the side panel becomes a **drawer** over the workspace (own remembered state, starts
  closed, Escape closes), and the project pages move to a scrollable second header row.
* Explicit actions that need the panel (node toolbar, search result, Co-pilot) reveal it
  (`SideBar openSignal`).

## 6. Components (where they live)

| Area | Components |
|---|---|
| Primitives (`components/ui`) | Button (`default`, `outline`, `secondary`, `ghost`, `link`, `destructive`, `blocked`; sizes `md`, `icon-md`, …), Badge, Input, Textarea, Checkbox, Tabs, Dialog, AlertDialog, Popover, Tooltip, Command, Kbd, Table |
| Shared blocks (`ui.tsx`) | PageHeader, Section, Field, NativeSelect, Callout, Empty, ErrorBox, Loading, Status, Metric, Kpi/KpiStrip (one wrapping line of facts), MetaLine (identifiers and dates as text), Tabs (scrolls when narrow), Toaster |
| Shell | `App.tsx` Nav + BrandMark (replaceable logo) + ProjectSwitcher, `SideBar`, `flow/WorkflowBar` |
| Flow | `FlowNode`, `FlowEdge`, `flow/CanvasBar`, `flow/NodeSearch`, `flow/StepList`, `flow/EmptyPipeline`, `inspector/Inspector`, `flow/JsonEditor` |
| Data | `discovery/DataGrid`, `discovery/Quality`, `ProfileTable`, `discovery/MapView`, `discovery/Files` |
| Operations | `runs/ExecutionTable`, `runs/NoticePanel` (diagnosis), `runs/ChecksTable`, `runs/RunLog`, run comparison in `pages/Runs.tsx`, `approvals/reviews` |
| Output | `load/OutputsPanel`, `load/LoadPanel`, `load/MlPanel` |

Labels and status words are centralised in `web/src/labels.ts` (node/run statuses) and
`components/approvals/model.ts` (decision titles, reasons, effects, risk).

## 7. States

| State | Treatment |
|---|---|
| Hover | `bg-raised` or stronger border, 100–150ms |
| Focus | 2px ring in `--ring`/`--link`, offset 1px; never removed |
| Selected | blue ring (`--link`), independent of status |
| Disabled | 45% opacity, `cursor-not-allowed` |
| Blocked | `variant="blocked"` amber outline + lock icon; click explains and leads to Persetujuan |
| Loading | `role=status` "Memuat…", stable dimensions; refreshes keep old content |
| Empty | what the section is, why it is empty, one next action |
| Error | `ErrorBox` with message and "Coba lagi" |

Status words: **Berhasil**, **Berhasil sebagian**, **Gagal**, **Dilewati**, **Menunggu persetujuan**,
**Belum dijalankan**.

## 8. Pipeline visual language

| Category | Geometry | Accent |
|---|---|---|
| Sumber (source) | square corners (3px), bar on the **left** | `--cat-source` |
| Transformasi (step) | rounded 12px, tinted header | `--cat-step` |
| Validasi (check) | diamond icon tile, dashed body rule | `--cat-check` |
| Keluaran (output) | square corners, bar on the **right** | `--cat-output` |
| Muat / ML | square corners, bar on **top**, round icon | `--cat-load` / `--cat-ml` |

**Outside the canvas.** `KindMark` / `KindLabel` repeat the same geometry and accent at 20px wherever a node,
check or output is listed (Eksekusi, Pemeriksaan, Hasil data, Lineage, Daftar langkah). Do not use coloured
pills for kinds.

**Pills are for status only** (berhasil, gagal, menunggu, risiko). Versions, hashes, dates, sizes, types and
file names are plain text. In a fact line only a problem gets a colour and an icon.

Node anatomy: category overline · relation tag (*hulu*/*hilir* when a node is selected) · status icon
(+word in detailed mode) · name · summary line · issue line · rows in → out · columns and duration.
Only values from the last run are shown; before a first run the footer says *belum ada data run*.

Edges: 1.5px `--edge`, arrow head drawn in `FlowEdge` (recolours with the path), lineage paths 2px
`--link`, unrelated edges dimmed, blocked edges dashed red, waiting edges amber (animated only while
waiting, never in lite mode or with reduced motion). Row labels are opaque chips on the last straight
segment and hide below the semantic-zoom threshold.

Alternatives to the diagram: **Cari node** (`/`), **Daftar langkah** (ordered list; default on phones).

## 9. Interaction and keyboard

| Key | Action | Scope |
|---|---|---|
| Ctrl/Cmd+K | project switcher | global |
| `/` | Cari node | Alur |
| `V` | Validasi | Alur |
| `R` | Jalankan (only without blockers) | Alur |
| `F`, `+`, `-` | fit, zoom in, zoom out | Alur |
| Arrow keys, Enter, Esc | lists, search results, data grid cells | contextual |

Single-key shortcuts never fire while typing, with modifiers, or inside dialogs (`useKey`). Dirty forms
(node configuration, JSON editor, Pengetahuan) ask before being discarded.

## 10. Accessibility

Target WCAG 2.2 AA. Semantic landmarks (`header`, `nav`, `aside`, `main` regions), named controls,
labelled fields, visible focus, `aria-current` for navigation, `role=status`/`alert` live regions,
list alternative to the graph, reduced motion honoured. `e2e/a11y-audit.spec.ts` checks names, labels,
duplicate ids and contrast on every page in both themes and includes a self-test proving it detects
violations. Automated checks do not prove compliance; manual screen-reader passes are still needed.

## 11. Responsive

| Width | Behaviour |
|---|---|
| ≥1280 | full header, side panel open, detailed tables |
| 1024–1279 | same layout, narrower panel; tables scroll inside their container |
| 768–1023 | header tabs scroll; the fact line wraps; panel collapsible |
| <768 | second-row project navigation, side panels as drawers, Daftar langkah default, project cards |

No page may overflow the viewport sideways (`e2e/responsive.spec.ts`).
