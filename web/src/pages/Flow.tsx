import '@xyflow/react/dist/style.css'
import {
  Background, BackgroundVariant, MiniMap, Panel, ReactFlow, useReactFlow, type Edge, type Node, type NodeChangeset, type NodeMouseHandler, type Viewport,
} from '@xyflow/react'
import {
  Braces, CheckCircle2, CircleAlert, Clock, Lock, PanelLeft, PanelLeftClose, PanelRight, PanelRightClose, Play, Workflow, Bot,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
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
import type { Step } from '../components/NodeForm'
import { layout } from '../flowLayout'
import { buildAdjacency, lineageOf } from '../lineage'
import type { FlowNodeCategory, FlowNodeDensity, FlowNodeType } from '../components/FlowNode'
import { Callout, Empty, ErrorBox, Loading } from '../ui'
import { fmtDur, fmtTime, toast, toastError, useAsync, useKey, useRun } from '../lib'
import { confirm } from '@/confirm'

type PlacedNode = FlowNodeType & { selected: boolean }
const Copilot = lazy(() => import('../components/copilot/Copilot').then((m) => ({ default: m.Copilot })))
const JsonEditor = lazy(() => import('../components/flow/JsonEditor').then((m) => ({ default: m.JsonEditor })))
const nodeTypes = { flow: FlowNode }
const edgeTypes = { labeled: FlowEdge }
const CAT_COLOR: Record<FlowNodeCategory, string> = {
  source: '#5b9cff', step: '#a78bfa', check: '#34c797', output: '#2bb3a8', load: '#7fd1ec', ml: '#d9a441',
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
  const setSelected = useCallback(async (id: string | null) => {
    if (id === selectedNow.current) return
    if (formDirty.current && !(await confirm({
      title: 'Buang perubahan konfigurasi?',
      description: 'Konfigurasi node ini punya perubahan yang belum disimpan sebagai versi baru.',
      confirmLabel: 'Buang', tone: 'danger',
    }))) return
    formDirty.current = false
    setSelectedRaw(id); setCtxCleared(false)
  }, [])
  const [tab, setTab] = useState<InspectorTab>('detail')
  const [focus, setFocus] = useState<{ section: InspectorSection; n: number } | null>(null)
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(null)
  const [density, setDensity] = useState<FlowNodeDensity>(() => (localStorage.getItem('flow-density') === 'compact' ? 'compact' : 'detailed'))
  useEffect(() => { localStorage.setItem('flow-density', density) }, [density])
  const [editing, setEditing] = useState(false)
  const [validation, setValidation] = useState<{ ok: boolean; text: string } | null>(null)

  const laid = useMemo(
    () => (data.data ? layout(data.data.graph, data.data.report, !!loadGate?.blocking, density) : { nodes: [], edges: [] }),
    [data.data, loadGate?.blocking, density],
  )
  const posKey = `flow-pos:${job.id}`
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>(() => {
    try { return JSON.parse(localStorage.getItem(posKey) ?? '{}') } catch { return {} }
  })
  useEffect(() => { localStorage.setItem(posKey, JSON.stringify(moved)) }, [posKey, moved])
  const [dock, setDock] = useState<'left' | 'right'>(() => (localStorage.getItem('flow-side-dock') === 'left' ? 'left' : 'right'))
  useEffect(() => { localStorage.setItem('flow-side-dock', dock) }, [dock])
  const [layoutTick, setLayoutTick] = useState(0)
  const lite = useLite()
  const [minimap, setMinimap] = useState(false)
  const [lod, setLod] = useState(false)
  const [live, setLive] = useState<Record<string, { x: number; y: number }>>({})
  const [dims, setDims] = useState<Record<string, { width: number; height: number }>>({})
  // Lineage of the selection: every table upstream and downstream of it. Everything else is dimmed.
  const adjacency = useMemo(() => buildAdjacency(laid.edges), [laid.edges])
  const lineage = useMemo(() => (selected ? lineageOf(adjacency, selected) : null), [selected, adjacency])
  // Identity caches: an unchanged node/edge keeps its object, so memoized FlowNode/FlowEdge skip rendering on a click.
  const [nodeCache] = useState(() => new Map<string, { key: string; src: FlowNodeType; node: PlacedNode }>())
  const [edgeCache] = useState(() => new Map<string, { key: string; src: Edge; edge: Edge }>())
  const placed = useMemo(
    () => laid.nodes.map((n) => {
      const d = dims[n.id]
      const pos = moved[n.id] ?? n.position
      const dim = !!lineage && !lineage.has(n.id)
      const sel = n.id === selected
      const key = `${pos.x},${pos.y}|${d?.width},${d?.height}|${+dim}|${+sel}`
      const hit = nodeCache.get(n.id)
      if (hit && hit.src === n && hit.key === key) return hit.node
      const node: PlacedNode = {
        ...n,
        position: pos,
        selected: sel,
        data: dim ? { ...n.data, dim: true } : n.data,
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
      if (!lineage) return e
      const on = lineage.has(e.source) && lineage.has(e.target)
      const key = on ? 'on' : 'dim'
      const hit = edgeCache.get(e.id)
      if (hit && hit.src === e && hit.key === key) return hit.edge
      const edge = { ...e, className: cn(e.className, on ? 'e-active' : 'e-dim') }
      edgeCache.set(e.id, { key, src: e, edge })
      return edge
    }),
    [laid.edges, lineage, edgeCache, lite],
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
  const onNode: NodeMouseHandler = useCallback((_, n) => { setSelected(n.id); setTab('detail') }, [setSelected])
  const onAction = useCallback((action: NodeAction, id: string) => {
    setSelected(id)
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
    if (!sug || !data.data || inspected !== sug.nodeId) return undefined
    const built = buildSuggestionPatch(data.data.spec, sug.notice)
    const d = describeNotice(sug.notice)
    return {
      title: d.title,
      impact: d.impact,
      label: suggestionLabel(sug.notice) ?? 'Terapkan saran',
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
  const toggleDock = useCallback(() => setDock((d) => (d === 'left' ? 'right' : 'left')), [])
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

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-12 flex-none items-center gap-3 border-b px-6">
          <Badge variant="neutral" className="font-mono">{job.spec_version ? `spec v${job.spec_version}` : 'belum ada spec'}</Badge>
          {last && (
            <Tip content={`Dijalankan ${fmtTime(last.at)}, ${fmtDur(last.seconds)}`}>
              <Badge asChild dot variant={lastLevel.level === 'ok' ? 'success' : lastLevel.level === 'failed' ? 'error' : 'warning'}>
                <a href={`#/${encodeURIComponent(job.id)}/runs`}>Run terakhir {last.ref ?? ''}: {lastLevel.label}</a>
              </Badge>
            </Tip>
          )}
          {validation && (
            <Badge variant={validation.ok ? 'success' : 'error'}>{validation.ok ? <CheckCircle2 /> : <CircleAlert />}{validation.ok ? 'Validasi lolos' : 'Validasi gagal'}</Badge>
          )}
          {gates.length > 0 && (
            <Tip content={<>Menahan run: <span className="font-mono">{gates.join(', ')}</span></>}>
              <Badge asChild variant="warning"><a href={`#/${encodeURIComponent(job.id)}/approvals`}><Clock />Menunggu {gates.length} persetujuan</a></Badge>
            </Tip>
          )}
          <span className="flex-1" />
          <Tip content={<>Periksa spec terhadap file tanpa menjalankan <Kbd>V</Kbd></>}>
            <Button variant="outline" size="md" onClick={validate} disabled={!job.spec_version}><CheckCircle2 />Validasi <Kbd>V</Kbd></Button>
          </Tip>
          <Button variant="ghost" size="md" className="text-t2" onClick={() => setEditing(true)}><Braces />Edit JSON</Button>
          <RunButton job={job} reload={reload} blockers={gates} shortcut={!editing} />
        </div>
        {job.last_run_error && (
          <Callout tone="error" icon={CircleAlert} role="alert" className="mx-6 mt-3">
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-semibold text-error">Run terakhir ditolak moyung <span className="font-mono text-caption font-normal text-t3">{fmtTime(job.last_run_error.at)}</span></div>
                <pre className="m-0 mt-1 font-mono text-xs whitespace-pre-wrap text-t1">{job.last_run_error.text}</pre>
              </div>
              <Button asChild variant="outline" size="md"><a href={`#/${encodeURIComponent(job.id)}/approvals`}>Buka Persetujuan</a></Button>
            </div>
          </Callout>
        )}
        <div className="flex min-h-0 flex-1 items-stretch">
          <div className={cn('flow-wrap', lod && 'lod')}>
            {data.loading && !data.data ? <Loading /> : data.error ? <ErrorBox error={data.error} onRetry={data.reload} />
              : !laid.nodes.length ? (
                <Empty center icon={Workflow} title="Belum ada pipeline" action={<Button size="md" onClick={() => setTab('copilot')}><Bot />Minta co-pilot membuat spec</Button>}>
                  Unggah file di Eksplorasi, lalu tulis spec lewat Edit JSON atau minta co-pilot.
                </Empty>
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
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--grid-dot)" />
                  {minimap && !lite && (
                    <MiniMap position="bottom-left" className="!mb-[68px] !ml-4" pannable zoomable
                      maskColor="rgb(13 16 20 / 0.7)" nodeColor={minimapColor} nodeBorderRadius={3} />
                  )}
                  <Panel position="bottom-left" className="!m-4">
                    <CanvasBar minimap={minimap} onMinimap={toggleMinimap}
                      dirty={Object.keys(moved).length > 0} onAutoLayout={autoLayout}
                      density={density} onDensity={toggleDensity} />
                  </Panel>
                </ReactFlow>
                </NodeActions.Provider>
              )}
            {job.run_requests.length > 0 && <RunRequestBanner job={job} reload={reload} blockers={gates} />}
          </div>
          <SideBar
            id="flow-inspector" label="panel samping" ariaLabel="Panel samping" side={dock} icon={PanelRight} defaultWidth="lg"
            className={dock === 'left' ? 'order-first' : undefined} onLayout={() => setLayoutTick((n) => n + 1)}
          >
            {({ close }) => (
            <Inspector
              onDirtyChange={onDirtyChange}
              tab={tab}
              onTab={setTab}
              extra={<><Tip content={dock === 'left' ? 'Pindahkan panel ke kanan' : 'Pindahkan panel ke kiri'}><Button variant="ghost" size="sm" className="ml-auto" aria-label="Pindahkan panel samping" onClick={toggleDock}>{dock === 'left' ? <PanelRight /> : <PanelLeft />}</Button></Tip><Tip content="Tutup panel samping"><Button variant="ghost" size="icon-sm" className="text-t3" aria-label="Tutup panel samping" onClick={close}>{dock === 'left' ? <PanelLeftClose /> : <PanelRightClose />}</Button></Tip></>}
              node={selNode}
              view={inspected ? idx?.view.get(inspected) : undefined}
              report={report}
              lastRun={last}
              validation={validation}
              summary={summary}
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
        <Play />{job.running ? 'Berjalan...' : label} <Kbd>R</Kbd>
      </Button>
    </Tip>
  )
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
