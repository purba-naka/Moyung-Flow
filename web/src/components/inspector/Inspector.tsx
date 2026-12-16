import { CheckCircle2, ChevronRight, CircleAlert, Lock, MousePointerClick, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/utils'
import type { CheckResult, FlowNode as ApiNode, NodeInfo, RunReport, RunSummary } from '../../api'
import { fmtDur, fmtNum } from '../../lib'
import { splitColumn } from '../../nodeSummary'
import { Callout, Meta, Status, Tabs } from '../../ui'
import { OVERLINE } from '../../uiStyle'
import { CATEGORY_LABEL, NodeIcon, STATUS_LABEL } from '../FlowNode'
import { RUN_STATUS_LABEL } from '../../labels'
import type { FlowNodeCategory, FlowNodeStatus, FlowNodeType } from '../FlowNode'
import { NodeForm, type Step } from '../NodeForm'
import { RunPanel } from './RunSummary'
import { CopilotSlot } from '../copilot/slot'

export type InspectorTab = 'detail' | 'copilot'
export type InspectorSection = 'config' | 'run'

export type FlowSummary = { nodes: FlowNodeType[]; waiting: number; lastStatus?: string }
type Validation = { ok: boolean; text: string } | null

const CAT_VAR: Record<FlowNodeCategory, string> = {
  source: 'var(--cat-source)', step: 'var(--cat-step)', check: 'var(--cat-check)', output: 'var(--cat-output)', load: 'var(--cat-load)', ml: 'var(--cat-ml)',
}

type Props = {
  tab: InspectorTab
  onTab: (t: InspectorTab) => void
  node?: ApiNode
  /** The same node as drawn on the canvas: category, state and metrics already derived. */
  view?: FlowNodeType
  report: RunReport | null
  lastRun?: RunSummary
  validation: Validation
  summary: FlowSummary
  /** Run history of the job (oldest first) for the overview when nothing is selected. */
  history?: RunSummary[]
  jobId?: string
  step?: Step
  info?: NodeInfo
  checksOn: CheckResult[]
  onSave: (s: Step, note: string) => Promise<string | null>
  /** Reports whether the config form holds unsaved edits. */
  onDirtyChange?: (dirty: boolean) => void
  onClose: () => void
  copilot: ReactNode
  requests: number
  extra?: ReactNode
  /** Open and scroll to a section (toolbar shortcuts). `n` makes repeated requests distinct. */
  focus?: { section: InspectorSection; n: number } | null
  /** A fix proposed by a run warning for this node, ready to apply. */
  suggestion?: SuggestionView
}

export type SuggestionView = {
  title: string; impact?: string; label: string; preview: string; error?: string
  onApply: () => Promise<string | null>; onDismiss: () => void
}

/**
 * Contextual inspector. One scrolling page per node: configuration, schema, profile and execution
 * together, each section collapsible. Without a selection it shows the pipeline overview and last
 * run. There is no row preview: the API only exposes run statistics and the output schema, so
 * nothing here pretends to show data.
 */
export function Inspector(p: Props) {
  const { node, view, tab } = p
  const category = view?.data.category ?? 'step'
  const status = view?.data.status ?? 'idle'
  const [copilotOpened, setCopilotOpened] = useState(tab === 'copilot')
  if (tab === 'copilot' && !copilotOpened) setCopilotOpened(true)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <CopilotSlot.Provider value={slot}>
      <Tabs
        value={tab}
        onChange={p.onTab}
        extra={<div className="ml-auto flex items-center gap-0.5"><span ref={setSlot} className={tab === 'copilot' ? 'contents' : 'hidden'} />{p.extra}</div>}
        tabs={[
          ['detail', 'Detail'],
          ['copilot', <>Co-pilot{p.requests > 0 && <Badge variant="agent" className="h-[18px] px-1.5 font-mono text-caption">{p.requests}</Badge>}</>],
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        {copilotOpened && <div className="h-full" hidden={tab !== 'copilot'}>{p.copilot}</div>}
        <div hidden={tab === 'copilot'}>
          {node && view ? (
            <div className="flex items-start gap-2.5 border-b px-4 py-3" style={{ ['--accent' as string]: CAT_VAR[category] }}>
              <span className="mt-0.5 grid size-7 flex-none place-items-center rounded-md bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-[var(--accent)] ring-1 ring-[color-mix(in_srgb,var(--accent)_30%,transparent)] [&>svg]:size-4"><NodeIcon category={category} subkind={view.data.subkind} /></span>
              <div className="min-w-0 flex-1">
                <div className="text-micro font-semibold tracking-[0.06em] text-[var(--accent)] uppercase">{CATEGORY_LABEL[category]} · {node.kind}</div>
                <div className="font-mono text-title leading-snug font-semibold break-all text-t1">{node.label}</div>
                <Status s={status} className="mt-0.5 text-caption">{STATUS_LABEL[status as FlowNodeStatus]}</Status>
              </div>
              <Button variant="ghost" size="icon-sm" className="-mr-1.5 text-t3" aria-label="Batalkan pilihan node" onClick={p.onClose}><X /></Button>
            </div>
          ) : null}
          {node ? <NodeDetail {...p} node={node} /> : <Overview summary={p.summary} validation={p.validation} history={p.history} jobId={p.jobId}><RunBody report={p.report} lastRun={p.lastRun} /></Overview>}
        </div>
      </div>
    </CopilotSlot.Provider>
  )
}

/** Collapsible section; native <details> keeps keyboard and screen-reader behaviour for free. */
function Fold({ id, title, defaultOpen = true, focus, section, wide, children }: {
  id: string; title: ReactNode; defaultOpen?: boolean; focus?: Props['focus']; section?: InspectorSection; wide?: boolean; children: ReactNode
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (focus && section && focus.section === section && ref.current) {
      ref.current.open = true
      ref.current.scrollIntoView?.({ block: 'nearest' })
    }
  }, [focus, section])
  return (
    <details ref={ref} open={defaultOpen} data-section={id} className={cn('group self-start rounded-lg border bg-canvas', wide && 'col-span-full')}>
      <summary className={cn(OVERLINE, 'flex cursor-pointer list-none items-center gap-1.5 px-3.5 py-2.5 select-none hover:text-t2 [&::-webkit-details-marker]:hidden')}>
        <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
        {title}
      </summary>
      <div className="border-t px-3.5 py-3">{children}</div>
    </details>
  )
}

/** Cards sit in a grid that follows the panel width: 1 column when narrow, 2 once the panel is wide enough. */
function CardGrid({ children }: { children: ReactNode }) {
  return <div className="@container"><div className="grid grid-cols-1 gap-3 p-3 @lg:grid-cols-2">{children}</div></div>
}

function NodeDetail(p: Props & { node: ApiNode }) {
  const { node, report, step, info, onSave, focus } = p
  const stat = report?.nodes.find((x) => x.id === node.label)
  const check = node.kind === 'check' ? report?.checks.find((c) => c.name === node.label) : undefined
  const blockedBy = report?.blocked?.[node.label]
  return (
    <CardGrid>
      {p.suggestion && <SuggestionCard {...p.suggestion} />}
      {(blockedBy || check) && (
        <div className="col-span-full flex flex-wrap items-center gap-1.5">
          {blockedBy && <Badge variant="warning"><Lock />dilewati karena {blockedBy.join(', ')}</Badge>}
          {check && <Badge variant={check.passed ? 'success' : 'error'}>{check.passed ? <CheckCircle2 /> : <CircleAlert />}{check.passed ? 'lolos' : `gagal, ${check.bad_rows} baris`}</Badge>}
        </div>
      )}
      {check?.message && <div className="col-span-full rounded-lg border border-error/30 bg-error/5 px-3.5 py-2.5 text-body text-error">{check.message}</div>}
      {stat && (
        <div className="col-span-full grid grid-cols-2 gap-2 @md:grid-cols-4" role="group" aria-label="Statistik run">
          <Stat label="masuk" value={fmtNum(stat.rows_in)} />
          <Stat label="keluar" value={fmtNum(stat.rows_out)} />
          <Stat label="kolom" value={String(stat.columns)} />
          <Stat label="durasi" value={fmtDur(stat.seconds)} />
        </div>
      )}
      {stat?.note && <div className="col-span-full text-xs text-t2">{stat.note}</div>}
      <NodeFacts node={node} view={p.view} hasStat={!!stat} />
      <Fold id="config" title="Konfigurasi" wide focus={focus} section="config">
        {step && info
          ? <NodeForm key={node.id} step={step} info={info} onSave={onSave} onDirtyChange={p.onDirtyChange} />
          : <pre className="m-0 font-mono text-xs whitespace-pre-wrap text-t1">{JSON.stringify(node.data, null, 2)}</pre>}
      </Fold>
      {node.kind !== 'check' && <SchemaSection node={node} report={report} />}
      {node.kind !== 'check' && <ProfileSection node={node} report={report} checksOn={p.checksOn} />}
      <Fold id="run" title="Eksekusi terakhir (pipeline)" wide defaultOpen={false} focus={focus} section="run"><RunBody report={report} lastRun={p.lastRun} /></Fold>
    </CardGrid>
  )
}

/**
 * What the node on the canvas no longer spells out: columns, share of rows dropped and duration (an
 * output's file is in its profile section). Steps and sources already have the statistics tiles above; they only add
 * the dropped share. Nothing is shown that the run did not report.
 */
function NodeFacts({ node, view, hasStat }: { node: ApiNode; view?: FlowNodeType; hasStat: boolean }) {
  const d = view?.data
  const items: [string, ReactNode][] = []
  if (!hasStat && d?.rows != null) items.push([node.kind === 'check' ? 'baris bermasalah' : 'baris', fmtNum(d.rows)])
  if (d?.delta?.dropped) items.push(['dibuang', d.delta.dropped])
  if (!hasStat && d?.metrics?.columns != null) items.push(['kolom', String(d.metrics.columns)])
  if (!hasStat && d?.metrics?.seconds != null) items.push(['durasi', fmtDur(d.metrics.seconds)])
  if (!items.length) return null
  return (
    <dl className="col-span-full m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-body" aria-label="Hasil eksekusi node">
      {items.map(([k, v]) => (
        <div key={k} className="contents"><dt className="text-t3">{k}</dt><dd className="m-0 text-t1 tabular-nums">{v}</dd></div>
      ))}
    </dl>
  )
}

function SuggestionCard({ title, impact, label, preview, error, onApply, onDismiss }: SuggestionView) {
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<string | null>(null)
  const apply = async () => {
    setBusy(true)
    setFail(await onApply())
    setBusy(false)
  }
  return (
    <section className="col-span-full rounded-lg border border-warning/30 bg-warning/5 px-3.5 py-3" aria-label="Saran dari peringatan">
      <h3 className={cn(OVERLINE, 'mb-1.5 flex items-center gap-1.5 text-warning')}><TriangleAlert className="size-3.5" aria-hidden />Saran dari peringatan</h3>
      <div className="text-body font-medium text-t1">{title}</div>
      {impact && <div className="mt-0.5 text-xs text-t2">{impact}</div>}
      {preview && <pre className="m-0 mt-2 max-h-40 overflow-auto rounded-md border bg-canvas p-2 font-mono text-caption whitespace-pre-wrap text-t1" aria-label="Perubahan yang diusulkan">{preview}</pre>}
      {(error || fail) && <div role="alert" className="mt-2 text-xs text-error">{error ?? fail}</div>}
      <div className="mt-2.5 flex items-center gap-2">
        <Button size="md" onClick={apply} disabled={busy || !!error}>{busy ? 'Menyimpan...' : label}</Button>
        <Button variant="ghost" size="md" className="text-t2" onClick={onDismiss}>Abaikan</Button>
        <span className="ml-auto text-caption text-t3">Disimpan sebagai versi spec baru</span>
      </div>
    </section>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border bg-canvas px-3 py-2"><div className="text-micro tracking-wider text-t3 uppercase">{label}</div><div className="font-mono text-title font-medium text-t1 tabular-nums">{value}</div></div>
}

function Overview({ summary, validation, history = [], jobId, children }: { summary: FlowSummary; validation: Validation; history?: RunSummary[]; jobId?: string; children?: ReactNode }) {
  const byCat = new Map<FlowNodeCategory, number>()
  for (const n of summary.nodes) { const c = n.data.category ?? 'step'; byCat.set(c, (byCat.get(c) ?? 0) + 1) }
  const failed = summary.nodes.filter((n) => n.data.status === 'failed' || n.data.status === 'blocked').length
  const recent = history.slice(-5).reverse()
  const stat = (v: ReactNode, l: string, tone?: string) => (
    <div className="min-w-0"><b className={cn('block text-base leading-tight font-semibold tabular-nums', tone ?? 'text-t1')}>{v}</b><span className="text-caption text-t3">{l}</span></div>
  )
  return (
    <>
      <section className="flex flex-col gap-4 px-4 py-4">
        <p className="m-0 flex items-center gap-2 text-caption text-t3"><MousePointerClick className="size-3.5 flex-none" aria-hidden /><span><span className="font-medium text-t2">Pilih node</span> di kanvas untuk melihat konfigurasi, schema, dan hasil run.</span></p>
        {summary.nodes.length > 0 && (
          <div className="flex flex-col gap-3">
            <h3 className={OVERLINE}>Ringkasan pipeline</h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3">
              {stat(summary.nodes.length, 'node')}
              {stat(summary.nodes.filter((n) => !['idle', 'waiting', 'running'].includes(n.data.status ?? 'idle')).length, 'node punya hasil')}
              {stat(failed, 'gagal / dilewati', failed ? 'text-error' : undefined)}
              {stat(summary.waiting, 'persetujuan tertunda', summary.waiting ? 'text-warning' : undefined)}
              {stat(summary.lastStatus ? (RUN_STATUS_LABEL[summary.lastStatus] ?? summary.lastStatus) : '-', 'eksekusi terakhir')}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-t2">
              {[...byCat].map(([c, n]) => (
                <span key={c} className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: CAT_VAR[c] }} aria-hidden />{n} {CATEGORY_LABEL[c].toLowerCase()}</span>
              ))}
            </div>
          </div>
        )}
        {validation && <Callout tone={validation.ok ? 'success' : 'error'} className="w-full text-left"><pre className="m-0 font-mono text-xs whitespace-pre-wrap text-t1">{validation.text}</pre></Callout>}
        {recent.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center"><h3 className={OVERLINE}>Riwayat eksekusi</h3>{jobId && <a href={`#/${encodeURIComponent(jobId)}/runs`} className="tap ml-auto inline-flex items-center justify-end text-caption">Semua</a>}</div>
            <ul className="m-0 flex list-none flex-col p-0">
              {recent.map((r, k) => (
                <li key={k} className="flex items-center gap-2 py-1 text-caption">
                  <Status s={r.status === 'ok' ? 'ok' : r.status === 'failed' ? 'failed' : 'partial'}>{r.ref ?? '-'}</Status>
                  <span className="text-t3">{r.status}</span>
                  <span className="ml-auto font-mono text-t3 tabular-nums">{fmtDur(r.seconds)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <CardGrid><Fold id="run" title="Eksekusi terakhir (pipeline)" wide>{children}</Fold></CardGrid>
    </>
  )
}

const splitCol = splitColumn

const PREVIEW_COLS = 8

function SchemaSection({ node, report }: { node: ApiNode; report: RunReport | null }) {
  const [all, setAll] = useState(false)
  const stat = report?.nodes.find((x) => x.id === node.label)
  const schema = stat?.schema_out ?? []
  const shown = all ? schema : schema.slice(0, PREVIEW_COLS)
  return (
    <Fold id="schema" title={<>Skema{schema.length > 0 && <span className="font-mono font-normal tracking-normal text-t3">{schema.length}</span>}</>}>
      {!schema.length ? (
        <p className="m-0 text-xs text-t3">{report ? 'Eksekusi terakhir tidak melaporkan schema untuk node ini.' : 'Schema keluar dicatat saat run. Jalankan pipeline dulu.'}</p>
      ) : (
        <>
          <Table>
            <TableHeader><TableRow><TableHead>kolom</TableHead><TableHead>tipe</TableHead></TableRow></TableHeader>
            <TableBody>
              {shown.map((s) => { const [n, t] = splitCol(s); return <TableRow key={s}><TableCell className="font-mono text-xs">{n}</TableCell><TableCell className="font-mono text-xs text-t2">{t}</TableCell></TableRow> })}
            </TableBody>
          </Table>
          {schema.length > PREVIEW_COLS && (
            <Button variant="ghost" size="sm" className="mt-1.5 text-t2" onClick={() => setAll((v) => !v)}>
              {all ? 'Ringkas' : `Tampilkan semua ${schema.length} kolom`}
            </Button>
          )}
        </>
      )}
    </Fold>
  )
}

/** Derived only from numbers the run reported: retention, column types, checks reading this table, output file. */
function ProfileSection({ node, report, checksOn }: { node: ApiNode; report: RunReport | null; checksOn: CheckResult[] }) {
  const stat = report?.nodes.find((x) => x.id === node.label)
  const out = report?.outputs.find((o) => o.name === node.label)
  const types = new Map<string, number>()
  for (const s of stat?.schema_out ?? []) { const t = splitCol(s)[1] || '?'; types.set(t, (types.get(t) ?? 0) + 1) }
  const kept = stat && stat.rows_in > 0 ? Math.round((stat.rows_out / stat.rows_in) * 1000) / 10 : null
  const empty = !stat && !out && !checksOn.length
  return (
    <Fold id="profile" title="Profil">
      {empty ? <p className="m-0 text-xs text-t3">Profil disusun dari hasil run. Untuk statistik per kolom sebuah file sumber, buka tab Eksplorasi.</p> : (
        <div className="flex flex-col gap-3">
          {stat && (
            <Meta rows={[
              ...(kept != null ? [['dipertahankan', `${kept}%`] as [string, string]] : []),
              ['baris dibuang', fmtNum(Math.max(0, stat.rows_in - stat.rows_out))],
            ]} />
          )}
          {types.size > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-xs text-t2">
              {[...types].map(([t, n]) => <span key={t}>{t} <span className="text-t1">{n}</span></span>)}
            </div>
          )}
          {out && <Meta rows={[['format', out.format], ['baris', fmtNum(out.rows)], ['kolom', out.columns], ['path', out.path]]} />}
          {checksOn.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Pemeriksaan pada tabel ini">
              {checksOn.map((c) => (
                <li key={c.name} className="flex items-start gap-2 text-body">
                  {c.passed ? <CheckCircle2 className="mt-0.5 size-3.5 flex-none text-success" aria-label="lolos" /> : <CircleAlert className="mt-0.5 size-3.5 flex-none text-error" aria-label="gagal" />}
                  <span className="min-w-0"><span className="font-mono text-t1">{c.name}</span> <span className="text-t3">{c.kind}</span>{!c.passed && <span className="block text-error">{c.bad_rows} baris bermasalah{c.message ? `: ${c.message}` : ''}</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Fold>
  )
}

function RunBody({ report, lastRun }: { report: RunReport | null; lastRun?: RunSummary }) {
  if (!report) return <p className="m-0 text-xs text-t3">Belum ada run.</p>
  return <RunPanel report={report} lastRun={lastRun} />
}
