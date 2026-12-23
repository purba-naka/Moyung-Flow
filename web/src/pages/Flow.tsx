import '@xyflow/react/dist/style.css'
import { Background, BackgroundVariant, MiniMap, Panel, ReactFlow, useReactFlow, type Node, type NodeMouseHandler, type ReactFlowInstance, type Viewport } from '@xyflow/react'
import { Braces, CheckCircle2, CircleAlert, ListOrdered, Lock, MessageSquareText, Play, Workflow, X } from 'lucide-react'
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { cn } from '@/utils'
import { confirm } from '@/confirm'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tip } from '@/components/tip'
import { api } from '../api'
import { countDecisions, go, runBlockers, type JobCtx } from '../route'
import { buildSuggestionPatch, describeNotice, suggestionLabel } from '../runModel'
import { clearSuggestion, peekSuggestion } from '../suggest'
import { setCopilotSelection } from '../selection'
import { takeFixRequest } from '../fixRequest'
import { lodZoom, useLite, virtualizeAbove } from '../deviceTuning'
import { toast, toastError, useAsync, useKey, useNarrow, useRun } from '../lib'
import { layout } from '../flowLayout'
import { ErrorBox, Loading } from '../ui'
import { FlowNode, type FlowNodeDensity, type FlowNodeStatus, type FlowNodeType } from '../components/FlowNode'
import { FlowEdge } from '../components/FlowEdge'
import { SideBar } from '../components/SideBar'
import { Inspector, type InspectorTab } from '../components/inspector/Inspector'
import type { Step } from '../components/NodeForm'
import { CanvasBar } from '../components/flow/CanvasBar'
import { DataDock, type Validation } from '../components/flow/DataDock'
import { EmptyPipeline } from '../components/flow/EmptyPipeline'
import { NodeSearch } from '../components/flow/NodeSearch'
import { RunRequestBanner } from '../components/flow/RunRequestBanner'
import { StepList } from '../components/flow/StepList'
import { FIT_ALL, boxOfNode, openingView, panInto } from '../components/flow/fitView'
import { useCanvasGraph, type PlacedNode } from '../components/flow/useCanvasGraph'
import { TopActions } from '../components/shell/slot'

const Copilot = lazy(() => import('../components/copilot/Copilot').then((m) => ({ default: m.Copilot })))
const JsonEditor = lazy(() => import('../components/flow/JsonEditor').then((m) => ({ default: m.JsonEditor })))
const nodeTypes = { flow: FlowNode }
const edgeTypes = { labeled: FlowEdge }
/** The minimap answers one question: where is the problem. */
const minimapColor = (n: Node) => {
  const s = (n.data as { status?: FlowNodeStatus }).status
  return s === 'failed' ? 'var(--state-failed)' : s === 'waiting' ? 'var(--state-waiting)' : 'var(--edge)'
}

type SpecShape = { steps?: Step[]; sources?: Record<string, Record<string, unknown>>; outputs?: Record<string, Record<string, unknown>> }

export function FlowPage({ job, gates: allGates, reload }: JobCtx) {
  const loadGate = allGates.find((g) => g.checkpoint === 'before_load')
  const data = useAsync(async () => {
    const [graph, run, spec, nodes] = await Promise.all([api.flow(job.id), api.lastRun(job.id), api.spec(job.id), api.nodes()])
    const parsed = spec.text ? (JSON.parse(spec.text) as SpecShape) : {}
    return { graph, report: run.report, steps: parsed.steps ?? [], spec: parsed, catalog: nodes }
  }, [job.id, job.spec_version, job.runs.length])
  const [sug, setSug] = useState(() => peekSuggestion(job.id))
  useEffect(() => { clearSuggestion() }, [])

  /* ---------- selection and the right panel ---------- */
  const [selected, setSelectedRaw] = useState<string | null>(() => sug?.nodeId ?? null)
  const [panel, setPanel] = useState(() => !!sug)
  const [tab, setTab] = useState<InspectorTab>('detail')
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
  const pickNode = useCallback(async (id: string) => {
    const ok = await setSelected(id)
    if (ok) { setTab('detail'); setPanel(true) }
    return ok
  }, [setSelected])
  const onNode: NodeMouseHandler = useCallback((_, n) => { void pickNode(n.id) }, [pickNode])
  /** Leaves the node. The panel stays only when it is showing the co-pilot. */
  const deselect = useCallback(async () => {
    if (await setSelected(null)) setPanel((open) => open && tab === 'copilot')
  }, [setSelected, tab])
  const closePanel = useCallback(async () => { if (await setSelected(null)) setPanel(false) }, [setSelected])
  const openCopilot = useCallback(() => { setTab('copilot'); setPanel(true) }, [])

  const narrow = useNarrow()
  const [view, setView] = useState<'diagram' | 'list'>(() => (narrow ? 'list' : 'diagram'))
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(null)
  // Runs again each time this kept page is shown, so a request made meanwhile on Persetujuan is picked up.
  useEffect(() => {
    const text = takeFixRequest(job.id)
    if (!text) return
    setSeed((x) => ({ text, n: (x?.n ?? 0) + 1 }))
    openCopilot()
  }, [job.id, openCopilot])
  const [density, setDensity] = useState<FlowNodeDensity>(() => (localStorage.getItem('flow-density') === 'compact' ? 'compact' : 'detailed'))
  useEffect(() => { localStorage.setItem('flow-density', density) }, [density])
  const [editing, setEditing] = useState(false)
  const [validation, setValidation] = useState<Validation>(null)

  /* ---------- canvas ---------- */
  const laid = useMemo(
    () => (data.data ? layout(data.data.graph, data.data.report, !!loadGate?.blocking, density, { loads: job.loads, running: job.running }) : { nodes: [], edges: [] }),
    [data.data, loadGate?.blocking, density, job.loads, job.running],
  )
  const lite = useLite()
  const { nodes, edges, onNodesChange, resetPositions, isMoved } = useCanvasGraph(job.id, laid, selected, lite)
  const canvas = useRef<HTMLDivElement>(null)
  const [minimap, setMinimap] = useState(false)
  const [lod, setLod] = useState(false)
  const [lodFont, setLodFont] = useState(20)
  const onViewportChange = useCallback((vp: Viewport) => {
    const l = vp.zoom < lodZoom(lite)
    setLod(l)
    // Names keep about 11px on screen while zooming out, in steps so a pinch does not restyle every frame.
    if (l) setLodFont(Math.min(40, Math.max(20, Math.ceil(11 / vp.zoom / 4) * 4)))
  }, [lite])
  const toggleMinimap = useCallback(() => setMinimap((m) => !m), [])
  const toggleDensity = useCallback(() => { setDensity((d) => (d === 'compact' ? 'detailed' : 'compact')); resetPositions() }, [resetPositions])
  /** The canvas opens on the selected node, or on the first failure. */
  const attention = selected ?? laid.nodes.find((n) => n.data.status === 'failed')?.id
  const openAt = useRef(attention)
  useEffect(() => { openAt.current = attention }, [attention])
  /** The last view the page itself chose. While it is still in place, a resized canvas may be framed again. */
  const framed = useRef<Viewport | null>(null)
  const onInit = useCallback((rf: ReactFlowInstance<PlacedNode>) => {
    const el = canvas.current
    const v = el && openingView(rf.getNodes(), { w: el.clientWidth, h: el.clientHeight }, openAt.current)
    if (!v) return
    framed.current = v
    void rf.setViewport(v)
  }, [])

  const validate = useCallback(async () => {
    try {
      const r = await api.validate(job.id)
      setValidation(r)
      toast(r.ok ? 'validasi lolos' : 'validasi menemukan masalah')
    } catch (e) { toastError(e) }
  }, [job.id])
  useKey('v', validate, !!job.spec_version && !editing)

  /* ---------- what is selected ---------- */
  // The canvas highlight uses `selected` (first frame); the panels follow in an interruptible render.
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
  const selView = inspected ? idx?.view.get(inspected) : undefined
  const selStep = inspected ? idx?.step.get(inspected) : undefined
  const report = data.data?.report ?? null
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
  const onSave = useCallback(async (st: Step, note: string) => {
    try {
      const r = await api.patchSpec(job.id, { steps: [st] }, note)
      toast(String(r.text ?? 'tersimpan').split('\n')[0])
      reload()
      return null
    } catch (e) { return (e as Error).message }
  }, [job.id, reload])

  const gateKey = runBlockers(allGates).map((g) => g.checkpoint).join('\n')
  const gates = useMemo(() => (gateKey ? gateKey.split('\n') : []), [gateKey])
  const summary = useMemo(() => ({ nodes: laid.nodes, waiting: countDecisions(job, allGates) }), [laid.nodes, job, allGates])

  /* ---------- co-pilot ---------- */
  const copilotCtx = useMemo(() => ({ job, gates: allGates, reload }), [job, allGates, reload])
  const copilotSel = useMemo(
    () => (inspected && !ctxCleared && selNode ? { id: inspected, label: selNode.label, kind: selNode.kind } : null),
    [inspected, ctxCleared, selNode],
  )
  useEffect(() => { setCopilotSelection(copilotSel); return () => setCopilotSelection(null) }, [copilotSel])
  const clearNode = useCallback(() => setCtxCleared(true), [])
  const selectFromCopilot = useCallback((id: string) => { void pickNode(id) }, [pickNode])
  const askAboutNode = useCallback(() => {
    if (selNode) setSeed((x) => ({ text: `Tentang node "${selNode.label}": `, n: (x?.n ?? 0) + 1 }))
    openCopilot()
  }, [selNode, openCopilot])
  const copilot = useMemo(() => (
    <Suspense fallback={<Loading />}><Copilot ctx={copilotCtx} seed={seed} report={report} onClearNode={clearNode} onSelectNode={selectFromCopilot} /></Suspense>
  ), [copilotCtx, seed, report, clearNode, selectFromCopilot])

  const hasNodes = laid.nodes.length > 0
  const copilotOpen = panel && tab === 'copilot'
  const toolbar = (
    <div className="flex min-w-0 items-center gap-0.5 max-md:w-full max-md:flex-wrap max-md:justify-end" role="toolbar" aria-label="Perintah workflow">
      {hasNodes && (
        <div className="inline-flex" role="radiogroup" aria-label="Tampilan pipeline">
          {([['diagram', 'Diagram', Workflow], ['list', 'Daftar langkah', ListOrdered]] as const).map(([k, l, I]) => (
            <Tip key={k} content={l}>
              <button type="button" role="radio" aria-checked={view === k} onClick={() => setView(k)}
                className={cn('inline-flex size-[var(--control-h)] cursor-pointer items-center justify-center rounded-control border-0 bg-transparent transition-colors', view === k ? 'bg-accent text-t1' : 'text-t3 hover:text-t1')}>
                <I className="size-4" aria-hidden /><span className="sr-only">{l}</span>
              </button>
            </Tip>
          ))}
        </div>
      )}
      {validation && (
        <Tip content={validation.text}>
          <span className={cn('inline-flex flex-none items-center gap-1 px-1 text-caption font-medium', validation.ok ? 'text-success' : 'text-error')} tabIndex={0}>
            {validation.ok ? <CheckCircle2 className="size-3.5" aria-hidden /> : <CircleAlert className="size-3.5" aria-hidden />}
            <span className="max-xl:sr-only">{validation.ok ? 'Validasi lolos' : 'Validasi gagal'}</span>
          </span>
        </Tip>
      )}
      <Tip content={<>Periksa spec terhadap file tanpa menjalankan <Kbd>V</Kbd></>}>
        <Button variant="ghost" size="md" className="text-t2" onClick={validate} disabled={!job.spec_version}><CheckCircle2 /><span className="max-xl:sr-only">Validasi</span></Button>
      </Tip>
      <Tip content="Edit spec sebagai JSON">
        <Button variant="ghost" size="md" className="text-t2" onClick={() => setEditing(true)}><Braces /><span className="max-xl:sr-only">Edit JSON</span></Button>
      </Tip>
      <Button variant="ghost" size="md" className="mr-1 text-t2 aria-pressed:bg-accent aria-pressed:text-t1" aria-pressed={copilotOpen} onClick={copilotOpen ? closePanel : openCopilot}>
        <MessageSquareText /><span className="max-xl:sr-only">Co-pilot</span>
        {job.run_requests.length > 0 && !copilotOpen && <span className="size-2 rounded-full bg-agent" aria-hidden />}
      </Button>
      <RunButton job={job} reload={reload} blockers={gates} shortcut={!editing} />
    </div>
  )

  return (
    <>
      <TopActions>{toolbar}</TopActions>
      <div className="flex min-h-0 min-w-0 flex-1 items-stretch">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {job.run_requests.length > 0 && <RunRequestBanner job={job} reload={reload} blockers={gates} />}
          <div ref={canvas} className={cn('flow-wrap', lod && 'lod')} style={lod ? { '--lod-font': `${lodFont}px` } as CSSProperties : undefined}>
            {data.loading && !data.data ? <Loading /> : data.error ? <ErrorBox error={data.error} onRetry={data.reload} />
              : !hasNodes ? (
                <EmptyPipeline files={job.files.length} onUpload={() => go(job.id, 'discovery')} onCopilot={openCopilot} onJson={() => setEditing(true)} />
              ) : view === 'list' ? (
                <StepList nodes={laid.nodes} edges={laid.edges} selected={selected} onPick={pickNode} />
              ) : (
                <ReactFlow
                  nodes={nodes}
                  edges={edges}
                  nodeTypes={nodeTypes}
                  edgeTypes={edgeTypes}
                  onInit={onInit}
                  onNodeClick={onNode}
                  onPaneClick={deselect}
                  onNodesChange={onNodesChange}
                  onViewportChange={onViewportChange}
                  nodesConnectable={false}
                  nodesDraggable
                  minZoom={0.2}
                  maxZoom={2}
                  onlyRenderVisibleElements={laid.nodes.length > virtualizeAbove(lite)}
                >
                  <Framing nodes={laid.nodes} density={density} selected={selected} panel={panel} canvas={canvas} openAt={openAt} framed={framed} />
                  <CanvasKeys />
                  <Panel position="top-left" className="!z-20 !m-3"><NodeSearch nodes={laid.nodes} onPick={pickNode} /></Panel>
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--grid-dot)" />
                  {minimap && !lite && (
                    <MiniMap position="bottom-right" className="!m-3" pannable zoomable maskColor="color-mix(in srgb, var(--canvas-deep) 70%, transparent)" nodeColor={minimapColor} nodeBorderRadius={12} />
                  )}
                  <Panel position="bottom-left" className="!m-3">
                    <CanvasBar minimap={minimap} onMinimap={toggleMinimap} dirty={isMoved} onAutoLayout={resetPositions} density={density} onDensity={toggleDensity} />
                  </Panel>
                </ReactFlow>
              )}
          </div>
          {hasNodes && (
            <DataDock jobId={job.id} specVersion={job.spec_version} node={selNode} view={selView} report={report} checksOn={checksOn}
              validation={validation} summary={summary} history={job.runs} onPick={pickNode} />
          )}
        </div>
        <SideBar id="flow-panel" label="panel samping" ariaLabel="Panel samping" side="right" icon={MessageSquareText} defaultWidth="lg" open={panel} onOpenChange={(o) => { if (!o) void closePanel() }}>
          {({ close }) => (
            <Inspector
              onDirtyChange={onDirtyChange}
              tab={tab}
              onTab={setTab}
              extra={<Button variant="ghost" size="icon-sm" className="text-t3" aria-label="Tutup panel samping" onClick={close}><X /></Button>}
              node={selNode}
              view={selView}
              report={report}
              step={selStep}
              info={selStep ? idx?.catalog.get(selStep.node) : undefined}
              requests={job.run_requests.length}
              onAskCopilot={askAboutNode}
              copilot={copilot}
              suggestion={suggestionView}
              onSave={onSave}
            />
          )}
        </SideBar>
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
      <Tip content={<>Setujui dulu: <span className="tabular-nums">{gates.join(', ')}</span></>}>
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
  useKey('f', useCallback(() => { void rf.fitView({ ...FIT_ALL, duration: 200 }) }, [rf]))
  useKey('+', useCallback(() => { void rf.zoomIn({ duration: 150 }) }, [rf]))
  useKey('=', useCallback(() => { void rf.zoomIn({ duration: 150 }) }, [rf]))
  useKey('-', useCallback(() => { void rf.zoomOut({ duration: 150 }) }, [rf]))
  return null
}

/**
 * Frames the canvas again when the pipeline changed shape, or when the panel took part of it and the
 * user had not moved the view. A view the user chose is left alone, apart from the smallest pan that
 * keeps the selected node visible.
 */
function Framing({ nodes, density, selected, panel, canvas, openAt, framed }: {
  nodes: FlowNodeType[]; density: FlowNodeDensity; selected: string | null; panel: boolean
  canvas: RefObject<HTMLDivElement | null>; openAt: RefObject<string | undefined>; framed: RefObject<Viewport | null>
}) {
  const rf = useReactFlow<PlacedNode>()
  const size = useCallback(() => ({ w: canvas.current?.clientWidth ?? 0, h: canvas.current?.clientHeight ?? 0 }), [canvas])
  const shape = `${density}|${nodes.map((n) => n.id).join(',')}`
  const drawn = useRef(shape)
  useEffect(() => {
    if (drawn.current === shape) return
    drawn.current = shape
    const v = openingView(nodes, size(), openAt.current)
    if (v) { framed.current = v; void rf.setViewport(v, { duration: 200 }) }
  }, [shape, nodes, rf, size, openAt, framed])
  const lastPanel = useRef(panel)
  useEffect(() => {
    const t = window.setTimeout(() => {
      const s = size()
      const now = rf.getViewport(), was = framed.current
      const toggled = lastPanel.current !== panel
      lastPanel.current = panel
      if (!s.w) return
      const untouched = was && Math.abs(now.x - was.x) + Math.abs(now.y - was.y) < 2 && Math.abs(now.zoom - was.zoom) < 0.001
      let v = toggled && untouched ? openingView(rf.getNodes(), s, openAt.current) : null
      if (v) framed.current = v
      const n = selected ? rf.getNode(selected) : undefined
      const pan = n && panInto(boxOfNode(n, (id) => rf.getNode(id)), v ?? now, s)
      if (pan) v = pan
      if (v) void rf.setViewport(v, { duration: 200 })
    }, 60)
    return () => window.clearTimeout(t)
  }, [selected, panel, rf, size, openAt, framed])
  return null
}
