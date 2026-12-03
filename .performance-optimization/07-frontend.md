# 07 — Frontend performance plan (moyung-flow web)

Scope: `web/` (React 19, Vite 8/rolldown, Tailwind v4, radix-ui, @xyflow/react + dagre, cmdk, lucide, fontsource variable). Desktop only, served from `web/dist` by FastAPI or by vite dev.
Legend: **[M]** measured in this pass (scratch copy at `%TEMP%\mfscratch`, repo untouched), **[E]** estimated, **[03]/[01]** taken from those reports.

## 0. Baseline [M]

`npx vite build` (same as 01):

| asset | raw | gzip |
|---|---|---|
| index.js (shell) | 427.8 kB | 136.0 kB |
| Flow.js (lazy) | 380.5 kB | 127.6 kB |
| index.css | 113.9 kB | 21.4 kB |
| Runs/Discovery/Knowledge/Load/Approvals/Automation/Settings | 27/24/20/18/15/13/5 kB | 8/8/6.5/6/4.7/4.9/1.9 kB |
| woff2 emitted | 12 files, 302.7 kB | – |

Composition from rollup-plugin-visualizer (raw-data, pre-minify rendered / gzip kB):

- **index**: react-dom 524/99 (unavoidable), app src 93/31, tailwind-merge 57/11.5, @floating-ui 37/9, radix (tooltip, collection, dialog, popover, popper, dismissable-layer, focus-scope, roving-focus, tabs, alert-dialog) ≈150/35, lucide 17.5/9.9, cmdk 16/5.3, react-remove-scroll 12/4.4.
- **Flow**: @xyflow/react 182/52, src 125/35, @xyflow/system 112/26.5, dagre 63/18.5, d3-* ≈89/23, lucide 12/7.
- Findings:
  - The `radix-ui` umbrella **tree-shakes correctly**. Only the primitives that are used get bundled, so switching to per-package imports gains nothing.
  - lucide tree-shakes correctly too, at about 25 B gzip per icon.
  - React Flow and dagre live **only** in the Flow chunk.
  - Two items load eagerly but are only needed later: **cmdk** (used only by `ProjectSwitcher`, `App.tsx:19,135-161`) and the **@xyflow CSS** (`main.tsx:3`, which goes into the global index.css).
  - All font subsets are emitted. Because of `unicode-range`, the browser fetches only latin (plus latin-ext when needed), so the waste is in dist size, not in what the browser downloads. The real problem is that the font is **discovered late**: it only shows up after the CSS is parsed, with no preload.
- dagre cost: `layout()` → `autoLayout()` (`flowLayout.ts:129,133`). In vitest/node, **14.1 ms for 82 nodes and 45.5 ms for 300 nodes [M]**, so about 56 ms at 4× CPU [E]. 03 reported a 294 ms long task at 4× when returning to the Flow tab. Dagre is only about 20% of that. The rest is the React Flow mount, node measuring, and fitView. **A web worker is therefore not worth it.** Keeping the canvas mounted, or memoizing the layout, is what fixes the freeze.

## 1. Bundle optimizations (measured deltas) [M]

| # | Change (prototyped in scratch) | index.js gz | index.css gz | other |
|---|---|---|---|---|
| B1 | Lazy-load `ProjectSwitcher` list: cmdk + Command UI move into `SwitcherList` chunk, loaded only when the popover opens | 136.0 → **131.0** (−5.0 kB, −16.3 kB raw) | – | new chunk 14.5 kB / 5.5 kB gz |
| B2 | Latin-only `@font-face` (replace `@fontsource-variable/*` full imports) | – | 21.4 → **18.1** (−3.2) | woff2 emitted 302.7 → **88.6 kB** (inter-latin 48.3 + jbm-latin 40.4) |
| B3 | Move `@xyflow/react/dist/style.css` import from `main.tsx:3` into `pages/Flow.tsx` | – | 18.1 → **15.7** (−2.4; raw 107.8 → 91.8) | Flow.css 16.0 kB / 2.7 kB gz, loaded with the Flow chunk |
| B4 | Vendor split (`advancedChunks`: react, ui) | 131 → **20.4** app + 68.1 react + 42.1 ui (same total) | – | app deploys invalidate only ~20 kB gz instead of 131 kB. All are modulepreloaded, so there is no extra waterfall |
| | **Total critical path (JS+CSS gz)** | **157.4 → 146.8 kB (−6.7%)**; CSS −27% | | fonts in dist −71% |

Not worth doing (measured as small or already optimal): per-package radix imports, lucide changes, replacing tailwind-merge (11.5 kB gz, used everywhere by `cn`), swapping dagre for elkjs (which is bigger).

### B1 snippet (`web/src/App.tsx:19,135-161`)
```tsx
const SwitcherList = lazy(() => import('./components/SwitcherList'))
// inside <PopoverContent>:
{open && <Suspense fallback={<div className="p-3 text-xs">Memuat...</div>}>
  <SwitcherList jobs={jobs} current={current} pick={pick} close={() => setOpen(false)} />
</Suspense>}
```
Prefetch the chunk on hover or focus of the trigger, and on idle, so that Ctrl+K never shows the fallback: `onPointerEnter={() => import('./components/SwitcherList')}`.

### B2 snippet: new `web/src/fonts.css`, replacing `main.tsx:1-2`
```css
@font-face { font-family: 'Inter Variable'; font-style: normal; font-display: swap; font-weight: 100 900;
  src: url('@fontsource-variable/inter/files/inter-latin-wght-normal.woff2') format('woff2-variations'); }
@font-face { font-family: 'JetBrains Mono Variable'; font-style: normal; font-display: swap; font-weight: 100 800;
  src: url('@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2') format('woff2-variations'); }
```
The UI is Indonesian, so latin covers it. If user data needs accented characters, add the latin-ext face with the fontsource `unicode-range`. It is still fetched only when those characters actually appear.

### B4 snippet (`web/vite.config.ts`)
```ts
build: { rolldownOptions: { output: { advancedChunks: { groups: [
  { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
  { name: 'ui', test: /node_modules[\\/](@radix-ui|radix-ui|@floating-ui|react-remove-scroll|tailwind-merge|clsx|class-variance-authority)/ },
] } } } },
```
Pair this with the backend's `Cache-Control: public, max-age=31536000, immutable` on `/assets/*` and gzip/precompressed assets (05 #11). Over LAN, that turns a repeat visit into 0 bytes of JS.

## 2. Lazy loading, prefetch, and data caching

**P1. Prefetch likely-next route chunks** (new `web/src/prefetch.ts`). The lazy() factories already exist at `App.tsx:7-14`. Export them so they can be reused:
```ts
const loaders = { flow: () => import('./pages/Flow'), runs: () => import('./pages/Runs'), /* ... */ }
const done = new Set<string>()
export const prefetch = (k: keyof typeof loaders) => { if (!done.has(k)) { done.add(k); void loaders[k]() } }
export const idlePrefetch = (ks: (keyof typeof loaders)[]) =>
  (window.requestIdleCallback ?? setTimeout)(() => ks.forEach(prefetch))
```
- ProjectsPage: `onPointerEnter`/`onFocus` on a project card → `prefetch('flow')`. Also call `idlePrefetch(['flow'])` after the first render of the list. This takes 127 kB gz and about 100–250 ms of parse/fetch [E] off the first Flow open, i.e. the LCP→Ready gap in 03 (0.4–0.6 s).
- JobShell: after Flow has rendered, `idlePrefetch(['runs','approvals','discovery'])` (≈20 kB gz total).
- Nav tab links: prefetch on `onPointerEnter`.
- Optional data prefetch on hover: `swr.prime(`/jobs/${id}/view`)` (see P3).

**P2. Keep visited tabs alive** (`App.tsx:194-204`). This removes the 294 ms long task at 4× [03]. Render the visited tabs and hide the inactive ones instead of unmounting them:
```tsx
const [visited, setVisited] = useState<Set<Tab>>(new Set([tab]))
useEffect(() => setVisited((v) => v.has(tab) ? v : new Set(v).add(tab)), [tab])
{[...visited].map((t) => (
  <div key={t} hidden={t !== tab} className="flex min-h-0 flex-1">
    <ErrorBoundary><Suspense fallback={<Loading />}><Activity mode={t === tab ? 'visible' : 'hidden'}>{renderTab(t, ctx)}</Activity></Suspense></ErrorBoundary>
  </div>))}
```
React 19.2+ `<Activity mode="hidden">` keeps the state and the DOM but unmounts effects, so the SSE handlers and `useKey` shortcuts of hidden tabs pause. Reset `visited` when `id` changes. Limit it to Flow plus the last 2 tabs if memory matters. Hidden React Flow: on return, call `fitView` only if the size changed (`FitOnChange` at `Flow.tsx:292`). Fallback for code that doesn't use Activity: memoize `laid` by graph hash in a module-level `Map` (`Flow.tsx:73-76`), so a remount skips dagre (−14 ms at 1×, −56 ms at 4× [M/E]).

**P3. Stale-while-revalidate `useAsync`** (`lib.ts:26-41`). Add an optional `key`. Module-level cache plus in-flight dedup:
```ts
const cache = new Map<string, { data: unknown; etag?: string }>()
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[], key?: string) {
  const want = `${JSON.stringify(deps)}#${tick}`
  const [state, setState] = useState(() => ({ data: key ? cache.get(key)?.data as T : undefined, for: undefined as string | undefined, error: undefined as unknown }))
  useEffect(() => { let live = true
    fn().then((data) => { if (!live) return
      const prev = key ? cache.get(key) : undefined
      if (key) cache.set(key, { data })
      setState((s) => ({ data: prev && sameRef(prev.data, data) ? s.data : data, for: want }))   // keep ref -> no RF rerender
    }, (error) => live && setState((s) => ({ ...s, error, for: want })))
    return () => { live = false } }, [want])
  return { data: state.data, error: state.for === want ? state.error : undefined,
           loading: state.for !== want && state.data === undefined, refreshing: state.for !== want, reload }
}
```
With this, a returning tab paints immediately from the cache (03: skeletons of 360–880 ms → about 0 perceived [E]). Pages that check `loading` keep working. Add `refreshing` for a subtle top progress bar.

**P4. API layer for the backend plan (05)** (`api.ts:111`):
```ts
const inflight = new Map<string, Promise<unknown>>()
const etags = new Map<string, { etag: string; data: unknown }>()
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (method === 'GET') {
    const hit = inflight.get(path); if (hit) return hit as Promise<T>          // dedup (05 #6)
    const p = doGet<T>(path).finally(() => inflight.delete(path)); inflight.set(path, p); return p
  } ...
}
async function doGet<T>(path: string) {
  const prev = etags.get(path)
  const res = await fetch(`/api${path}`, { headers: prev ? { 'if-none-match': prev.etag } : undefined })
  if (res.status === 304 && prev) return prev.data as T                       // same object ref => React skips work
  const data = await res.json(); const et = res.headers.get('etag'); if (et) etags.set(path, { etag: et, data }); return data
}
```
- Returning the same object on 304 gives `sameRef` for free. It avoids the 50–90 ms re-render of the 82-node React Flow on SSE reloads (05).
- JobShell (`App.tsx:168-171`): use `api.view(id)` (`/jobs/{id}/view` = job + gates + flow + last run) once the backend lands. Flow reads `ctx.view` instead of fetching job+gates again, which takes Flow open from 9 calls to 6 (05).
- SSE (`App.tsx:173-179`): consume the backend's `changed: ['job','gates','runs',...]` hint. Invalidate only those cache keys and reload only the subscribers whose key matches. Today every `run_finished`/`approved`/`agent_turn` event reloads everything.
- Discovery: with the dedup, `Discovery.tsx:34` and `Files.tsx:27` share a single `workbook_map` call (−76 ms [01]).

**P5. Optimistic "running" on Run click** (`Flow.tsx:344-353`, also `Runs.tsx:106`, `RunRequestBanner.tsx:21`, `Cards.tsx:170`, `reviews.tsx:171`). Set a local `optimisticRunning` flag before `await api.run`, roll it back on error, and clear it when the `job.running` prop arrives. The button state and the "running" badge then flip in under 16 ms instead of after POST + reload (≈150–400 ms [E]). Expose it as a `useRun(job, reload)` hook so all 5 call sites share the logic.

**P6. Lazy heavy sub-components inside the Flow chunk.**
- `Copilot` (+ `Markdown`, `Cards`) is statically imported by `Flow.tsx` and only needed when the panel is opened. Lazy-load it and prefetch on idle. That is ≈10–20 kB raw off the Flow critical path [E]. Verify with the visualizer.
- Do the same for `JsonEditor` (the edit mode, `editing` state at `Flow.tsx:70`).

## 3. Resource hints (`web/index.html`)

Vite already injects modulepreload for the static imports (and for the react/ui chunks after B4). Add the following:
```html
<link rel="preload" href="/assets/inter-latin-wght-normal-[hash].woff2" as="font" type="font/woff2" crossorigin>
<meta name="color-scheme" content="dark">
<style>html,body{background:#0b0d10;color:#e6e6e6}</style>  <!-- match --canvas; avoids white flash before CSS -->
```
The hashed font URL is unknown at authoring time. Inject it with a small plugin (`web/vite.config.ts`):
```ts
{ name: 'preload-fonts', enforce: 'post', transformIndexHtml(html, ctx) {
  const f = Object.keys(ctx.bundle ?? {}).filter((n) => /inter-latin-wght-normal.*\.woff2$/.test(n))
  return f.map((n) => ({ tag: 'link', injectTo: 'head', attrs: { rel: 'preload', href: `/${n}`, as: 'font', type: 'font/woff2', crossorigin: '' } })) } }
```
- Preload only Inter. JetBrains Mono is mostly used below the fold or in the canvas.
- Skip `dns-prefetch`/`preconnect`: everything is same-origin.
- Do not use `<link rel=prefetch>` for Flow in the HTML. The idle `import()` in P1 is cheaper and controllable.

## 4. Critical rendering path

1. Render-blocking CSS is index.css only: 21.4 → 15.7 kB gz after B2+B3 [M]. tokens.css and flow.css are small. Moving flow.css (`main.tsx:6`) into Flow.tsx is another few kB.
2. The font preload plus `font-display: swap` (B2) lets text paint with the fallback and swap without blocking. Add `size-adjust`/`ascent-override` on a local Arial fallback face if the swap causes a measurable CLS (currently 0 from fonts [03]).
3. `StrictMode` (`main.tsx:11`) double-invokes effects in **dev only**, so it doesn't matter for prod. But the dev measurements in 03 (double gates fetch) may partly come from it. Confirm with a prod build before attributing them to JobShell.
4. CLS (0.0199 on Flow, 0.0145 on Discovery [03]): reserve the height of the "Run terakhir"/gate callout banners (min-height skeleton row). With P3 these render from the cache on revisits, so the shift drops to 0 on returns.
5. Server: `Cache-Control: immutable` on hashed assets, `no-cache` on index.html, gzip/br (05 #11). Precompress with `vite-plugin-compression` or a post-build gzip step.

## 5. Expected impact

| Metric / interaction | Today | After | Basis |
|---|---|---|---|
| Critical JS+CSS (gz) | 157.4 kB | 146.8 kB | [M] B1–B3 |
| index.css gz | 21.4 kB | 15.7 kB | [M] |
| Fonts in dist | 302.7 kB | 88.6 kB | [M] |
| Bytes re-downloaded per app deploy | 136 kB gz | ~20 kB gz | [M] B4 |
| LCP Projects (local, 1×) | good (<2.5 s); 3.1 s with big data, API-bound | −50–100 ms (font preload, smaller CSS) | [E] |
| First Flow open, LCP→Ready gap | 0.4–0.6 s [03] | 0.15–0.3 s (chunk prefetched, /view single call) | [E] |
| Return to Flow tab, 4× | 718 ms, 294 ms long task [03] | <50 ms, no long task (Activity keep-alive) | [E]; dagre share 14 ms@1×/56 ms@4× [M] |
| Tab switch skeleton (Runs/Approvals/Discovery) | 360–880 ms [03] | ~0 ms perceived (SWR) | [E] |
| Discovery open | 881 ms [03] | ~0.3–0.5 s (GET dedup + backend cache) | [E] |
| SSE-triggered Flow re-render | 50–90 ms long tasks [01] | ~0 when ETag 304/same ref | [E] |
| Run click → "running" visible | POST + reload ≈150–400 ms | <16 ms (optimistic) | [E] |
| Ctrl+K first open | instant | +~30 ms chunk load unless prefetched on hover/idle (prefetch makes it instant) | [E] |
| CLS Flow | 0.0199 | ~0 on revisit, <0.01 first | [E] |
| INP node click 4× | 339 ms [03] | unchanged by this plan. Needs memoized node components / `onlyRenderVisibleElements` (follow-up) | – |

## 6. Priority order

| P | Item | Where | Effort |
|---|---|---|---|
| 1 | Keep-alive tabs via `<Activity>` + layout memo | `web/src/App.tsx:194-204`, `web/src/pages/Flow.tsx:73-76` | S |
| 2 | SWR cache in `useAsync` (key, keep refs) | `web/src/lib.ts:26-41` + call sites | S |
| 3 | GET in-flight dedup + ETag/304 + `/view` + `changed` SSE hints | `web/src/api.ts:111-125`, `web/src/App.tsx:168-179`, `pages/Discovery.tsx:34`, `components/discovery/Files.tsx:27` | S–M (after 05) |
| 4 | Optimistic run (`useRun` hook) | `web/src/pages/Flow.tsx:344-353`, `pages/Runs.tsx:106`, `components/flow/RunRequestBanner.tsx:21`, `components/copilot/Cards.tsx:170`, `components/approvals/reviews.tsx:171` | XS |
| 5 | Prefetch Flow chunk on project hover/idle; tabs on idle | new `web/src/prefetch.ts`, `web/src/App.tsx:7-14`, `pages/Projects.tsx` | XS |
| 6 | Latin-only fonts + font preload plugin + inline bg color | `web/src/main.tsx:1-2`, new `src/fonts.css`, `web/vite.config.ts`, `web/index.html` | XS |
| 7 | Move xyflow CSS (and flow.css) into Flow | `web/src/main.tsx:3,6` → `web/src/pages/Flow.tsx:1` | XS |
| 8 | Lazy cmdk switcher | `web/src/App.tsx:19,108-165` | XS |
| 9 | Vendor chunk split + immutable caching | `web/vite.config.ts`, backend `api.py` static mount | XS |
| 10 | Lazy Copilot / JsonEditor inside Flow | `web/src/pages/Flow.tsx` imports | S |

Method notes: builds and visualizer ran in `%TEMP%\mfscratch` (a junction to `web/node_modules`; rollup-plugin-visualizer was installed in `%TEMP%\mfviz`). The dagre bench was a vitest run of `autoLayout` on synthetic DAGs of 82 and 300 nodes, 10 iterations each. The repository was not modified.
