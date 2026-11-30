import {
  Background, BackgroundVariant, MiniMap, Panel, ReactFlow, useReactFlow, useViewport, type NodeChangeset, type NodeMouseHandler,
} from '@xyflow/react'
import {
  Bot, Braces, CheckCircle2, CircleAlert, Clock, LayoutGrid, Lock, Map as MapIcon, Maximize, Minus, MousePointerClick, Play, Plus, SendHorizontal, Workflow,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/utils'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { Tip } from '@/components/tip'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { api, type ChatMsg, type FlowNode as ApiNode, type Job, type NodeInfo } from '../api'
import { go, runBlockers, type JobCtx } from '../route'
import { FlowNode } from '../components/FlowNode'
import { Markdown } from '../components/Markdown'
import { NodeForm, type Step } from '../components/NodeForm'
import { layout } from '../flowLayout'
import type { FlowNodeCategory, FlowNodeType } from '../components/FlowNode'
import { Callout, Empty, ErrorBox, Loading, Meta, Section, Tabs } from '../ui'
import { fmtTime, toast, toastError, useAction, useAsync, useKey } from '../lib'
import { confirm } from '@/confirm'

const nodeTypes = { flow: FlowNode }

export function FlowPage({ job, gates: allGates, reload }: JobCtx) {
  const loadGate = allGates.find((g) => g.checkpoint === 'before_load')
  const data = useAsync(async () => {
    const [graph, run, spec, nodes] = await Promise.all([api.flow(job.id), api.lastRun(job.id), api.spec(job.id), api.nodes()])
    const parsed = spec.text ? (JSON.parse(spec.text) as { steps?: Step[] }) : {}
    return { graph, report: run.report, steps: parsed.steps ?? [], catalog: nodes }
  }, [job.id, job.spec_version, job.runs.length])
  const [selected, setSelected] = useState<string | null>(null)
  const [side, setSide] = useState<'inspector' | 'copilot'>('inspector')
  const [editing, setEditing] = useState(false)
  const [validation, setValidation] = useState<{ ok: boolean; text: string } | null>(null)

  const laid = useMemo(
    () => (data.data ? layout(data.data.graph, data.data.report, !!loadGate?.blocking) : { nodes: [], edges: [] }),
    [data.data, loadGate?.blocking],
  )
  const posKey = `flow-pos:${job.id}`
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>(() => {
    try { return JSON.parse(localStorage.getItem(posKey) ?? '{}') } catch { return {} }
  })
  useEffect(() => { localStorage.setItem(posKey, JSON.stringify(moved)) }, [posKey, moved])
  const [minimap, setMinimap] = useState(false)
  const nodes = useMemo(
    () => laid.nodes.map((n) => ({ ...n, position: moved[n.id] ?? n.position, selected: n.id === selected })),
    [laid, moved, selected],
  )
  // xyflow v13 passes a Changeset; we only keep drag positions, everything else is derived.
  const onNodesChange = useCallback((changes: NodeChangeset<FlowNodeType & { selected: boolean }>) => {
    const pos = changes.getByType('position').filter((c) => c.position)
    if (pos.length) setMoved((m) => ({ ...m, ...Object.fromEntries(pos.map((c) => [c.id, c.position!])) }))
  }, [])
  const onNode: NodeMouseHandler = useCallback((_, n) => { setSelected(n.id); setSide('inspector') }, [])

  const validate = useCallback(async () => {
    try {
      const r = await api.validate(job.id)
      setValidation(r)
      toast(r.ok ? 'validasi lolos' : 'validasi menemukan masalah')
    } catch (e) { toastError(e) }
  }, [job.id])
  useKey('v', validate, !!job.spec_version && !editing)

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
          <div className="flow-wrap">
            {data.loading && !data.data ? <Loading /> : data.error ? <ErrorBox error={data.error} onRetry={data.reload} />
              : !laid.nodes.length ? (
                <Empty center icon={Workflow} title="Belum ada pipeline" action={<Button size="md" onClick={() => setSide('copilot')}><Bot />Minta co-pilot membuat spec</Button>}>
                  Unggah file di Eksplorasi, lalu tulis spec lewat Edit JSON atau minta co-pilot.
                </Empty>
              ) : (
                <ReactFlow
                  nodes={nodes}
                  edges={laid.edges}
                  nodeTypes={nodeTypes}
                  onNodeClick={onNode}
                  onPaneClick={() => setSelected(null)}
                  onNodesChange={onNodesChange}
                  nodesConnectable={false}
                  nodesDraggable
                  fitView
                  fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
                  minZoom={0.3}
                >
                  <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--grid-dot)" />
                  {minimap && (
                    <MiniMap position="bottom-left" className="!mb-[68px] !ml-4" pannable zoomable
                      maskColor="rgb(13 16 20 / 0.7)" nodeColor={(n) => CAT_COLOR[(n.data as { category?: FlowNodeCategory }).category ?? 'step']} nodeBorderRadius={3} />
                  )}
                  <Panel position="bottom-left" className="!m-4">
                    <CanvasBar minimap={minimap} onMinimap={() => setMinimap((m) => !m)}
                      dirty={Object.keys(moved).length > 0} onAutoLayout={() => setMoved({})} />
                  </Panel>
                </ReactFlow>
              )}
            {job.run_requests.length > 0 && <RunRequestBanner job={job} reload={reload} blockers={gates} />}
          </div>
          <aside className="flex w-[400px] flex-none flex-col border-l bg-surface" aria-label="Panel samping">
            <Tabs
              value={side}
              onChange={setSide}
              tabs={[['inspector', 'Detail node'], ['copilot', <>Co-pilot{job.run_requests.length > 0 && <Badge variant="agent" className="h-[18px] px-1.5 font-mono text-[11px]">{job.run_requests.length}</Badge>}</>]]}
            />
            <div className="min-h-0 flex-1 overflow-auto">
              {side === 'inspector'
                ? <Inspector
                    key={`${selected}:${job.spec_version}`}
                    node={data.data?.graph.nodes.find((n) => n.id === selected)}
                    report={data.data?.report ?? null}
                    validation={validation}
                    summary={{ nodes: laid.nodes, waiting: gates.length, lastStatus: last?.status }}
                    step={data.data?.steps.find((st) => `step:${st.id}` === selected)}
                    info={data.data?.catalog.find((c) => c.name === data.data?.steps.find((st) => `step:${st.id}` === selected)?.node)}
                    onSave={async (st, note) => {
                      try {
                        const r = await api.patchSpec(job.id, { steps: [st] }, note)
                        toast(String(r.text ?? 'tersimpan').split('\n')[0])
                        reload()
                        return null
                      } catch (e) { return (e as Error).message }
                    }}
                  />
                : <Copilot job={job} reload={reload} />}
            </div>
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

const CAT_COLOR: Record<FlowNodeCategory, string> = {
  source: '#4d8dfa', step: '#a18be8', check: '#26b58b', output: '#2bb3a8', load: '#2bb3a8', ml: '#d9a441',
}
const CAT_LABEL: Record<FlowNodeCategory, string> = {
  source: 'sumber', step: 'transformasi', check: 'pemeriksaan', output: 'output', load: 'muat', ml: 'ML',
}

type FlowSummary = { nodes: FlowNodeType[]; waiting: number; lastStatus?: string }

function InspectorEmpty({ summary, validation }: { summary: FlowSummary; validation: { ok: boolean; text: string } | null }) {
  const byCat = new Map<FlowNodeCategory, number>()
  for (const n of summary.nodes) { const c = n.data.category ?? 'step'; byCat.set(c, (byCat.get(c) ?? 0) + 1) }
  const failed = summary.nodes.filter((n) => n.data.status === 'failed' || n.data.status === 'blocked').length
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 py-8 text-center">
      <div className="mb-2 grid size-11 place-items-center rounded-xl border bg-raised text-t3 [&>svg]:size-[22px]"><MousePointerClick /></div>
      <div className="text-sm font-semibold text-t1">Pilih node</div>
      <p>Klik node di kanvas untuk melihat konfigurasi, schema keluar, dan hasil run terakhir.</p>
      {summary.nodes.length > 0 && (
        <>
          <div className="mt-4 grid w-full grid-cols-2 gap-2 text-left">
            <div className="rounded-md border bg-canvas px-3 py-2"><b className="block text-base font-semibold text-t1">{summary.nodes.length}</b><span className="text-[11px] text-t3">node</span></div>
            <div className="rounded-md border bg-canvas px-3 py-2"><b className={cn('block text-base font-semibold', summary.waiting ? 'text-warning' : 'text-t1')}>{summary.waiting}</b><span className="text-[11px] text-t3">persetujuan tertunda</span></div>
            <div className="rounded-md border bg-canvas px-3 py-2"><b className={cn('block text-base font-semibold', failed ? 'text-error' : 'text-t1')}>{failed}</b><span className="text-[11px] text-t3">gagal / ditahan</span></div>
            <div className="rounded-md border bg-canvas px-3 py-2"><b className="block text-base font-semibold text-t1">{summary.lastStatus ?? '-'}</b><span className="text-[11px] text-t3">run terakhir</span></div>
          </div>
          <div className="mt-3 flex flex-wrap justify-center gap-1.5">
            {[...byCat].map(([c, n]) => (
              <Badge key={c} variant="outline" className="gap-1.5 border-border text-t2"><span className="size-2 rounded-full" style={{ background: CAT_COLOR[c] }} />{n} {CAT_LABEL[c]}</Badge>
            ))}
          </div>
        </>
      )}
      {validation && <Callout tone={validation.ok ? 'success' : 'error'} className="mt-4 w-full text-left"><pre className="m-0 font-mono text-xs whitespace-pre-wrap text-t1">{validation.text}</pre></Callout>}
    </div>
  )
}

function CanvasBar({ minimap, onMinimap, dirty, onAutoLayout }: { minimap: boolean; onMinimap: () => void; dirty: boolean; onAutoLayout: () => void }) {
  const rf = useReactFlow()
  const { zoom } = useViewport()
  const fit = () => rf.fitView({ padding: 0.15, maxZoom: 1, duration: 250 })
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
      <Tip content={dirty ? 'Kembalikan susunan otomatis' : 'Susunan sudah otomatis. Seret node untuk memindah.'} side="top">
        <Button variant="ghost" size="sm" className="h-7 text-xs text-t2" onClick={() => { onAutoLayout(); window.setTimeout(fit, 30) }}><LayoutGrid />Rapikan</Button>
      </Tip>
    </div>
  )
}

function Inspector({ node, report, validation, summary, step, info, onSave }: {
  node?: ApiNode; report: import('../api').RunReport | null; validation: { ok: boolean; text: string } | null
  summary: FlowSummary; step?: Step; info?: NodeInfo; onSave: (s: Step, note: string) => Promise<string | null>
}) {
  if (!node) return <InspectorEmpty summary={summary} validation={validation} />
  const stat = report?.nodes.find((x) => x.id === node.label)
  const check = node.kind === 'check' ? report?.checks.find((c) => c.name === node.label) : undefined
  const blockedBy = report?.blocked?.[node.label]
  const schema = stat?.schema_out ?? []
  return (
    <>
      <Section>
        <div className="text-[11px] font-semibold tracking-wider text-t3 uppercase">{node.zone} · {node.kind}</div>
        <div className="mt-0.5 font-mono text-[15px] font-semibold break-all text-t1">{node.label}</div>
        {(blockedBy || check) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {blockedBy && <Badge variant="warning"><Lock />ditahan oleh {blockedBy.join(', ')}</Badge>}
            {check && <Badge variant={check.passed ? 'success' : 'error'}>{check.passed ? <CheckCircle2 /> : <CircleAlert />}{check.passed ? 'lolos' : `gagal, ${check.bad_rows} baris`}</Badge>}
          </div>
        )}
      </Section>
      {check?.message && <Section title="Pesan"><div className="text-[13px] text-error">{check.message}</div></Section>}
      <Section title="Config">
        {step && info ? <NodeForm step={step} info={info} onSave={onSave} /> : <pre className="m-0 font-mono text-xs whitespace-pre-wrap text-t1">{JSON.stringify(node.data, null, 2)}</pre>}
      </Section>
      {stat && (
        <Section title="Run terakhir">
          <Meta rows={[['rows', `${stat.rows_in} -> ${stat.rows_out}`], ['kolom', stat.columns], ['detik', stat.seconds.toFixed(2)], ...(stat.note ? [['catatan', stat.note] as [string, string]] : [])]} />
        </Section>
      )}
      {schema.length > 0 && (
        <Section title="Schema keluar">
          <Table>
            <TableHeader><TableRow><TableHead>kolom</TableHead><TableHead>tipe</TableHead></TableRow></TableHeader>
            <TableBody>
              {schema.map((s) => { const [n, ...t] = s.split(' '); return <TableRow key={s}><TableCell className="font-mono text-xs">{n}</TableCell><TableCell className="font-mono text-xs text-t2">{t.join(' ')}</TableCell></TableRow> })}
            </TableBody>
          </Table>
        </Section>
      )}
    </>
  )
}

function Copilot({ job, reload }: { job: JobCtx['job']; reload: () => void }) {
  const log = useAsync(() => api.chatLog(job.id), [job.id])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [local, setLocal] = useState<ChatMsg[]>([])
  const msgs = [...(log.data ?? []), ...local]
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msgs.length, busy])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    setLocal([{ role: 'user', content: text }])
    setBusy(true)
    try {
      await api.chat(job.id, text)
    } catch (x) { toastError(x) } finally {
      setBusy(false)
      setLocal([])
      log.reload()
      reload()
    }
  }
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4" aria-live="polite" ref={scroller}>
        {log.loading && !log.data ? <Loading /> : msgs.length === 0 ? (
          <p className="m-0 text-xs text-t3">Co-pilot memakai tool moyung untuk membaca file, menulis spec, dan memvalidasi. Ia tidak menjalankan pipeline; ia meminta run dan Anda yang menekan Run.</p>
        ) : msgs.map((m, i) => (
          <div key={i} className={cn('flex flex-col gap-1', m.role === 'user' ? 'items-end' : 'items-start')}>
            <div className={cn('max-w-[90%] rounded-lg px-3 py-2 text-[13px] leading-relaxed text-t1', m.role === 'user' ? 'self-end bg-link/15 whitespace-pre-wrap' : 'self-start bg-raised')}>
              {m.role === 'user' ? m.content : m.content ? <Markdown text={m.content} /> : `(berhenti: ${m.stopped ?? 'tanpa teks'})`}
            </div>
            {m.trace && m.trace.length > 0 && (
              <details className="w-full font-mono text-[11px] text-t3">
                <summary className="cursor-pointer select-none hover:text-t2">{m.trace.length} panggilan tool{m.tokens ? `, ${m.tokens.toLocaleString('id-ID')} token` : ''}</summary>
                <div className="mt-1 flex flex-col gap-0.5 border-l pl-2">
                  {m.trace.map((t, k) => <div key={k} className="truncate"><span className={t.agent.startsWith('sub:') ? 'text-agent' : ''}>{t.agent}</span> · {t.tool} · <span>{t.result.split('\n')[0].slice(0, 80)}</span></div>)}
                </div>
              </details>
            )}
            {m.stopped === 'ask_human' && <Badge variant="warning"><Clock />Agent menunggu jawaban Anda di Persetujuan.</Badge>}
            {m.stopped === 'request_run' && <Badge variant="agent"><Play />Agent meminta run. Konfirmasi di kanvas Alur.</Badge>}
            {m.stopped === 'error' && <Badge variant="error"><CircleAlert />LLM gagal dipanggil.</Badge>}
          </div>
        ))}
        {busy && <div className="self-start rounded-lg bg-raised px-3 py-2 text-[13px] text-t3">Agent bekerja...</div>}
      </div>
      <form className="relative border-t p-3" onSubmit={send}>
        <Textarea
          className="min-h-[76px] resize-none pr-11 text-[13px]"
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e) }}
          placeholder="Tanya atau minta perubahan. Enter kirim, Shift+Enter baris baru."
          aria-label="Pesan untuk co-pilot"
          disabled={busy}
        />
        <Button type="submit" size="icon-md" className="absolute right-5 bottom-5" disabled={busy || !draft.trim()} aria-label="Kirim"><SendHorizontal /></Button>
      </form>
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
