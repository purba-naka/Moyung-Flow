# 09 — "Mobile" optimization, adapted for a desktop-only local app

Legend: **[M]** measured in this pass, **[E]** estimated, **[03]/[07]/[08]** taken from those reports.

## 0. Scope

- **Mobile redesign, responsive layouts, touch gestures, React Native/Flutter: N/A.** The product owner declared the UI desktop-only (node canvas editor, wide tables, docked side panels). It is also served by a local FastAPI process (`api.py:709-728`, 127.0.0.1), so a phone has nothing to connect to. A native wrapper would reimplement the canvas with no users to serve.
- This report covers the same concerns for the hardware that does run the app:
  1. Slow-CPU laptops (4× throttle).
  2. Long lists.
  3. Smooth canvas interactions.
  4. A flaky or stopped local backend.
  5. Installing the app as a PWA **desktop window**.

**Setup [M].**
- Servers:
  - API on :8291 with `MOYUNG_FLOW_HOME=C:\tmp\mfmob\home`, seeded by `scripts/seed_demo.py --api http://127.0.0.1:8291`.
  - `vite preview --port 4291` on the existing `web/dist`, with `MOYUNG_FLOW_API` pointing at the API.
- Browser: Playwright with Edge (`channel:'msedge'`), headless, 1440×900, fresh context per run.
- Throttle and profiling: CDP `Emulation.setCPUThrottlingRate`, plus a `Profiler` CPU profile at 100 µs sampling.
- Observers: PerformanceObserver for `longtask` and `event` timing, plus a MutationObserver per DOM region.
- Scripts are in `C:\tmp\mfmob\prof*.cjs`. Servers were stopped afterwards. No repo files and no `~/.moyung-flow` were touched.

## 1. JS execution on slow CPUs: node click

### 1.1 Measurements [M]

The test project is `demo-penjualan` (7 nodes). 03 measured 339 ms on the 82-node project.

| CPU | event duration (pointerdown→paint), 3 runs | long tasks | DOM |
|---|---|---|---|
| 1× | 64 / 48 / 32 ms | none | 493 el. |
| 4× | 264 / 232 / 104 ms | 152+92, 140+76, 60 ms | – |

**CPU self-time by chunk at 4× (one click, ~180 ms total)**
- `index-*.js`: **85.6 ms**. This chunk holds react-dom (reconcile/commit) plus the shared UI: Inspector, radix Tabs/Tooltip, Badge, NodeForm.
- `Flow-*.js`: **33.9 ms**. This is @xyflow: node wrappers, `elementsFromPoint`, and the drag/selection handlers.
- Native DOM work (`setAttribute`/`appendChild`) and GC: about 15 ms.
- In short, two-thirds of the work is React rendering, not layout or paint.

**Mutation records per click [M].**
- Canvas: 15 (every node's class or `dim` flips).
- Side panel: 6, but these are subtree replacements, because the whole Inspector remounts.

The cost grows with node count. On the 82-node project the canvas share grows roughly linearly, which matches the 339 ms in 03 [E].

### 1.2 Cause: what re-renders on a node click

`onNode` (`web/src/pages/Flow.tsx:144`) calls `setSelected` and `setTab`. That triggers:

1. **Every canvas node gets a new object.** `placed` (`Flow.tsx:106-118`) depends on `selected` and `lineage` and rebuilds all nodes with `{...n}`. Dimmed nodes also get a new `data` object (`:113`). @xyflow sees new node objects, re-runs `adoptUserNodes`, and re-renders **every** NodeWrapper. `memo(FlowNode)` (`FlowNode.tsx:83`) only helps where `data` keeps its identity, and the wrapper still renders.
2. **Every edge gets a new object** (`Flow.tsx:124-131`), so all edges re-render as well.
3. **The Inspector fully remounts.** `key={selected ?? ''}` (`Flow.tsx:314`) throws away the Inspector, Tabs, all `Fold` `<details>` (`Inspector.tsx:101`) and NodeForm, then rebuilds them. Specifically:
   - NodeForm re-runs `resolve()` for every schema property (`NodeForm.tsx:15-22,96`).
   - Each Fold re-runs its `focus` effect.
   - The radix Tabs and Tooltip trees mount again.
   The key exists to reset the form's dirty state and the `copilotOpened` latch.
4. **The Copilot subtree re-renders when it is open.** `copilotSel` changes, so the `copilot` element memo (`Flow.tsx:225-227`) is rebuilt and the `Copilot` component (305 lines, chat log of all messages) re-renders.
   - If Copilot was opened before, the remount from item 3 also resets `copilotOpened` (`Inspector.tsx:68`), which unmounts Copilot and remounts it on the next visit. Its `chatLog` and `conversations` fetches then re-run (`Copilot.tsx:92,153`).
5. **Linear lookups on every render, all O(n):**
   - `laid.nodes.find` (`Flow.tsx:320`)
   - `data.data.graph.nodes.find` / `steps.find` / `catalog.find` (`:166-167,326`)
   - `checksOn` filters the whole report (`:168-173`)
   - `lineage` walks every edge for every popped node (`:90-105`), which is O(V·E): about 82×90 ≈ 7k iterations on the big project. That is cheap but unnecessary.

### 1.3 Fixes (code)

**F1. Keep node and edge identity for unchanged items (`Flow.tsx:106-131`).** This is the biggest canvas win: only the old and new selection, plus nodes whose dim state flips, get new objects.

```tsx
const nodeCache = useRef(new Map<string, { key: string; node: FlowNodeType }>())
const placed = useMemo(() => laid.nodes.map((n) => {
  const pos = moved[n.id] ?? n.position, d = dims[n.id]
  const dim = !!lineage && !lineage.has(n.id), sel = n.id === selected
  const key = `${pos.x},${pos.y}|${d?.width},${d?.height}|${+dim}|${+sel}`
  const hit = nodeCache.current.get(n.id)
  if (hit && hit.key === key && hit.node.data === (dim ? hit.node.data : n.data)) return hit.node
  const node = { ...n, position: pos, selected: sel, data: dim ? { ...n.data, dim: true } : n.data, ...(d ? { measured: d } : {}) }
  nodeCache.current.set(n.id, { key, node }); return node
}), [laid, moved, dims, selected, lineage])
// reset nodeCache when `laid` changes: useMemo(() => nodeCache.current.clear(), [laid])
```

Apply the same pattern to `edges`, with the cache key `on/dim/none`. Add `onlyRenderVisibleElements` on `<ReactFlow>` (`Flow.tsx:277`) for projects with more than about 150 nodes: `onlyRenderVisibleElements={laid.nodes.length > 150}`. The flag costs a visibility pass during pans, so leave it off for small graphs.

**F2. Do not remount the Inspector on every selection (`Flow.tsx:314`).** Remove `key={selected}`. Reset only the form:

```tsx
// Flow.tsx:313
<Inspector /* no key */ ... />
// Inspector.tsx NodeDetail: key only the form section
<Fold id="config" ...><NodeForm key={p.node.id} info={p.info} step={p.step} ... /></Fold>
```

- The `copilotOpened` latch (`Inspector.tsx:68`) then survives selection changes, so Copilot is no longer torn down and re-fetched.
- Fold `<details>` keep their open state across nodes. That is also a UX improvement.

**F3. Isolate Copilot from selection churn (`Flow.tsx:217-227`, `Copilot.tsx`).**
- Wrap `Copilot` in `memo`.
- Pass `selected` through a ref plus a tiny subscription instead of a prop, so that only the "context chip" re-renders:

```tsx
// Flow.tsx
const selStore = useMemo(() => createStore<CopilotSel | null>(null), [])
useEffect(() => selStore.set(copilotSel), [copilotSel, selStore])
const copilot = useMemo(() => <Copilot ctx={copilotCtx} seed={seed} report={report} selStore={selStore} .../>, [copilotCtx, seed, report, selStore, ...])
// Copilot.tsx: const selected = useSyncExternalStore(selStore.sub, selStore.get)  — only in the <ContextChip/> child
```

`createStore` is about 8 lines in `lib.ts` (a Set of listeners, get/set). Also lazy-load Copilot (07 P6).

**F4. Index the lookups once per data load (`Flow.tsx:166-173,320,326`).**

```tsx
const idx = useMemo(() => data.data && {
  graph: new Map(data.data.graph.nodes.map((n) => [n.id, n])),
  view: new Map(laid.nodes.map((n) => [n.id, n])),
  step: new Map(data.data.steps.map((s) => [`step:${s.id}`, s])),
  catalog: new Map(data.data.catalog.map((c) => [c.name, c])),
  checksByTable: groupBy(data.data.report?.checks ?? [], /* table of check node */),
}, [data.data, laid.nodes])
```

Lineage (`:90-105`): build forward and reverse adjacency lists once per `laid.edges`. That turns the O(V·E) walk into an O(V+E) BFS.

**F5. Memoize the NodeForm schema resolve (`NodeForm.tsx:43,96`).** Precompute `resolved = useMemo(() => props.map(([k, s]) => [k, resolve(s, info.schema)]), [info])`. Even better, use a module `WeakMap<JsonSchema, resolved[]>` cache keyed by `info.schema`, because the catalog objects are stable for each `useAsync` load. After F2 the form remounts only when the node changes, and the WeakMap makes even that cheap.

**F6. Defer the side panel and keep the canvas highlight synchronous.** Split the state into `selected`, used by the canvas, and `inspected = useDeferredValue(selected)`, used by the Inspector. The canvas highlight then paints in the first frame (INP is measured to next paint), and the Inspector renders in a follow-up, interruptible render:

```tsx
const inspected = useDeferredValue(selected)   // Flow.tsx after :49
// use `inspected` for selNode/selStep/checksOn/copilotSel/Inspector props; `selected` for placed/edges
```

**Expected effect.**
- Node click INP at 4×: 339 → about 100–140 ms on 82 nodes [E]. On the 7-node demo, 104–264 → about 60–90 ms [E].
- F1 removes about 70–80% of the canvas re-renders.
- F2 and F5 remove the Inspector remount (most of the 85 ms "index" chunk share).
- F6 moves the remaining Inspector work out of the measured interaction.

**Return to the Flow tab (294 ms long task at 4× [03])** is covered by 07 P2: `<Activity>` keep-alive plus the layout memo.

## 2. Long lists: cap vs virtualize

| List | Where | Growth | Today | Decision |
|---|---|---|---|---|
| Discovery tables (sheet rows/columns) | `pages/Discovery.tsx:151` (`useRowCap`) | file-sized; thousands | capped 200 + "Tampilkan semua" (`components/discovery/cap.tsx:4-18`) | **Keep cap.** "Show all" is a rare, explicit action |
| ProfileTable (columns) | `components/ProfileTable.tsx:69` | columns per sheet, usually <200, occasionally 500+ | capped 200 | Keep cap |
| Automation scan log | `pages/Automation.tsx:118` | unbounded over time | capped 200 | Keep cap. Also cap server-side (newest N) so the JSON stays small |
| Runs history | `pages/Runs.tsx:236` (`groups.map`) | +1 per run; hundreds after months | **uncapped** | Add `useRowCap(groups, 50)`. Runs are read newest-first |
| Approvals | `pages/Approvals.tsx:14-16` | gates + run requests; tens at most | uncapped | Nothing to do |
| Copilot chat log | `components/copilot/Copilot.tsx:153` | unbounded per conversation (long markdown/cards) | uncapped | Render the last 40 turns plus a "muat sebelumnya" button. Add `content-visibility:auto` to each turn |
| Inspector schema list | `Inspector.tsx:230-231` | ≤ columns | already `PREVIEW_COLS` + "all" | Nothing to do |

**Decision: do not add `@tanstack/react-virtual` now.**
- Every growing list is already capped or can be capped in about 3 lines with the existing `useRowCap`.
- 200 table rows at 4× render in tens of ms, and the cap only lifts on an explicit click.
- Virtualization adds a dependency (about 5 kB gz [E] for the Discovery chunk). It also breaks two things that matter on desktop for wide tables: Ctrl+F find-in-page and sticky header and column alignment.
- **Revisit if** "Tampilkan semua" on a 10k-row sheet is a real workflow. Then virtualize only the Discovery grid, inside the lazy Discovery chunk (no shell cost).

**Cheap alternative with zero dependencies:** add CSS `content-visibility: auto; contain-intrinsic-size: auto 32px` on table rows or chat turns. The browser then skips layout and paint for off-screen rows after "show all" is clicked.

```css
/* web/src/index.css */
.cv-row > tr, .chat-turn { content-visibility: auto; contain-intrinsic-size: auto 32px; }
```

## 3. Smooth animations and interactions

- **Canvas LOD already exists:** `onViewportChange` → `setLod(zoom < 0.55)` (`Flow.tsx:204`) hides `.more`/`.kind` (`flow.css:77`).
  - Problem: the handler fires on every pan or zoom frame. `setLod` with an unchanged boolean bails out, but the call still goes through React's queue.
  - Fix: guard the update: `setLod((l) => (vp.zoom < LOD_Z) === l ? l : !l)`. Better, use `onMoveEnd` plus a CSS variable so the toggle happens once per gesture.
  - Make the threshold adaptive (§5).
- **`prefers-reduced-motion`:** partial support.
  - Covered: `flow.css:73` disables the animated edge dash (`dashdraw 0.6s infinite`) and the node and handle transitions.
  - **Not covered:** about 17 `transition`/`animate-*` uses in `components/ui/*` (radix dialog, popover, tooltip enter/exit, chevron `transition-transform` in `Inspector.tsx`).
  - Add a global rule:

```css
/* web/src/index.css */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; scroll-behavior: auto !important; }
}
html[data-lite] .react-flow__edge.animated .react-flow__edge-path { animation: none; }  /* adaptive, §5 */
```

- **Animated edges** are infinite CSS animations on SVG `stroke-dashoffset`, which repaints every frame. On weak iGPUs this costs continuous raster work while a run is active. Disable them in lite mode (§5).
- **Transitions on `background`/`border-color`** (`flow.css:14,63`) are paint-only and fine. Avoid adding transitions on `width`/`height`/`box-shadow` on nodes.
- **SideBar resizing:** `onLayout` (`Flow.tsx:310`) bumps `layoutTick`, which triggers `fitView`. Make sure it fires on resize **end**, not per pointermove [E, not measured].

## 4. PWA: installable as a desktop window

**Goal:** the user installs Moyung Flow from Edge or Chrome ("Install app"). It opens in its own window with a taskbar icon. When the local server is down, it shows a helpful page instead of `ERR_CONNECTION_REFUSED`.

### 4.1 Manifest: new `web/public/manifest.webmanifest`

```json
{
  "name": "Moyung Flow", "short_name": "Moyung Flow", "id": "/", "start_url": "/#/", "scope": "/",
  "display": "standalone", "display_override": ["window-controls-overlay", "standalone"],
  "background_color": "#0b0d10", "theme_color": "#0b0d10", "lang": "id",
  "icons": [
    { "src": "/favicon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any" },
    { "src": "/icon-192.png", "sizes": "192x192", "type": "image/png" },
    { "src": "/icon-512.png", "sizes": "512x512", "type": "image/png" }
  ]
}
```

`web/index.html` head:

```html
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0b0d10">
```

- **Window controls overlay (WCO).** With WCO the title-bar area becomes app space. The 48 px header (`Flow.tsx:233`, and the App shell header) must avoid the window controls and be draggable:

```css
.app-header { padding-left: env(titlebar-area-x, 0); width: env(titlebar-area-width, 100%); -webkit-app-region: drag; }
.app-header button, .app-header a, .app-header input { -webkit-app-region: no-drag; }
```

  Ship `standalone` first. Turn WCO on only after the header is adapted, because otherwise the controls overlap the ProjectSwitcher.
- **Installability:**
  - Chromium needs a secure context. `http://127.0.0.1` and `http://localhost` count as secure. A LAN IP (`http://192.168.x.x`) does **not**, so a LAN client cannot install the app or register the SW. Document this limitation.
  - Chromium also needs a manifest with 192/512 icons. PNG icons are generated once from `favicon.svg` and committed.
  - A SW is no longer strictly required for installability in current Chromium, but it is needed for the offline page.
- **Origin pinning:** the install is per origin, including the port. The default port is 8000 (`api.py:720`). If the user changes `PORT`, they get a different app. Mention this in the README.

### 4.2 Service worker: hand-written (~40 lines) vs `vite-plugin-pwa`

| | hand-written `public/sw.js` + tiny build hook | vite-plugin-pwa (workbox) |
|---|---|---|
| deps | none | vite-plugin-pwa + workbox-build (~10 MB devDeps; runtime SW ~6–15 kB) |
| precache manifest | build hook writes hashed asset list (`closeBundle`, ~15 lines, same style as 08's `precompress`) | automatic |
| update flow | write `skipWaiting` / reload prompt ourselves (~10 lines) | `registerType: 'prompt'` + `useRegisterSW` |
| Vite 8 / rolldown compat | n/a | must verify; plugin lags major Vite releases |

**Recommendation: hand-written.**
- The required strategy is tiny: precache shell, network-only `/api`, and an offline fallback for navigations.
- It adds no dependency to a project that otherwise has a lean toolchain.
- It removes the risk of waiting on Vite 8/rolldown support from the plugin.
- Switch to vite-plugin-pwa only if offline **data** is ever needed. It is not needed (§5).

`web/public/sw.js` (≈40 lines):

```js
const V = '__BUILD_HASH__'                       // replaced at build
const SHELL = self.__PRECACHE__ || []            // injected list: /, /assets/*.js|css|woff2, /offline.html
self.addEventListener('install', (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL))))
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== V) await caches.delete(k)
  await self.clients.claim()
})()))
self.addEventListener('message', (e) => { if (e.data === 'skip') self.skipWaiting() })
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (u.origin !== location.origin || e.request.method !== 'GET') return
  if (u.pathname.startsWith('/api/')) return                       // network-only, incl. SSE; never cached
  if (e.request.mode === 'navigate') {                              // network-first for index.html (no-cache, 08)
    e.respondWith(fetch(e.request).catch(async () =>
      (await caches.match('/offline.html', { cacheName: V }))))
    return
  }
  if (u.pathname.startsWith('/assets/'))                            // hashed => cache-first forever
    e.respondWith(caches.match(e.request, { cacheName: V }).then((r) => r || fetch(e.request)))
})
```

Build hook in `web/vite.config.ts`, next to 08's `precompress`:

```ts
const swManifest = () => ({ name: 'sw-manifest', apply: 'build' as const, generateBundle(_: unknown, b: Record<string, unknown>) {
  const files = ['/offline.html', ...Object.keys(b).filter((f) => /\.(js|css|woff2)$/.test(f) && !/Flow|Discovery|Knowledge|Load|Runs|Approvals|Automation|Settings/.test(f)).map((f) => `/${f}`)]
  const hash = createHash('sha1').update(files.join()).digest('hex').slice(0, 10)
  const src = readFileSync('public/sw.js', 'utf8').replace('__BUILD_HASH__', hash).replace('self.__PRECACHE__', JSON.stringify(files))
  this.emitFile({ type: 'asset', fileName: 'sw.js', source: src })
} })
```

- Precache only the shell (about 150 kB gz).
- Route chunks are cached lazily on first use (cache-first path). Lazy chunks still work offline after they have been visited once, which is irrelevant here anyway because the API is required.

**Registration** (`web/src/main.tsx`, after render, prod only):

```ts
if (import.meta.env.PROD && 'serviceWorker' in navigator && isSecureContext)
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => { const w = reg.installing; w?.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller)
        toast('Versi baru tersedia', { action: { label: 'Muat ulang', onClick: () => w.postMessage('skip') } }) }) })
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload())
  }))
```

**Server side** (`api.py`, 08 `SpaStatic`):
- Serve `/sw.js` with `Cache-Control: no-cache`, so updates are found on every navigation. It already falls in 08's "else" branch.
- Never `immutable` on `sw.js`.

### 4.3 Risks and mitigations

| Risk | Mitigation |
|---|---|
| **Stale SW after `pip install -U`/rebuild**: old shell served, old chunk hashes 404 | Navigations are network-first, so index.html is always fresh when the server is up. Cache name = build hash; activate deletes old caches. Update toast → `skipWaiting` → reload. Old `/assets/*` stay in the old cache until activation, so open tabs can still lazy-load old chunks |
| SW intercepting `/api` or SSE (`/api/jobs/{id}/events`) | Early `return` for `/api/` → the browser handles it natively. SSE and long POSTs are untouched |
| Dev confusion (vite dev on :5173 with a SW from :8000) | Register only in `PROD`. SWs are per-origin, so ports don't collide |
| Kill switch needed | Ship `sw.js` that calls `self.registration.unregister()` in a hotfix. Optionally, a `?nosw` query param skips registration |
| LAN clients (non-secure origin) | SW not registered (`isSecureContext` guard). The app works as today |
| Wheel/installer packaging | Include `sw.js`, `manifest.webmanifest`, `offline.html`, icons in `web/dist` |

## 5. Offline and flaky-backend strategy

The data lives in the local API (`MOYUNG_FLOW_HOME`), so **offline editing is a non-goal**. The strategy is **"fail clearly, recover automatically"**:

1. **Server not running (cold start from the installed app).**
   - The SW serves `offline.html` from the precache: static, no JS bundle, about 1 kB.
   - Text (Indonesian, matching the UI): "Server Moyung Flow lokal tidak berjalan. Jalankan `moyung-flow` (atau `uv run moyung-flow`) di terminal, lalu halaman ini akan memuat ulang otomatis."
   - It shows the expected URL and port.
   - An inline 10-line script polls `fetch('/api/health', {cache:'no-store'})` every 2 s with backoff up to 10 s, then calls `location.reload()` on 200. `/api/health` exists (08 §0).
2. **Server dies while the app is open (SPA already loaded).**
   - A global connectivity banner in the App shell. It is driven by the SSE `EventSource` `onerror`/`onopen` (`App.tsx:173-179`) plus `call()` failures in `api.ts:111` (`TypeError: Failed to fetch` → `serverDown=true`).
   - The banner reads "Server lokal terputus — mencoba menyambung ulang…". Mutating buttons (Run, Save, Approve) are disabled while it shows. Read-only views keep the last data.
   - With 07 P3's SWR cache, tabs still render cached data.
   - On reconnect (`onopen`), call `reload()` once.
3. **Flaky responses.**
   - GETs: retry with jitter, 2 tries, 300/900 ms, only on network errors and 502/503, never on 4xx.
   - Mutations: never retry automatically. Surface `toastError` with a "Coba lagi" action.
   - Add a timeout via `AbortSignal.timeout(30000)` for GETs. Leave none on long-running POSTs such as `run`, because they are async server-side.
4. **`navigator.onLine` is irrelevant.** The backend is loopback, so there is no Wi-Fi dependency. Rely only on actual request and SSE failures.

```ts
// web/src/api.ts:111 — sketch
export const conn = createStore<'up' | 'down'>('up')
async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  for (let i = 0; ; i++) {
    try { const r = await fetch(`/api${path}`, { method, ... , signal: method === 'GET' ? AbortSignal.timeout(30_000) : undefined })
          conn.set('up'); return await handle<T>(r) }
    catch (e) { if (!(e instanceof TypeError) || method !== 'GET' || i >= 2) { if (e instanceof TypeError) conn.set('down'); throw e }
                await new Promise((r) => setTimeout(r, 300 * 3 ** i * (0.5 + Math.random()))) }
  }
}
```

## 6. Adaptive loading for weak desktops

New `web/src/device.ts`, evaluated once at boot:

```ts
type Nav = Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }
const n = navigator as Nav
const params = new URLSearchParams(location.search)
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
export const lite =
  params.has('lite') || localStorage.getItem('perf-lite') === '1' ||
  (n.hardwareConcurrency ?? 8) <= 4 || (n.deviceMemory ?? 8) <= 4 || !!n.connection?.saveData
export const device = {
  lite, reduced,
  lodZoom: lite ? 0.8 : 0.55,                    // switch to simplified nodes earlier
  minimapDefault: !lite,                         // minimap is off by default today (Flow.tsx:85); keep it unavailable-by-default in lite
  animatedEdges: !lite && !reduced,
  onlyVisible: (count: number) => count > (lite ? 60 : 150),
  prefetchIdle: !lite,                           // 07 P1: skip speculative chunk prefetch on weak/saveData
  keepAliveTabs: lite ? 1 : 3,                   // 07 P2: fewer hidden tabs kept in memory
}
if (lite) document.documentElement.dataset.lite = ''
```

Wiring:

| Setting | Where | Effect |
|---|---|---|
| `lodZoom` | `Flow.tsx:204` → `vp.zoom < device.lodZoom` | Fewer DOM details while panning big graphs |
| `onlyVisible` | `<ReactFlow onlyRenderVisibleElements={device.onlyVisible(laid.nodes.length)}>` (`Flow.tsx:277`) | Off-screen nodes are not rendered |
| `animatedEdges` | `flowLayout.ts` where `animated: true` is set on running edges, or via the CSS `html[data-lite]` rule in §3 | No infinite SVG repaint |
| minimap | `CanvasBar` toggle (`Flow.tsx:299`): in lite mode show a tooltip "berat di perangkat ini". `MiniMap` re-renders on every viewport change | Off by default already, so nothing changes by default |
| `prefetchIdle` | 07 P1 `idlePrefetch` | No background parse on weak CPUs / saveData |
| `keepAliveTabs` | 07 P2 `visited` set | Bounded memory on 4 GB machines |
| Settings toggle | `pages/Settings.tsx`: "Mode ringan" (auto / on / off) → `localStorage['perf-lite']` | The user can override the heuristic |

Caveats:
- `deviceMemory` is Chromium-only and capped at 8. `hardwareConcurrency` counts logical cores, so a 2c/4t laptop shows 4.
- The heuristic is deliberately conservative, and the toggle is the escape hatch.
- Firefox lacks `deviceMemory`; it falls back to cores only.

## 7. Expected improvements

| Metric | Measured today | After | Basis |
|---|---|---|---|
| Node click INP, 7-node demo, 1× | 32–64 ms [M] | ~20–35 ms | [E] F1+F2 |
| Node click INP, 7-node demo, 4× | 104–264 ms; long tasks up to 152 ms [M] | ~60–90 ms, no task >50 ms after F6 | [E] |
| Node click INP, 82-node project, 4× | 339 ms, 103 ms long task [03] | ~100–140 ms | [E] F1 (−70–80% canvas re-render) + F2/F5 (no Inspector remount) + F6 (panel deferred) |
| CPU per click by chunk, 4× | react/UI 85.6 ms, xyflow 33.9 ms [M] | ~35 ms / ~10 ms | [E] |
| Canvas nodes re-rendered per click | all (15 mutation records on 7 nodes) [M] | changed only (2 + dim flips) | [E] F1 |
| Copilot re-fetch on node change after opening it | chatLog + conversations re-fetched (remount) [code] | 0 | F2 |
| Return to Flow tab, 4× | 294 ms long task [03] | <50 ms | [E] 07 P2 |
| Runs history with 500 runs | all rendered [code] | 50 + "show all" | [E] |
| Chat log with 200 turns | all rendered [code] | last 40 + `content-visibility` | [E] |
| Pan/zoom on 300 nodes, lite device | all nodes + animated edges [code] | visible only, LOD at 0.8, static edges | [E] |
| Reduced-motion coverage | canvas only (`flow.css:73`) | global | code |
| Installable as a desktop window | no manifest, no SW [code: `web/index.html`] | yes on localhost (standalone, WCO later) | – |
| Server not running | browser `ERR_CONNECTION_REFUSED` | offline page with instructions + auto-reload on `/api/health` | – |
| Server dies mid-session | silent failures / toasts | banner, disabled mutations, auto-resync on SSE reopen | – |
| Warm start of the installed app (shell) | ~0 kB with 08's immutable cache | same; SW adds offline fallback only (no speed gain on loopback) | [08 M] |

## 8. Priority

| P | Item | Files | Effort |
|---|---|---|---|
| 1 | F1 node/edge identity cache + `onlyRenderVisibleElements` for big graphs | `web/src/pages/Flow.tsx:106-131,277` | S |
| 1 | F2 drop `key={selected}`; key only NodeForm | `Flow.tsx:314`, `components/inspector/Inspector.tsx` | XS |
| 2 | F6 `useDeferredValue` for Inspector inputs | `Flow.tsx:49,166-227` | XS |
| 2 | F4/F5 indexes, adjacency lineage, cached `resolve` | `Flow.tsx:90-105,166-173,320,326`, `components/NodeForm.tsx:15-43,96` | S |
| 2 | Global reduced-motion + lite CSS | `web/src/index.css` | XS |
| 3 | Connectivity banner + GET retry/timeout | `web/src/api.ts:111`, `web/src/App.tsx:173-179` | S |
| 3 | Runs cap 50, chat last-40 + `content-visibility` | `pages/Runs.tsx:236`, `components/copilot/Copilot.tsx` | XS |
| 3 | `device.ts` adaptive config + Settings toggle | new `web/src/device.ts`, `Flow.tsx:204,277`, `pages/Settings.tsx` | S |
| 4 | Manifest + icons + hand-written SW + offline page | `web/public/{manifest.webmanifest,sw.js,offline.html,icon-*.png}`, `web/index.html`, `web/vite.config.ts`, `web/src/main.tsx` | M |
| 5 | Window-controls-overlay header | App shell header CSS | S |
| 6 | F3 Copilot memo + selection store | `Flow.tsx:217-227`, `Copilot.tsx`, `lib.ts` | S |

Not recommended:
- `@tanstack/react-virtual`: caps already exist; it would cost a dependency and break find-in-page (§2).
- vite-plugin-pwa/workbox: a 40-line SW is enough (§4.2).
- Mobile layouts, RN/Flutter: N/A (§0).
- A dagre web worker: dagre is about 20% of the tab-return task (07).
