import '@xyflow/react/dist/style.css'
import {
  Background, BackgroundVariant, MiniMap, Panel, ReactFlow, useReactFlow, type Edge, type Node, type NodeChangeset, type NodeMouseHandler, type Viewport,
} from '@xyflow/react'
import {
  Braces, CheckCircle2, CircleAlert, ListOrdered, Lock, PanelLeft, PanelLeftClose, Play, Workflow,
} from 'lucide-react'
import { cn } from '@/utils'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tip } from '@/components/tip'
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { go, runBlockers, type JobCtx } from '../route'
import { FlowNode, NodeActions, type NodeAction } from '../components/FlowNode'
import { SideBar } from '../components/SideBar'
import { FlowEdge } from '../components/FlowEdge'
import { buildSuggestionPatch, describeNotice, reportLevel, suggestionLabel, summaryLevel } from '../runModel'
import { clearSuggestion, peekSuggestion } from '../suggest'
import { setCopilotSelection } from '../selection'
import { lodZoom, useLite, virtualizeAbove } from '../deviceTuning'

import { Inspector, type InspectorSection, type InspectorTab } from '../components/inspector/Inspector'
import { CanvasBar } from '../components/flow/CanvasBar'
import { FIT_VIEW } from '../components/flow/fitView'
import { RunRequestBanner } from '../components/flow/RunRequestBanner'
import { NodeSearch } from '../components/flow/NodeSearch'
import { StepList } from '../components/flow/StepList'
import { EmptyPipeline } from '../components/flow/EmptyPipeline'
import { WorkflowStatus } from '../components/flow/WorkflowStatus'
import type { Step } from '../components/NodeForm'
import { layout } from '../flowLayout'
import { buildAdjacency, lineageSplit } from '../lineage'
import type { FlowNodeCategory, FlowNodeDensity, FlowNodeType } from '../components/FlowNode'
import { ErrorBox, Loading } from '../ui'
import { toast, toastError, useAsync, useKey, useNarrow, useRun } from '../lib'
import { confirm } from '@/confirm'

type PlacedNode = FlowNodeType & { selected: boolean }
const Copilot = lazy(() => import('../components/copilot/Copilot').then((m) => ({ default: m.Copilot })))
const JsonEditor = lazy(() => import('../components/flow/JsonEditor').then((m) => ({ default: m.JsonEditor })))
const nodeTypes = { flow: FlowNode }
const edgeTypes = { labeled: FlowEdge }
const CAT_COLOR: Record<FlowNodeCategory, string> = {
  source: 'var(--cat-source)', step: 'var(--cat-step)', check: 'var(--cat-check)', output: 'var(--cat-output)', load: 'var(--cat-load)', ml: 'var(--cat-ml)',
}
const minimapColor = (n: Node) => CAT_COLOR[(n.data as { category?: FlowNodeCategory }).category ?? 'step']

export function FlowPage({ job, gates: allGates, reload }: JobCtx) {
  const loadGate = allGates.find((g) => g.checkpoint === 'before_load')
  const data = useAsync(async () => {
    const [graph, run, spec, nodes] = await Promise.all([api.flow(job.id), api.lastRun(job.id), api.spec(job.id), api.nodes()])
    const parsed = spec.text ? (JSON.parse(spec.text) as { steps?: Step[]; sources?: Record<string, Record<string, unknown>>; outputs?: Record<string, Record<string, unknown>> }) : {}
    return { graph, report: run.report, steps: parsed.steps ?? [], spec: parsed, catalog: nodes }
  }, [job.id, job.spec_version, job.runs.length])
  const [sug, setSug] = useState(() => peekSuggestion(job.id))
  useEffect(() => { clearSuggestion() }, [])
  const [selected, setSelectedRaw] = useState<string | null>(() => sug?.nodeId ?? null)
  const [ctxCleared, setCtxCleared] = useState(false)
  const formDirty = useRef(false)
  const selectedNow = useRef(selected)
  useEffect(() => { selectedNow.current = selected }, [selected])
  const onDirtyChange = useCallback((d: boolean) => { formDirty.current = d }, [])
  /** Resolves false when the user keeps unsaved edits (selection unchanged). */
  const setSelected = useCallback(async (id: string | null): Promise<boolean> => {
    if (id === selectedNow.current) return true
    if (formDirty.current && !(await confirm({
      title: 'Buang perubahan konfigurasi?',
      description: 'Konfigurasi node ini punya perubahan yang belum disimpan sebagai versi baru.',
      confirmLabel: 'Buang perubahan', tone: 'danger',
    }))) return false
    formDirty.current = false
    selectedNow.current = id
    setSelectedRaw(id); setCtxCleared(false)
    return true
  }, [])
  const [reveal, setReveal] = useState(0)
  const narrow = useNarrow()
  const [view, setView] = useState<'diagram' | 'list'>(() => (narrow ? 'list' : 'diagram'))
  const [tab, setTab] = useState<InspectorTab>('detail')
  const [focus, setFocus] = useState<{ section: InspectorSection; n: number } | null>(null)
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(null)
  const [density, setDensity] = useState<FlowNodeDensity>(() => (localStorage.getItem('flow-density') === 'compact' ? 'compact' : 'detailed'))
  useEffect(() => { localStorage.setItem('flow-density', density) }, [density])
  const [editing, setEditing] = useState(false)
  const [validation, setValidation] = useState<{ ok: boolean; text: string } | null>(null)

  const laid = useMemo(
    () => (data.data ? layout(data.data.graph, data.data.report, !!loadGate?.blocking, density, { loads: job.loads, running: job.running }) : { nodes: [], edges: [] }),
    [data.data, loadGate?.blocking, density, job.loads, job.running],
  )
  const posKey = `flow-pos:${job.id}`
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>(() => {
    try { return JSON.parse(localStorage.getItem(posKey) ?? '{}') } catch { return {} }
  })
  useEffect(() => { localStorage.setItem(posKey, JSON.stringify(moved)) }, [posKey, moved])
  const [layoutTick, setLayoutTick] = useState(0)
  const lite = useLite()
  const [minimap, setMinimap] = useState(false)
  const [lod, setLod] = useState(false)
  const [live, setLive] = useState<Record<string, { x: number; y: number }>>({})
  const [dims, setDims] = useState<Record<string, { width: number; height: number }>>({})
  // Lineage of the selection: every table upstream and downstream of it. Everything else is dimmed.
  const adjacency = useMemo(() => buildAdjacency(laid.edges), [laid.edges])
  const lineage = useMemo(() => (selected ? lineageSplit(adjacency, selected) : null), [selected, adjacency])
  // Identity caches: an unchanged node/edge keeps its object, so memoized FlowNode/FlowEdge skip rendering on a click.
  const [nodeCache] = useState(() => new Map<string, { key: string; src: FlowNodeType; node: PlacedNode }>())
  const [edgeCache] = useState(() => new Map<string, { key: string; src: Edge; edge: Edge }>())
  const placed = useMemo(
    () => laid.nodes.map((n) => {
      const d = dims[n.id]
      const pos = moved[n.id] ?? n.position
      const sel = n.id === selected
      const rel = !lineage || sel ? undefined : lineage.up.has(n.id) ? 'up' as const : lineage.down.has(n.id) ? 'down' as const : undefined
      const dim = !!lineage && !sel && !rel
      const key = `${pos.x},${pos.y}|${d?.width},${d?.height}|${+dim}|${+sel}|${rel}`
      const hit = nodeCache.get(n.id)
      if (hit && hit.src === n && hit.key === key) return hit.node
      const node: PlacedNode = {
        ...n,
        position: pos,
        selected: sel,
        data: dim ? { ...n.data, dim: true } : rel ? { ...n.data, rel } : n.data,
        ...(d ? { measured: d } : {}),
      }
      nodeCache.set(n.id, { key, src: n, node })
      return node
    }),
    [laid, moved, dims, selected, lineage, nodeCache],
  )
  // While dragging only the dragged nodes get new objects, so the memoized FlowNodes of the rest skip rendering.
  const nodes = useMemo(
    () => (Object.keys(live).length ? placed.map((n) => (live[n.id] ? { ...n, position: live[n.id] } : n)) : placed),
    [placed, live],
  )
  const edges = useMemo(
    () => laid.edges.map((raw) => {
      const e = lite && raw.animated ? { ...raw, animated: false } : raw
      if (!lineage || !selected) return e
      const upE = lineage.up.has(e.source) && (e.target === selected || lineage.up.has(e.target))
      const downE = lineage.down.has(e.target) && (e.source === selected || lineage.down.has(e.source))
      const key = upE ? 'e-active e-up' : downE ? 'e-active e-down' : 'e-dim'
      const hit = edgeCache.get(e.id)
      if (hit && hit.src === e && hit.key === key) return hit.edge
      const edge = { ...e, className: cn(e.className, key) }
      edgeCache.set(e.id, { key, src: e, edge })
      return edge
    }),
    [laid.edges, lineage, selected, edgeCache, lite],
  )
  const onNodesChange = useCallback((changes: NodeChangeset<FlowNodeType & { selected: boolean }>) => {
    const dim = changes.getByType('dimensions').filter((c) => c.dimensions)
    if (dim.length) setDims((d) => ({ ...d, ...Object.fromEntries(dim.map((c) => [c.id, c.dimensions!])) }))
    const pos = changes.getByType('position').filter((c) => c.position)
    const dragging = pos.filter((c) => c.dragging !== false)
    const done = pos.filter((c) => c.dragging === false)
    if (dragging.length) setLive((l) => ({ ...l, ...Object.fromEntries(dragging.map((c) => [c.id, c.position!])) }))
    if (done.length) {
      setMoved((m) => ({ ...m, ...Object.fromEntries(done.map((c) => [c.id, c.position!])) }))
      setLive((l) => { const r = { ...l }; done.forEach((c) => delete r[c.id]); return r })
    }
  }, [])
  const onNode: NodeMouseHandler = useCallback((_, n) => { void setSelected(n.id).then((ok) => { if (ok) setTab('detail') }) }, [setSelected])
  const pickNode = useCallback(async (id: string) => {
    const ok = await setSelected(id)
    if (ok) { setTab('detail'); setReveal((r) => r + 1) }
    return ok
  }, [setSelected])
  const onAction = useCallback(async (action: NodeAction, id: string) => {
    if (!(await setSelected(id))) return
    setReveal((r) => r + 1)
    if (action === 'copilot') {
      const label = laid.nodes.find((n) => n.id === id)?.data.label ?? id
      setSeed((x) => ({ text: `Tentang node "${label}": `, n: (x?.n ?? 0) + 1 }))
      setTab('copilot')
    } else {
      setTab('detail')
      setFocus((f) => ({ section: action === 'properties' ? 'config' : 'run', n: (f?.n ?? 0) + 1 }))
    }
  }, [laid.nodes, setSelected])

  const validate = useCallback(async () => {
    try {
      const r = await api.validate(job.id)
      setValidation(r)
      toast(r.ok ? 'validasi lolos' : 'validasi menemukan masalah')
    } catch (e) { toastError(e) }
  }, [job.id])
  useKey('v', validate, !!job.spec_version && !editing)

  // The canvas highlight uses `selected` (first frame); the side panel follows with `inspected` in an interruptible render.
  const inspected = useDeferredValue(selected)
  const idx = useMemo(() => {
    const d = data.data
    if (!d) return null
    return {
      graph: new Map(d.graph.nodes.map((n) => [n.id, n])),
      step: new Map(d.steps.map((st) => [`step:${st.id}`, st])),
      catalog: new Map(d.catalog.map((c) => [c.name, c])),
      view: new Map(laid.nodes.map((n) => [n.id, n])),
    }
  }, [data.data, laid.nodes])
  const selNode = inspected ? idx?.graph.get(inspected) : undefined
  const selStep = inspected ? idx?.step.get(inspected) : undefined
  const checksOn = useMemo(() => {
    const d = data.data
    if (!selNode || !d?.report) return []
    const names = new Set(d.graph.nodes.filter((n) => n.kind === 'check' && n.data.table === selNode.label).map((n) => n.label))
    return d.report.checks.filter((c) => names.has(c.name))
  }, [data.data, selNode])

  const suggestionView = useMemo(() => {
    if (!sug?.notice || !data.data || inspected !== sug.nodeId) return undefined
    const notice = sug.notice
    const built = buildSuggestionPatch(data.data.spec, notice)
    const d = describeNotice(notice)
    return {
      title: d.title,
      impact: d.impact,
      label: suggestionLabel(notice) ?? 'Terapkan saran',
      preview: 'preview' in built ? built.preview : '',
      error: 'error' in built ? built.error : undefined,
      onApply: async () => {
        if (!('patch' in built)) return built.error
        try {
          const r = await api.patchSpec(job.id, built.patch, built.note)
          toast(String(r.text ?? 'tersimpan').split('\n')[0])
          setSug(null)
          reload()
          return null
        } catch (e) { return (e as Error).message }
      },
      onDismiss: () => setSug(null),
    }
  }, [sug, data.data, inspected, job.id, reload])

  const gateKey = runBlockers(allGates).map((g) => g.checkpoint).join('\n')
  const gates = useMemo(() => (gateKey ? gateKey.split('\n') : []), [gateKey])
  const last = job.runs.at(-1)
  const summary = useMemo(() => ({ nodes: laid.nodes, waiting: gates.length, lastStatus: last?.status }), [laid.nodes, gates.length, last?.status])
  const onPaneClick = useCallback(() => { setSelected(null) }, [setSelected])
  const onViewportChange = useCallback((vp: Viewport) => { const l = vp.zoom < lodZoom(lite); setLod((p) => (p === l ? p : l)) }, [lite])
  const toggleMinimap = useCallback(() => setMinimap((m) => !m), [])
  const autoLayout = useCallback(() => setMoved({}), [])
  const toggleDensity = useCallback(() => { setDensity((d) => (d === 'compact' ? 'detailed' : 'compact')); setMoved({}) }, [])
  const onSave = useCallback(async (st: Step, note: string) => {
    try {
      const r = await api.patchSpec(job.id, { steps: [st] }, note)
      toast(String(r.text ?? 'tersimpan').split('\n')[0])
      reload()
      return null
    } catch (e) { return (e as Error).message }
  }, [job.id, reload])
  const copilotCtx = useMemo(() => ({ job, gates: allGates, reload }), [job, allGates, reload])
  const copilotSel = useMemo(
    () => (inspected && !ctxCleared && selNode ? { id: inspected, label: selNode.label, kind: selNode.kind } : null),
    [inspected, ctxCleared, selNode],
  )
  const clearNode = useCallback(() => setCtxCleared(true), [])
  const selectFromCopilot = useCallback((id: string) => { setSelected(id); setCtxCleared(false); setTab('detail') }, [setSelected])
  const report = data.data?.report ?? null
  const copilot = useMemo(() => (
    <Suspense fallback={<Loading />}><Copilot ctx={copilotCtx} seed={seed} report={report} onClearNode={clearNode} onSelectNode={selectFromCopilot} /></Suspense>
  ), [copilotCtx, seed, report, clearNode, selectFromCopilot])
  useEffect(() => { setCopilotSelection(copilotSel); return () => setCopilotSelection(null) }, [copilotSel])
  const lastLevel = last && data.data?.report ? reportLevel(data.data.report) : last ? summaryLevel(last) : { level: 'ok' as const, label: '' }

  const sep = <span className="mx-1 h-4 w-px flex-none bg-border max-sm:hidden" aria-hidden />
  const toolbar = (
    <div className="absolute top-3 right-3 z-10 flex max-w-[calc(100%-1.5rem)] items-center gap-0.5 rounded-panel border border-border-strong bg-surface p-1 shadow-[var(--shadow-pop)] max-md:static max-md:order-first max-md:max-w-none max-md:flex-none max-md:flex-wrap max-md:justify-end max-md:rounded-none max-md:border-0 max-md:border-b max-md:shadow-none" role="toolbar" aria-label="Perintah workflow">
      <WorkflowStatus job={job} level={last ? lastLevel : undefined} />
      {laid.nodes.length > 0 && (
        <>
          <span className="mx-1 h-4 w-px flex-none bg-border max-sm:hidden" aria-hidden />
          <div className="inline-flex" role="radiogroup" aria-label="Tampilan pipeline">
            {([['diagram', 'Diagram', Workflow], ['list', 'Daftar langkah', ListOrdered]] as const).map(([k, l, I]) => (
              <Tip key={k} content={l}>
                <button type="button" role="radio" aria-checked={view === k} onClick={() => setView(k)}
                  className={cn('inline-flex size-[var(--control-h)] items-center justify-center rounded-control transition-colors', view === k ? 'bg-raised text-t1' : 'text-t3 hover:text-t1')}>
                  <I className="size-4" aria-hidden /><span className="sr-only">{l}</span>
                </button>
              </Tip>
            ))}
          </div>
        </>
      )}
      {sep}
      {validation && (
        <Tip content={validation.text}>
          <span className={cn('inline-flex flex-none items-center gap-1 px-1 text-caption font-medium', validation.ok ? 'text-success' : 'text-error')} tabIndex={0}>
            {validation.ok ? <CheckCircle2 className="size-3.5" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
            <span className="max-xl:sr-only">{validation.ok ? 'Validasi lolos' : 'Validasi gagal'}</span>
          </span>
        </Tip>
      )}
      <Tip content={<>Periksa spec terhadap file tanpa menjalankan <Kbd>V</Kbd></>}>
        <Button variant="ghost" size="md" className="text-t2" onClick={validate} disabled={!job.spec_version}><CheckCircle2 /><span className="max-lg:sr-only">Validasi</span></Button>
      </Tip>
      <Tip content="Edit spec sebagai JSON">
        <Button variant="ghost" size="md" className="text-t2" onClick={() => setEditing(true)}><Braces /><span className="max-lg:sr-only">Edit JSON</span></Button>
      </Tip>
      <RunButton job={job} reload={reload} blockers={gates} shortcut={!editing} />
    </div>
  )

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 items-stretch">
          <div className={cn('flow-wrap max-md:flex max-md:flex-col', lod && 'lod')}>
            {data.loading && !data.data ? <Loading /> : data.error ? <ErrorBox error={data.error} onRetry={data.reload} />
              : !laid.nodes.length ? (
                <EmptyPipeline files={job.files.length} onUpload={() => go(job.id, 'discovery')}
                  onCopilot={() => { setTab('copilot'); setReveal((r) => r + 1) }} onJson={() => setEditing(true)} />
              ) : view === 'list' ? (
                <StepList nodes={laid.nodes} edges={laid.edges} selected={selected} onPick={pickNode} />
              ) : (
                <NodeActions.Provider value={onAction}>
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  edgeTypes={edgeTypes}
                  onNodeClick={onNode}
                  onPaneClick={onPaneClick}
                  onNodesChange={onNodesChange}
                  onViewportChange={onViewportChange}
                  nodesConnectable={false}
                  nodesDraggable
                  fitView
                  fitViewOptions={FIT_VIEW}
                  minZoom={0.3}
                  onlyRenderVisibleElements={laid.nodes.length > virtualizeAbove(lite)}
                >
                  <FitOnChange deps={[density, laid.nodes.length, layoutTick, Object.keys(dims).length]} />
                  <CanvasKeys />
                  <Panel position="top-left" className="!z-20 !m-3">
                    <NodeSearch nodes={laid.nodes} onPick={pickNode} />
                  </Panel>
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--grid-dot)" />
                  {minimap && !lite && (
                    <MiniMap position="bottom-left" className="!mb-[68px] !ml-4" pannable zoomable
                      maskColor="color-mix(in srgb, var(--canvas-deep) 70%, transparent)" nodeColor={minimapColor} nodeBorderRadius={3} />
                  )}
                  <Panel position="bottom-left" className="!m-4">
                    <CanvasBar minimap={minimap} onMinimap={toggleMinimap}
                      dirty={Object.keys(moved).length > 0} onAutoLayout={autoLayout}
                      density={density} onDensity={toggleDensity} />
                  </Panel>
                </ReactFlow>
                </NodeActions.Provider>
              )}
            {toolbar}
            {job.run_requests.length > 0 && <RunRequestBanner job={job} reload={reload} blockers={gates} />}
          </div>
          <SideBar
            id="flow-inspector" label="panel samping" ariaLabel="Panel samping" side="left" icon={PanelLeft} defaultWidth="lg"
            className="order-first" onLayout={() => setLayoutTick((n) => n + 1)} openSignal={reveal}
          >
            {({ close }) => (
            <Inspector
              onDirtyChange={onDirtyChange}
              tab={tab}
              onTab={setTab}
              extra={<><Tip content="Tutup panel samping"><Button variant="ghost" size="icon-sm" className="text-t3" aria-label="Tutup panel samping" onClick={close}><PanelLeftClose /></Button></Tip></>}
              node={selNode}
              view={inspected ? idx?.view.get(inspected) : undefined}
              report={report}
              lastRun={last}
              validation={validation}
              summary={summary}
              history={job.runs}
              jobId={job.id}
              step={selStep}
              info={selStep ? idx?.catalog.get(selStep.node) : undefined}
              checksOn={checksOn}
              requests={job.run_requests.length}
              focus={focus}
              onClose={onPaneClick}
              copilot={copilot}
              suggestion={suggestionView}
              onSave={onSave}
            />
            )}
          </SideBar>
        </div>
      </div>
      {editing && <Suspense fallback={null}><JsonEditor job={job} onClose={(saved) => { setEditing(false); if (saved) reload() }} /></Suspense>}
    </>
  )
}

function RunButton({ job, reload, blockers: gates, shortcut }: { job: JobCtx['job']; reload: () => void; blockers: string[]; shortcut: boolean }) {
  const [busy, run] = useRun(job, reload)
  const start = useCallback(() => {
    if (!job.spec_version || job.running || busy) return
    run()
  }, [job.spec_version, job.running, busy, run])
  useKey('r', start, shortcut && !!job.spec_version && !gates.length && !job.running)
  const label = `Jalankan${job.spec_version ? ` v${job.spec_version}` : ''}`
  if (gates.length > 0) {
    // Not a dead disabled button: say why, and take the user to where it can be unblocked.
    return (
      <Tip content={<>Setujui dulu: <span className="font-mono">{gates.join(', ')}</span></>}>
        <Button variant="blocked" size="md" onClick={() => go(job.id, 'approvals')}>
          <Lock />{label}
        </Button>
      </Tip>
    )
  }
  return (
    <Tip content={<>Jalankan spec yang tersimpan <Kbd>R</Kbd></>}>
      <Button size="md" onClick={start} disabled={!job.spec_version || job.running || busy}>
        <Play />{job.running ? 'Berjalan...' : label} <Kbd className="max-md:hidden">R</Kbd>
      </Button>
    </Tip>
  )
}

/** Canvas shortcuts (never while typing or in a dialog, see useKey): F fit, + / - zoom. */
function CanvasKeys() {
  const rf = useReactFlow()
  useKey('f', useCallback(() => { void rf.fitView({ ...FIT_VIEW, duration: 200 }) }, [rf]))
  useKey('+', useCallback(() => { void rf.zoomIn({ duration: 150 }) }, [rf]))
  useKey('=', useCallback(() => { void rf.zoomIn({ duration: 150 }) }, [rf]))
  useKey('-', useCallback(() => { void rf.zoomOut({ duration: 150 }) }, [rf]))
  return null
}

/** Fit once the canvas has its real size and again when the node geometry changes (density, new graph). */
function FitOnChange({ deps }: { deps: unknown[] }) {
  const rf = useReactFlow()
  useEffect(() => {
    const t = window.setTimeout(() => rf.fitView({ ...FIT_VIEW, duration: 200 }), 120)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return null
}
