import '@xyflow/react/dist/style.css'
import { Background, BackgroundVariant, MiniMap, Panel, ReactFlow, useReactFlow, type Node, type NodeMouseHandler, type ReactFlowInstance, type Viewport } from '@xyflow/react'
import { Braces, CheckCircle2, CircleAlert, ListOrdered, Lock, MessageSquareText, Play, Plus, Workflow, X } from 'lucide-react'
import { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { cn } from '@/utils'
import { confirm } from '@/confirm'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tip } from '@/components/tip'
import { ApiError, api, type Notice } from '../api'
import { addOutput, addSource, addStep, applyPatch, compareDraft, duplicateStep, freeName, readersOf, removeOutput, removeSource, removeStep, renameOutput, renameStep, specGraph, stepOf, type SpecShape } from '../draft'
import { operation } from '../operations'
import { words } from '../plainSpec'
import { isAboutSpec } from '../components/approvals/model'
import { TXT } from '../labels'
import { versionOf } from '../specChanges'
import { countDecisions, DOCK_TABS, go, runBlockers, type JobCtx, type Tab } from '../route'
import { buildSuggestionPatch, describeNotice, suggestionLabel } from '../runModel'
import { setCopilotSelection } from '../selection'
import { takeFixRequest } from '../fixRequest'
import { lodZoom, useLite, virtualizeAbove } from '../deviceTuning'
import { toast, toastError, useAsync, useKey, useNarrow, useRun, useStoredFlag } from '../lib'
import { layout } from '../flowLayout'
import { ErrorBox, Loading } from '../ui'
import { FlowActions, FlowNode, type FlowNodeDensity, type FlowNodeStatus, type FlowNodeType } from '../components/FlowNode'
import { FlowEdge } from '../components/FlowEdge'
import { SideBar } from '../components/SideBar'
import { Inspector, type InspectorTab } from '../components/inspector/Inspector'
import { CanvasBar } from '../components/flow/CanvasBar'
import { DataDock, type DockTab, type Validation } from '../components/flow/DataDock'
import { DraftBar } from '../components/flow/DraftBar'
import { EmptyPipeline } from '../components/flow/EmptyPipeline'
import { NameTitle } from '../components/flow/NameTitle'
import { NodeSearch } from '../components/flow/NodeSearch'
import { OperationPicker, type PickAt } from '../components/flow/OperationPicker'
import { SourcePicker } from '../components/flow/SourcePicker'
import { StepList } from '../components/flow/StepList'
import { fitAll, boxOfNode, openingView, panInto } from '../components/flow/fitView'
import { useCanvasGraph, type PlacedNode } from '../components/flow/useCanvasGraph'
import { useDraftCanvas } from '../components/flow/useDraftCanvas'
import { TopActions } from '../components/shell/slot'

const Copilot = lazy(() => import('../components/copilot/Copilot').then((m) => ({ default: m.Copilot })))
const RunsTab = lazy(() => import('../components/flow/RunsTab'))
const ApprovalsTab = lazy(() => import('../components/flow/ApprovalsTab'))
const JsonEditor = lazy(() => import('../components/flow/JsonEditor').then((m) => ({ default: m.JsonEditor })))
const StepEditor = lazy(() => import('../components/flow/StepEditor'))
const OutputEditor = lazy(() => import('../components/flow/StepEditor').then((m) => ({ default: m.OutputEditor })))
const nodeTypes = { flow: FlowNode }
const edgeTypes = { labeled: FlowEdge }
/** Zoom below which names are drawn larger, with everything else on the node still there. */
const MID_ZOOM = 0.8
/** The minimap answers one question: where is the problem. */
const minimapColor = (n: Node) => {
  const s = (n.data as { status?: FlowNodeStatus }).status
  return s === 'failed' ? 'var(--state-failed)' : s === 'waiting' ? 'var(--state-waiting)' : 'var(--edge)'
}

/** `at`: the address that was opened, `#/<job>/runs` and `#/<job>/approvals` being parts of the panel under the canvas. */
export function FlowPage({ job, gates: allGates, reload, at }: JobCtx & { at?: Tab }) {
  const loadGate = allGates.find((g) => g.checkpoint === 'before_load')
  const data = useAsync(async () => {
    const [graph, run, spec] = await Promise.all([api.flow(job.id), api.lastRun(job.id), api.spec(job.id)])
    return { graph, report: run.report, text: run.text, version: spec.version, spec: spec.text ? (JSON.parse(spec.text) as SpecShape) : {} }
  }, [job.id, job.spec_version, job.runs.length])
  /** A fix proposed by a warning of the last run, waiting to be applied on its node. */
  const [sug, setSug] = useState<{ nodeId: string; notice: Notice } | null>(null)

  /* ---------- selection and the right panel ---------- */
  const [selected, setSelectedRaw] = useState<string | null>(null)
  const [panel, setPanel] = useState(false)
  const [tab, setTab] = useState<InspectorTab>('detail')
  const [ctxCleared, setCtxCleared] = useState(false)
  const setSelected = useCallback((id: string | null) => { setSelectedRaw(id); setCtxCleared(false) }, [])

  /* ---------- the panel under the canvas ---------- */
  const narrow = useNarrow()
  const [dockWish, setDockWish] = useState<DockTab | null>(null)
  const [dockStored, setDockStored] = useStoredFlag(narrow ? 'flow-dock:m' : 'flow-dock')
  /** Opened by a link or a button: not a choice to remember. */
  const [dockShown, setDockShown] = useState(false)
  const [dockFull, setDockFull] = useState(false)
  const [seenAt, setSeenAt] = useState<Tab | undefined>(undefined)
  if (at !== seenAt) {
    setSeenAt(at)
    const asked = at && DOCK_TABS.includes(at)
    if (at) setDockWish(asked ? (at as DockTab) : null)
    if (asked) setDockShown(true)
  }
  const dockOpen = dockShown || (dockStored ?? !narrow)
  const waiting = countDecisions(job, allGates)
  const holdsRun = job.pending.length + job.run_requests.length + runBlockers(allGates).length > 0
  const dockTab: DockTab = dockWish && (dockWish !== 'approvals' || waiting) ? dockWish : !dockWish && selected ? 'data' : holdsRun ? 'approvals' : 'runs'
  /** The address follows the tab, so a link to it works again after leaving it. */
  const showTab = useCallback((t: DockTab) => {
    setDockWish(t)
    const to = `#/${encodeURIComponent(job.id)}/${t === 'data' ? 'flow' : t}`
    if (location.hash !== to) location.replace(to)
  }, [job.id])
  const showDock = useCallback((t: DockTab) => { showTab(t); setDockShown(true) }, [showTab])
  const pickNode = useCallback((id: string) => { setSelected(id); setTab('detail'); setPanel(true); showTab('data') }, [setSelected, showTab])
  /** Points at a node from the panel, which stays on what it is showing. */
  const pointAt = (id: string) => { setDockWish(dockTab); setDockFull(false); setSelected(id) }
  const wasRunning = useRef(job.running)
  useEffect(() => {
    if (job.running && !wasRunning.current) showTab('runs')
    wasRunning.current = job.running
  }, [job.running, showTab])

  const onNode: NodeMouseHandler = useCallback((_, n) => pickNode(n.id), [pickNode])
  /** Leaves the node. The panel stays only when it is showing the co-pilot. */
  const deselect = useCallback(() => { setSelected(null); setPanel((open) => open && tab === 'copilot'); setDockWish((t) => (t === 'data' ? null : t)) }, [setSelected, tab])
  const closePanel = useCallback(() => { setSelected(null); setPanel(false); setDockWish((t) => (t === 'data' ? null : t)) }, [setSelected])
  const openCopilot = useCallback(() => { setTab('copilot'); setPanel(true) }, [])

  const [view, setView] = useState<'diagram' | 'list'>(() => (narrow ? 'list' : 'diagram'))
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(null)
  const takeFix = useCallback(() => {
    const text = takeFixRequest(job.id)
    if (!text) return
    setSeed((x) => ({ text, n: (x?.n ?? 0) + 1 }))
    openCopilot()
  }, [job.id, openCopilot])
  // Runs again each time this kept page is shown, so a request made meanwhile on another page is picked up.
  useEffect(takeFix, [takeFix])
  const [density, setDensity] = useState<FlowNodeDensity>(() => (localStorage.getItem('flow-density') === 'compact' ? 'compact' : 'detailed'))
  useEffect(() => { localStorage.setItem('flow-density', density) }, [density])
  const [editing, setEditing] = useState(false)
  const [validation, setValidation] = useState<Validation>(null)

  /* ---------- a saved version that waits for approval, against the one approved last ---------- */
  const approvedVersion = versionOf(runBlockers(allGates).find(isAboutSpec)?.approval?.ref)
  const approved = useAsync(async () => (approvedVersion ? (JSON.parse((await api.spec(job.id, approvedVersion)).text) as SpecShape) : null), [job.id, approvedVersion])
  const review = useMemo(() => {
    if (!approvedVersion || !approved.data || !data.data) return undefined
    const had = new Set(specGraph(approved.data).nodes.map((n) => n.id))
    const marks = compareDraft(approved.data, data.data.spec)
    return { marks, words: new Map([...marks.changed.keys()].map((id) => [id, had.has(id) ? TXT.reviewEdited : TXT.reviewNew])) }
  }, [approvedVersion, approved.data, data.data])

  /* ---------- the draft ---------- */
  const [pickAt, setPickAt] = useState<PickAt | null>(null)
  const canvasDraft = useDraftCanvas(job.id, data.data, !!pickAt || /^(step|out):/.test(selected ?? ''), review)
  const { draft, spec, drafting, graph, report, problems } = canvasDraft
  const [saving, setSaving] = useState(false)
  const addAfter = (node: string, between: boolean) => {
    const from = pickAt?.table
    setPickAt(null)
    if (!spec || !from) return
    if (node === 'output') {
      const made = addOutput(spec, from)
      draft.set(made.spec); pickNode(`out:${made.name}`)
      return
    }
    const op = operation(node)!
    const made = addStep(spec, from, node, op.suffix, op.start?.(canvasDraft.columns[from] ?? []) ?? {}, between)
    draft.set(made.spec); pickNode(`step:${made.id}`)
  }
  const addFrom = (name: string, source: Record<string, unknown>) => {
    const made = addSource(spec ?? {}, name, source)
    draft.set(made.spec); pickNode(`src:${made.name}`)
  }
  const duplicate = (id: string) => {
    if (!spec) return
    const made = duplicateStep(spec, id.replace(/^step:/, ''))
    draft.set(made.spec); pickNode(`step:${made.id}`)
  }
  const remove = (id: string) => {
    const [, kind, name] = /^(step|out|src):(.+)$/.exec(id) ?? []
    if (!spec || !kind) return
    let also = ''
    if (kind === 'step') {
      const gone = removeStep(spec, name, canvasDraft.columns)
      if (gone.dropped.length) also = ` Pemeriksaan ${words(gone.dropped)} ikut dihapus.`
      draft.set(gone.spec)
    } else if (kind === 'out') draft.set(removeOutput(spec, name))
    else {
      const readers = readersOf(spec, name)
      if (readers.length) { toast(`${name} masih dipakai ${words(readers, 3)}`, { error: true }); return }
      draft.set(removeSource(spec, name))
    }
    deselect()
    toast(`${name} dihapus.${also} Ctrl+Z untuk mengurungkan.`)
  }
  // The nodes keep the same functions while the draft changes, so an edit does not redraw all of them.
  const now = useRef({ duplicate, remove })
  useEffect(() => { now.current = { duplicate, remove } })
  const nodeActions = useMemo(() => ({
    add: (table: string, el: Element) => setPickAt({ table, el }), duplicate: (id: string) => now.current.duplicate(id), remove: (id: string) => now.current.remove(id),
  }), [])
  useKey('delete', useCallback(() => { if (selected) now.current.remove(selected) }, [selected]), !!selected && !editing)
  const saveDraft = async () => {
    const version = data.data!.version
    if (draft.stale && !(await confirm({
      title: `Simpan draf di atas v${version}?`,
      description: `v${version} disimpan sejak draf ini dimulai dari v${draft.base}. Draf ini tidak berisi perubahan di v${version}. v${version} tetap ada di riwayat.`,
      confirmLabel: `Simpan sebagai v${version + 1}`, tone: 'warning',
    }))) return
    setSaving(true)
    try {
      const r = await api.saveSpec(job.id, JSON.stringify(spec), canvasDraft.note(), version)
      draft.settle()
      toast(`Tersimpan sebagai v${r.version ?? version + 1}`)
      showTab('approvals')
      reload()
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 409)) { toastError(e); return }
      toast('Ada versi lain yang baru disimpan. Periksa dulu, lalu simpan lagi.', { error: true })
      reload()
    } finally { setSaving(false) }
  }
  const discardDraft = async () => {
    if (await confirm({ title: 'Buang draf ini?', description: `${canvasDraft.summary}. Pipeline kembali ke versi yang tersimpan.`, confirmLabel: 'Buang draf', tone: 'danger' })) { draft.discard(); deselect() }
  }
  const showProblem = () => {
    const [id, p] = [...problems][0]
    if (graph?.nodes.some((n) => n.id === id)) pickNode(id)
    else toast(p.detail ?? p.text, { error: true, ms: 8000 })
  }

  /* ---------- canvas ---------- */
  const laid = useMemo(
    () => (graph ? layout(graph, report, !!loadGate?.blocking, density, { loads: job.loads, running: job.running, draft: canvasDraft.look }) : { nodes: [], edges: [] }),
    [graph, report, loadGate?.blocking, density, job.loads, job.running, canvasDraft.look],
  )
  const lite = useLite()
  const { nodes, edges, onNodesChange, resetPositions, isMoved } = useCanvasGraph(job.id, laid, selected, lite)
  const canvas = useRef<HTMLDivElement>(null)
  const [minimap, setMinimap] = useState(false)
  const [far, setFar] = useState<'' | 'mid' | 'lod'>('')
  const [lodFont, setLodFont] = useState(24)
  const onViewportChange = useCallback((vp: Viewport) => {
    const l = vp.zoom < lodZoom(lite)
    setFar(l ? 'lod' : vp.zoom < MID_ZOOM ? 'mid' : '')
    // Names keep about 11px on screen while zooming out, in steps so a pinch does not restyle every frame.
    if (l) setLodFont(Math.min(36, Math.max(24, Math.ceil(11 / vp.zoom / 4) * 4)))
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
      const r = await api.validate(job.id, drafting ? JSON.stringify(spec) : undefined)
      setValidation(r)
      if (!r.ok) showTab('runs')
      toast(r.ok ? 'validasi lolos' : 'validasi menemukan masalah')
    } catch (e) { toastError(e) }
  }, [job.id, drafting, spec, showTab])
  useKey('v', validate, (!!job.spec_version || drafting) && !editing)

  /* ---------- what is selected ---------- */
  // The canvas highlight uses `selected` (first frame); the panels follow in an interruptible render.
  const inspected = useDeferredValue(selected)
  const idx = useMemo(() => (graph ? { graph: new Map(graph.nodes.map((n) => [n.id, n])), view: new Map(laid.nodes.map((n) => [n.id, n])) } : null), [graph, laid.nodes])
  const selNode = inspected ? idx?.graph.get(inspected) : undefined
  const selView = inspected ? idx?.view.get(inspected) : undefined
  const selStep = spec && selNode?.zone === 'transform' ? stepOf(spec, selNode.label) : undefined
  const checksOn = useMemo(() => {
    if (!selNode || !report || !graph) return []
    const names = new Set(graph.nodes.filter((n) => n.kind === 'check' && n.data.table === selNode.label).map((n) => n.label))
    return report.checks.filter((c) => names.has(c.name))
  }, [graph, report, selNode])
  const removable = selNode && (selNode.zone === 'transform' || selNode.zone === 'output' || (selNode.zone === 'ingest' && !!spec && !readersOf(spec, selNode.label).length))
  const editorProps = selNode && spec ? { jobId: job.id, spec, columns: canvasDraft.columns, problem: problems.get(selNode.id), set: draft.set } : undefined
  const canEdit = !!selStep || (selNode?.zone === 'output' && !!spec?.outputs?.[selNode.label])
  const rename = (to: string) => {
    if (!spec || !selNode) return
    const id = freeName(spec, to, selNode.label)
    draft.set(selStep ? renameStep(spec, selNode.label, id) : renameOutput(spec, selNode.label, id))
    setSelected(`${selStep ? 'step' : 'out'}:${id}`)
  }

  const draftSet = draft.set
  const suggestionView = useMemo(() => {
    if (!sug?.notice || !spec || inspected !== sug.nodeId) return undefined
    const notice = sug.notice
    const built = buildSuggestionPatch(spec, notice)
    const d = describeNotice(notice)
    return {
      title: d.title,
      impact: d.impact,
      label: suggestionLabel(notice) ?? 'Terapkan saran',
      preview: 'preview' in built ? built.preview : '',
      error: 'error' in built ? built.error : undefined,
      onApply: async () => {
        if (!('patch' in built)) return built.error
        if (drafting) { draftSet(applyPatch(spec, built.patch)); setSug(null); return null }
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
  }, [sug, spec, drafting, draftSet, inspected, job.id, reload])

  const gateKey = runBlockers(allGates).map((g) => g.checkpoint).join('\n')
  const gates = useMemo(() => (gateKey ? gateKey.split('\n') : []), [gateKey])

  /* ---------- co-pilot ---------- */
  const copilotCtx = useMemo(() => ({ job, gates: allGates, reload }), [job, allGates, reload])
  const copilotSel = useMemo(
    () => (inspected && !ctxCleared && selNode ? { id: inspected, label: selNode.label, kind: selNode.kind } : null),
    [inspected, ctxCleared, selNode],
  )
  useEffect(() => { setCopilotSelection(copilotSel); return () => setCopilotSelection(null) }, [copilotSel])
  const clearNode = useCallback(() => setCtxCleared(true), [])
  const lastReport = data.data?.report ?? null
  const copilot = useMemo(() => (
    <Suspense fallback={<Loading />}><Copilot ctx={copilotCtx} seed={seed} report={lastReport} onClearNode={clearNode} onSelectNode={pickNode} /></Suspense>
  ), [copilotCtx, seed, lastReport, clearNode, pickNode])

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
        <Button variant="ghost" size="md" className="text-t2" onClick={validate} disabled={!job.spec_version && !drafting}><CheckCircle2 /><span className="max-xl:sr-only">Validasi</span></Button>
      </Tip>
      <Tip content="Edit spec sebagai JSON">
        <Button variant="ghost" size="md" className="text-t2" onClick={() => setEditing(true)}><Braces /><span className="max-xl:sr-only">Edit JSON</span></Button>
      </Tip>
      <Button variant="ghost" size="md" className="mr-1 text-t2 aria-pressed:bg-accent aria-pressed:text-t1" aria-pressed={copilotOpen} onClick={copilotOpen ? closePanel : openCopilot}>
        <MessageSquareText /><span className="max-xl:sr-only">Co-pilot</span>
        {job.run_requests.length > 0 && !copilotOpen && <span className="size-2 rounded-full bg-agent" aria-hidden />}
      </Button>
      <RunButton job={job} reload={reload} blockers={gates} shortcut={!editing} onBlocked={() => showDock('approvals')} />
    </div>
  )

  return (
    <>
      <TopActions>{toolbar}</TopActions>
      <div className="flex min-h-0 min-w-0 flex-1 items-stretch">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {(draft.active || draft.canRedo) && data.data && (
            <DraftBar active={draft.active} summary={canvasDraft.summary} next={data.data.version + 1} problems={problems.size} checking={!canvasDraft.checked} busy={saving} stale={draft.stale ? data.data.version : undefined}
              canUndo={draft.canUndo} canRedo={draft.canRedo} onUndo={draft.undo} onRedo={draft.redo} onProblem={showProblem} onDiscard={discardDraft} onSave={saveDraft} />
          )}
          <div ref={canvas} className={cn('flow-wrap', far)} style={far === 'lod' ? { '--lod-font': `${lodFont}px` } as CSSProperties : undefined}>
            {data.loading && !data.data ? <Loading /> : data.error ? <ErrorBox error={data.error} onRetry={data.reload} />
              : !hasNodes ? (
                <EmptyPipeline job={job} onSource={addFrom} onUpload={() => go(job.id, 'discovery')} onCopilot={openCopilot} onJson={() => setEditing(true)} />
              ) : view === 'list' ? (
                <StepList nodes={laid.nodes} edges={laid.edges} selected={selected} onPick={pickNode}>
                  <SourcePicker job={job} onAdd={addFrom}><Button variant="ghost" size="md" className="mt-2 text-t2"><Plus />Tambah sumber</Button></SourcePicker>
                </StepList>
              ) : (
                <FlowActions value={nodeActions}>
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
                  deleteKeyCode={null}
                  nodesDraggable
                  minZoom={0.2}
                  maxZoom={2}
                  onlyRenderVisibleElements={laid.nodes.length > virtualizeAbove(lite)}
                >
                  <Framing nodes={laid.nodes} density={density} selected={selected} panel={panel} canvas={canvas} openAt={openAt} framed={framed} still={drafting} />
                  <CanvasKeys />
                  <Panel position="top-left" className="!z-20 !m-3 flex items-start gap-1.5">
                    <NodeSearch nodes={laid.nodes} onPick={pickNode} />
                    <SourcePicker job={job} onAdd={addFrom}><Button variant="outline" size="md" className="bg-surface text-t2"><Plus />Sumber</Button></SourcePicker>
                  </Panel>
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--grid-dot)" />
                  {minimap && !lite && (
                    <MiniMap position="bottom-right" className="!m-3" pannable zoomable maskColor="color-mix(in srgb, var(--canvas-deep) 70%, transparent)" nodeColor={minimapColor} nodeBorderRadius={12} />
                  )}
                  <Panel position="bottom-left" className="!m-3">
                    <CanvasBar minimap={minimap} onMinimap={toggleMinimap} dirty={isMoved} onAutoLayout={resetPositions} density={density} onDensity={toggleDensity} />
                  </Panel>
                </ReactFlow>
                </FlowActions>
              )}
          </div>
          {(hasNodes || ((!!data.data || !!data.error) && (waiting > 0 || job.runs.length > 0))) && (
            <DataDock jobId={job.id} specVersion={job.spec_version} node={selNode} view={selView} report={report} checksOn={checksOn} preview={canvasDraft.preview}
              tab={dockTab} onTab={showTab} open={dockOpen} onOpen={(o) => { setDockShown(false); setDockStored(o); if (!o) setDockFull(false) }} full={dockFull} onFull={setDockFull}
              running={job.running} waiting={waiting}
              runs={<RunsTab job={job} report={lastReport} text={data.data?.text ?? ''} validation={validation} onOpen={pointAt}
                onFix={(nodeId, notice) => { setSug({ nodeId, notice }); setDockFull(false); pickNode(nodeId) }} />}
              approvals={<ApprovalsTab job={job} gates={allGates} reload={reload} onPane={{ onOpen: pointAt, onFix: takeFix }} />} />
          )}
        </div>
        <SideBar id="flow-panel" label="panel samping" ariaLabel="Panel samping" side="right" icon={MessageSquareText} defaultWidth="md" open={panel} onOpenChange={(o) => { if (!o) void closePanel() }}>
          {({ close }) => (
            <Inspector
              tab={tab}
              onTab={setTab}
              extra={<Button variant="ghost" size="icon-sm" className="text-t3" aria-label="Tutup panel samping" onClick={close}><X /></Button>}
              node={selNode}
              view={selView}
              report={report}
              file={selNode?.zone === 'ingest' ? job.files.find((f) => f.id === job.roles?.[String(selNode.data.file_role ?? selNode.label)])?.filename : undefined}
              title={editorProps && canEdit ? <NameTitle key={selNode!.id} label={selStep ? 'Nama tabel' : 'Nama file'} value={selNode!.label} rename={rename} /> : undefined}
              editor={editorProps && canEdit ? (
                <Suspense fallback={<Loading />}>
                  {selStep ? <StepEditor key={selNode!.id} step={selStep} {...editorProps} /> : <OutputEditor key={selNode!.id} name={selNode!.label} {...editorProps} />}
                </Suspense>
              ) : undefined}
              actions={{
                add: selNode && ['transform', 'ingest'].includes(selNode.zone) ? (el) => setPickAt({ table: selNode.label, el }) : undefined,
                duplicate: selStep && (() => duplicate(selNode!.id)),
                remove: removable ? () => remove(selNode.id) : undefined,
              }}
              requests={job.run_requests.length}
              copilot={copilot}
              suggestion={suggestionView}
            />
          )}
        </SideBar>
      </div>
      <OperationPicker at={pickAt} readers={pickAt && spec ? readersOf(spec, pickAt.table) : []} onPick={addAfter} onClose={() => setPickAt(null)} />
      {editing && <Suspense fallback={null}><JsonEditor job={job} draft={drafting ? JSON.stringify(spec, null, 2) : undefined} onClose={(saved) => { setEditing(false); if (saved) { draft.settle(); reload() } }} /></Suspense>}
    </>
  )
}

function RunButton({ job, reload, blockers: gates, shortcut, onBlocked }: { job: JobCtx['job']; reload: () => void; blockers: string[]; shortcut: boolean; onBlocked: () => void }) {
  const [busy, run] = useRun(job, reload, '')
  const start = useCallback(() => {
    if (!job.spec_version || job.running || busy) return
    run()
  }, [job.spec_version, job.running, busy, run])
  useKey('r', start, shortcut && !!job.spec_version && !gates.length && !job.running)
  const label = `Jalankan${job.spec_version ? ` v${job.spec_version}` : ''}`
  if (gates.length > 0) {
    // Not a dead disabled button: say why, and open the decision that unblocks it.
    return (
      <Tip content="Perlu persetujuan dulu">
        <Button variant="blocked" size="md" onClick={onBlocked}>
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
  useKey('f', useCallback(() => { void rf.fitView({ ...fitAll(), duration: 200 }) }, [rf]))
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
function Framing({ nodes, density, selected, panel, canvas, openAt, framed, still }: {
  nodes: FlowNodeType[]; density: FlowNodeDensity; selected: string | null; panel: boolean
  canvas: RefObject<HTMLDivElement | null>; openAt: RefObject<string | undefined>; framed: RefObject<Viewport | null>
  /** While the pipeline is being edited the view stays where it is. */
  still: boolean
}) {
  const rf = useReactFlow<PlacedNode>()
  const size = useCallback(() => ({ w: canvas.current?.clientWidth ?? 0, h: canvas.current?.clientHeight ?? 0 }), [canvas])
  const shape = `${density}|${nodes.map((n) => n.id).join(',')}`
  const drawn = useRef(shape)
  useEffect(() => {
    if (drawn.current === shape) return
    drawn.current = shape
    if (still) return
    const v = openingView(nodes, size(), openAt.current)
    if (v) { framed.current = v; void rf.setViewport(v, { duration: 200 }) }
  }, [shape, nodes, rf, size, openAt, framed, still])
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
