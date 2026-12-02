import {
  Background, BackgroundVariant, MiniMap, Panel, ReactFlow, useReactFlow, useViewport, type Edge, type NodeChangeset, type NodeMouseHandler,
} from '@xyflow/react'
import {
  Braces, CheckCircle2, CircleAlert, Clock, LayoutGrid, Lock, Map as MapIcon, Maximize, Minus, PanelLeft, PanelRight, Play, Plus, Rows3, Workflow, Bot,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/utils'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tip } from '@/components/tip'
import { useCallback, useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { api, type Job } from '../api'
import { go, runBlockers, type JobCtx } from '../route'
import { FlowNode, NodeActions, type NodeAction } from '../components/FlowNode'
import { FlowEdge } from '../components/FlowEdge'
import { buildSuggestionPatch, describeNotice, suggestionLabel } from '../runModel'
import { clearSuggestion, peekSuggestion } from '../suggest'
import { Copilot } from '../components/inspector/Copilot'
import { Inspector, type InspectorSection, type InspectorTab } from '../components/inspector/Inspector'
import type { Step } from '../components/NodeForm'
import { layout } from '../flowLayout'
import type { FlowNodeCategory, FlowNodeDensity, FlowNodeType } from '../components/FlowNode'
import { Callout, Empty, ErrorBox, Loading } from '../ui'
import { fmtTime, toast, toastError, useAction, useAsync, useKey } from '../lib'
import { confirm } from '@/confirm'

const nodeTypes = { flow: FlowNode }
const edgeTypes = { labeled: FlowEdge }
const CAT_COLOR: Record<FlowNodeCategory, string> = {
  source: '#5b9cff', step: '#a78bfa', check: '#34c797', output: '#2bb3a8', load: '#7fd1ec', ml: '#d9a441',
}

export function FlowPage({ job, gates: allGates, reload }: JobCtx) {
  const loadGate = allGates.find((g) => g.checkpoint === 'before_load')
  const data = useAsync(async () => {
    const [graph, run, spec, nodes] = await Promise.all([api.flow(job.id), api.lastRun(job.id), api.spec(job.id), api.nodes()])
    const parsed = spec.text ? (JSON.parse(spec.text) as { steps?: Step[]; sources?: Record<string, Record<string, unknown>>; outputs?: Record<string, Record<string, unknown>> }) : {}
    return { graph, report: run.report, steps: parsed.steps ?? [], spec: parsed, catalog: nodes }
  }, [job.id, job.spec_version, job.runs.length])
  const [sug, setSug] = useState(() => peekSuggestion(job.id))
  useEffect(() => { clearSuggestion() }, [])
  const [selected, setSelected] = useState<string | null>(() => sug?.nodeId ?? null)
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
  const [sideW, setSideW] = useState(() => Math.min(900, Math.max(280, Number(localStorage.getItem('flow-side-w')) || 400)))
  const [dock, setDock] = useState<'left' | 'right'>(() => (localStorage.getItem('flow-side-dock') === 'left' ? 'left' : 'right'))
  useEffect(() => { localStorage.setItem('flow-side-w', String(sideW)) }, [sideW])
  useEffect(() => { localStorage.setItem('flow-side-dock', dock) }, [dock])
  const clampW = (w: number) => Math.min(Math.max(280, Math.round(w)), Math.max(280, Math.min(900, window.innerWidth - 360)))
  const startResize = (e: ReactPointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX, w0 = sideW, sign = dock === 'left' ? 1 : -1
    const move = (ev: PointerEvent) => setSideW(clampW(w0 + sign * (ev.clientX - x0)))
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const keyResize = (e: ReactKeyboardEvent) => {
    const sign = dock === 'left' ? 1 : -1
    if (e.key === 'ArrowLeft') setSideW((w) => clampW(w - sign * 20))
    else if (e.key === 'ArrowRight') setSideW((w) => clampW(w + sign * 20))
  }
  const [minimap, setMinimap] = useState(false)
  const [lod, setLod] = useState(false)
  const [live, setLive] = useState<Record<string, { x: number; y: number }>>({})
  const [dims, setDims] = useState<Record<string, { width: number; height: number }>>({})
  // Lineage of the selection: every table upstream and downstream of it. Everything else is dimmed.
  const lineage = useMemo(() => {
    if (!selected) return null
    const edges = laid.edges
    const walk = (next: (e: Edge) => [string, string]) => {
      const seen = new Set<string>([selected])
      const todo = [selected]
      while (todo.length) {
        const cur = todo.pop()!
        for (const e of edges) { const [from, to] = next(e); if (from === cur && !seen.has(to)) { seen.add(to); todo.push(to) } }
      }
      return seen
    }
    const up = walk((e) => [e.target, e.source])
    const down = walk((e) => [e.source, e.target])
    return new Set([...up, ...down])
  }, [selected, laid.edges])
  const nodes = useMemo(
    () => laid.nodes.map((n) => {
      const d = dims[n.id]
      return {
        ...n,
        position: live[n.id] ?? moved[n.id] ?? n.position,
        selected: n.id === selected,
        data: lineage && !lineage.has(n.id) ? { ...n.data, dim: true } : n.data,
        ...(d ? { measured: d } : {}),
      }
    }),
    [laid, moved, live, dims, selected, lineage],
  )
  const edges = useMemo(
    () => laid.edges.map((e) => {
      if (!lineage) return e
      const on = lineage.has(e.source) && lineage.has(e.target)
      return { ...e, className: cn(e.className, on ? 'e-active' : 'e-dim') }
    }),
    [laid.edges, lineage],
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
  const onNode: NodeMouseHandler = useCallback((_, n) => { setSelected(n.id); setTab('detail') }, [])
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
  }, [laid.nodes])

  const validate = useCallback(async () => {
    try {
      const r = await api.validate(job.id)
      setValidation(r)
      toast(r.ok ? 'validasi lolos' : 'validasi menemukan masalah')
    } catch (e) { toastError(e) }
  }, [job.id])
  useKey('v', validate, !!job.spec_version && !editing)

  const selNode = data.data?.graph.nodes.find((n) => n.id === selected)
  const selStep = data.data?.steps.find((st) => `step:${st.id}` === selected)
  const checksOn = useMemo(() => {
    const d = data.data
    if (!selNode || !d?.report) return []
    const names = d.graph.nodes.filter((n) => n.kind === 'check' && n.data.table === selNode.label).map((n) => n.label)
    return d.report.checks.filter((c) => names.includes(c.name))
  }, [data.data, selNode])

  const suggestionView = useMemo(() => {
    if (!sug || !data.data || selected !== sug.nodeId) return undefined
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
  }, [sug, data.data, selected, job.id, reload])

  const gates = runBlockers(allGates).map((g) => g.checkpoint)
  const last = job.runs.at(-1)

  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex h-12 flex-none items-center gap-3 border-b px-6">
          <Badge variant="neutral" className="font-mono">{job.spec_version ? `spec v${job.spec_version}` : 'belum ada spec'}</Badge>
          {last && (
            <Tip content={`Dijalankan ${fmtTime(last.at)}, ${last.seconds.toFixed(1)} detik`}>
              <Badge asChild dot variant={last.status === 'ok' ? 'success' : last.status === 'failed' ? 'error' : 'warning'}>
                <a href={`#/${encodeURIComponent(job.id)}/runs`}>Run terakhir {last.ref ?? ''}: {last.status}</a>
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
                <div className="flex items-center gap-2 font-semibold text-error">Run terakhir ditolak moyung <span className="font-mono text-[11px] font-normal text-t3">{fmtTime(job.last_run_error.at)}</span></div>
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
                  onPaneClick={() => setSelected(null)}
                  onNodesChange={onNodesChange}
                  onViewportChange={(vp) => setLod(vp.zoom < 0.55)}
                  nodesConnectable={false}
                  nodesDraggable
                  fitView
                  fitViewOptions={{ padding: '3%', maxZoom: 1 }}
                  minZoom={0.3}
                >
                  <FitOnChange deps={[density, laid.nodes.length, sideW, Object.keys(dims).length]} />
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--grid-dot)" />
                  {minimap && (
                    <MiniMap position="bottom-left" className="!mb-[68px] !ml-4" pannable zoomable
                      maskColor="rgb(13 16 20 / 0.7)" nodeColor={(n) => CAT_COLOR[(n.data as { category?: FlowNodeCategory }).category ?? 'step']} nodeBorderRadius={3} />
                  )}
                  <Panel position="bottom-left" className="!m-4">
                    <CanvasBar minimap={minimap} onMinimap={() => setMinimap((m) => !m)}
                      dirty={Object.keys(moved).length > 0} onAutoLayout={() => setMoved({})}
                      density={density} onDensity={() => { setDensity((d) => (d === 'compact' ? 'detailed' : 'compact')); setMoved({}) }} />
                  </Panel>
                </ReactFlow>
                </NodeActions.Provider>
              )}
            {job.run_requests.length > 0 && <RunRequestBanner job={job} reload={reload} blockers={gates} />}
          </div>
          <aside className={cn('relative flex flex-none flex-col bg-surface', dock === 'left' ? 'order-first border-r' : 'border-l')} style={{ width: sideW }} aria-label="Panel samping">
            <div
              role="separator" aria-orientation="vertical" aria-label="Ubah lebar panel samping" tabIndex={0}
              onPointerDown={startResize} onKeyDown={keyResize}
              className={cn('absolute inset-y-0 z-10 w-1.5 cursor-col-resize hover:bg-link/40 focus-visible:bg-link/60 focus-visible:outline-none', dock === 'left' ? '-right-[3px]' : '-left-[3px]')}
            />
            <Inspector
              key={`${selected}:${job.spec_version}`}
              tab={tab}
              onTab={setTab}
              extra={<Tip content={dock === 'left' ? 'Pindahkan panel ke kanan' : 'Pindahkan panel ke kiri'}><Button variant="ghost" size="sm" className="ml-auto" aria-label="Pindahkan panel samping" onClick={() => setDock((d) => (d === 'left' ? 'right' : 'left'))}>{dock === 'left' ? <PanelRight /> : <PanelLeft />}</Button></Tip>}
              node={selNode}
              view={laid.nodes.find((n) => n.id === selected)}
              report={data.data?.report ?? null}
              lastRun={last}
              validation={validation}
              summary={{ nodes: laid.nodes, waiting: gates.length, lastStatus: last?.status }}
              step={selStep}
              info={data.data?.catalog.find((c) => c.name === selStep?.node)}
              checksOn={checksOn}
              requests={job.run_requests.length}
              focus={focus}
              onClose={() => setSelected(null)}
              copilot={<Copilot job={job} reload={reload} seed={seed} />}
              suggestion={suggestionView}
              onSave={async (st, note) => {
                try {
                  const r = await api.patchSpec(job.id, { steps: [st] }, note)
                  toast(String(r.text ?? 'tersimpan').split('\n')[0])
                  reload()
                  return null
                } catch (e) { return (e as Error).message }
              }}
            />
          </aside>
        </div>
      </div>
      {editing && <JsonEditor job={job} onClose={(saved) => { setEditing(false); if (saved) reload() }} />}
    </>
  )
}

function RunButton({ job, reload, blockers: gates, shortcut }: { job: JobCtx['job']; reload: () => void; blockers: string[]; shortcut: boolean }) {
  const [busy, act] = useAction()
  const start = useCallback(() => {
    if (!job.spec_version || job.running || busy) return
    act(async () => {
      await api.run(job.id)
      toast(`run v${job.spec_version} dimulai`)
      reload()
    })
  }, [job, busy, act, reload])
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

function RunRequestBanner({ job, reload, blockers: gates }: { job: JobCtx['job']; reload: () => void; blockers: string[] }) {
  const req = job.run_requests.at(-1)!
  const n = job.run_requests.length
  const [busy, act] = useAction()
  const decline = async () => {
    if (!(await confirm({
      title: n > 1 ? `Tolak semua ${n} permintaan run?` : 'Tolak permintaan run ini?',
      description: 'Agent atau folder pantauan perlu meminta lagi kalau Anda berubah pikiran.',
      confirmLabel: n > 1 ? `Tolak ${n}` : 'Tolak',
      tone: 'danger',
    }))) return
    act(async () => { await api.declineRuns(job.id); toast('permintaan run ditolak'); reload() })
  }
  const run = () => act(async () => { await api.run(job.id); toast('run dimulai'); reload() })
  return (
    <div className="absolute top-4 right-20 left-6 z-[5] flex items-center gap-3 rounded-lg border border-agent/35 bg-surface p-3 text-[13px] shadow-lg" role="region" aria-label="Permintaan run">
      <span className="size-2 flex-none rounded-full bg-agent" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{req.by === 'watch' ? 'Folder pantauan meminta run' : `Agent meminta run${req.spec_version ? ` v${req.spec_version}` : ''}`}</div>
        <div className="text-t2">{req.reason}</div>
        {gates.length > 0 && <div className="mt-0.5 flex items-center gap-1 text-xs text-warning"><Clock className="size-3" />Setujui dulu: <span className="font-mono">{gates.join(', ')}</span></div>}
      </div>
      <Button variant="destructive" size="md" onClick={decline} disabled={busy}>{n > 1 ? `Tolak semua (${n})` : 'Tolak'}</Button>
      <Button size="md" className="ml-2" onClick={run} disabled={busy || job.running || gates.length > 0}><Play />{busy ? 'Memulai...' : 'Jalankan'}</Button>
    </div>
  )
}

/** Fit once the canvas has its real size and again when the node geometry changes (density, new graph). */
function FitOnChange({ deps }: { deps: unknown[] }) {
  const rf = useReactFlow()
  useEffect(() => {
    const t = window.setTimeout(() => rf.fitView({ padding: '3%', maxZoom: 1, duration: 200 }), 120)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return null
}

function CanvasBar({ minimap, onMinimap, dirty, onAutoLayout, density, onDensity }: { minimap: boolean; onMinimap: () => void; dirty: boolean; onAutoLayout: () => void; density: FlowNodeDensity; onDensity: () => void }) {
  const rf = useReactFlow()
  const { zoom } = useViewport()
  const fit = () => rf.fitView({ padding: '3%', maxZoom: 1, duration: 250 })
  return (
    <div className="flex items-center gap-0.5 rounded-lg border bg-surface/90 p-[3px] shadow-xl shadow-black/35 backdrop-blur" role="toolbar" aria-label="Kontrol kanvas">
      <Tip content="Perkecil" side="top"><Button variant="ghost" size="icon-sm" className="size-7 text-t2" onClick={() => rf.zoomOut({ duration: 150 })} aria-label="Perkecil"><Minus /></Button></Tip>
      <span className="min-w-[38px] text-center font-mono text-[11px] text-t3" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <Tip content="Perbesar" side="top"><Button variant="ghost" size="icon-sm" className="size-7 text-t2" onClick={() => rf.zoomIn({ duration: 150 })} aria-label="Perbesar"><Plus /></Button></Tip>
      <Tip content="Muat semua node di layar" side="top"><Button variant="ghost" size="icon-sm" className="size-7 text-t2" onClick={fit} aria-label="Muat semua"><Maximize /></Button></Tip>
      <span className="mx-[3px] h-[18px] w-px bg-border" aria-hidden />
      <Tip content={minimap ? 'Sembunyikan peta mini' : 'Tampilkan peta mini'} side="top">
        <Button variant="ghost" size="icon-sm" className="size-7 text-t2 aria-pressed:bg-raised aria-pressed:text-t1" onClick={onMinimap} aria-pressed={minimap} aria-label="Peta mini"><MapIcon /></Button>
      </Tip>
      <Tip content={density === 'detailed' ? 'Ringkas node (hanya nama dan status)' : 'Tampilkan detail node (baris, kolom, durasi)'} side="top">
        <Button variant="ghost" size="icon-sm" className="size-7 text-t2 aria-pressed:bg-raised aria-pressed:text-t1" onClick={onDensity} aria-pressed={density === 'detailed'} aria-label="Detail node"><Rows3 /></Button>
      </Tip>
      <Tip content={dirty ? 'Kembalikan susunan otomatis' : 'Susunan sudah otomatis. Seret node untuk memindah.'} side="top">
        <Button variant="ghost" size="sm" className="h-7 text-xs text-t2" onClick={() => { onAutoLayout(); window.setTimeout(fit, 30) }}><LayoutGrid />Rapikan</Button>
      </Tip>
    </div>
  )
}

function JsonEditor({ job, onClose }: { job: Job; onClose: (saved: boolean) => void }) {
  const spec = useAsync(() => api.spec(job.id), [job.id])
  const [text, setText] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, act] = useAction()
  const value = text ?? spec.data?.text ?? ''
  const dirty = text !== null && text !== (spec.data?.text ?? '')
  const body = value.trim() || '{"sources": {}, "steps": [], "outputs": {}}'
  const parseError = useMemo(() => {
    if (!value.trim()) return null
    try { JSON.parse(value); return null } catch (e) { return (e as Error).message }
  }, [value])
  const lines = value.split('\n').length

  const close = async () => {
    if (!dirty || await confirm({ title: 'Buang perubahan yang belum disimpan?', description: 'Isi editor akan kembali ke spec yang tersimpan.', confirmLabel: 'Buang', tone: 'danger' })) onClose(false)
  }
  const check = () => act(async () => {
    try { setResult(await api.validate(job.id, body)) } catch (e) { setResult({ ok: false, text: (e as Error).message }) }
  })
  const save = () => {
    if (parseError || busy) return
    act(async () => {
      try {
        const r = await api.saveSpec(job.id, body, note.trim() || 'ubah spec lewat editor JSON')
        toast(String(r.text ?? 'tersimpan').split('\n')[0])
        onClose(true)
      } catch (e) { setResult({ ok: false, text: (e as Error).message }) }
    })
  }
  const format = () => { try { setText(JSON.stringify(JSON.parse(value), null, 2)) } catch (e) { setResult({ ok: false, text: `JSON tidak valid: ${(e as Error).message}` }) } }
  const onKey = (e: ReactKeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save() }
    else if (mod && e.key === 'Enter') { e.preventDefault(); check() }
    else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); format() }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(e) => { e.preventDefault(); close() }}
        onPointerDownOutside={(e) => e.preventDefault()}
        onKeyDown={onKey}
        className="flex h-[calc(100vh-48px)] w-[calc(100vw-48px)] max-w-none flex-row gap-0 overflow-hidden border-input bg-canvas p-0 sm:max-w-none"
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <DialogHeader className="flex-row items-center gap-2 space-y-0 border-b px-4 py-2.5 text-left">
            <Braces className="size-4 text-t3" />
            <DialogTitle className="text-sm font-semibold">Editor JSON spec</DialogTitle>
            <Badge variant="neutral" className="font-mono">v{spec.data?.version ?? 0}</Badge>
            {dirty && <Badge variant="warning" dot>belum disimpan</Badge>}
            {parseError ? <Badge variant="error"><CircleAlert />JSON tidak valid</Badge> : value.trim() ? <Badge variant="success"><CheckCircle2 />JSON valid</Badge> : null}
            <DialogDescription className="ml-auto text-xs text-t3">Untuk bagian spec yang belum punya form</DialogDescription>
          </DialogHeader>
          <div className="relative flex min-h-0 flex-1">
            <textarea
              className="flex-1 resize-none border-0 bg-canvas p-4 font-mono text-[12.5px] leading-[1.6] text-t1 outline-none"
              spellCheck={false}
              autoFocus
              value={value}
              onChange={(e) => setText(e.target.value)}
              aria-label="Spec JSON"
              aria-invalid={!!parseError}
            />
          </div>
          {parseError && <div className="border-t border-error/30 bg-error/[0.06] px-4 py-1.5 font-mono text-xs text-error" role="status">{parseError}</div>}
          <DialogFooter className="flex-row items-center gap-2 border-t bg-surface px-4 py-2.5 sm:justify-start">
            <Button variant="outline" size="md" onClick={check} disabled={busy}><CheckCircle2 />Validasi <Kbd>Ctrl ↵</Kbd></Button>
            <Button variant="ghost" size="md" className="text-t2" onClick={format} disabled={!!parseError}>Format <Kbd>Ctrl ⇧ F</Kbd></Button>
            <input
              className="h-[30px] w-80 rounded-[4px] border border-input bg-canvas px-2.5 text-xs text-t1 outline-none placeholder:text-t3 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"
              value={note} onChange={(e) => setNote(e.target.value)} placeholder="Catatan versi: apa yang diubah dan kenapa" aria-label="Catatan versi"
            />
            <span className="ml-auto font-mono text-[11px] whitespace-nowrap text-t3">{lines} baris</span>
            <Button variant="ghost" size="md" className="text-t2" onClick={close}>Tutup <Kbd>Esc</Kbd></Button>
            <Button size="md" onClick={save} disabled={busy || !!parseError}>
              {busy ? 'Menyimpan...' : `Simpan sebagai v${(spec.data?.version ?? 0) + 1}`} <Kbd>Ctrl S</Kbd>
            </Button>
          </DialogFooter>
        </div>
        <aside className="flex w-[400px] flex-none flex-col border-l bg-surface">
          <div className="border-b px-4 py-3 text-sm font-semibold">Hasil validasi</div>
          <div className="min-h-0 flex-1 overflow-auto p-4">
            {result ? (
              <div className={cn('rounded-lg border p-3', result.ok ? 'border-success/35 bg-success/[0.06]' : 'border-error/35 bg-error/[0.06]')} role={result.ok ? undefined : 'alert'}>
                <div className={cn('mb-2 flex items-center gap-1.5 text-xs font-semibold', result.ok ? 'text-success' : 'text-error')}>
                  {result.ok ? <CheckCircle2 className="size-3.5" /> : <CircleAlert className="size-3.5" />}{result.ok ? 'Lolos' : 'Ditolak moyung'}
                </div>
                <pre className="m-0 font-mono text-xs leading-relaxed whitespace-pre-wrap text-t1">{result.text}</pre>
              </div>
            ) : (
              <p className="m-0 text-xs text-t3">Validasi memeriksa spec terhadap file tanpa menjalankannya. Pesannya langsung dari moyung.</p>
            )}
          </div>
        </aside>
      </DialogContent>
    </Dialog>
  )
}
