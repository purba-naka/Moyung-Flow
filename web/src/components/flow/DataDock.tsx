import { CheckCircle2, ChevronDown, ChevronUp, CircleAlert, RotateCw } from 'lucide-react'
import { Suspense, lazy, useEffect, useMemo, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import { api, type CheckResult, type FlowNode as ApiNode, type NodeStat, type RunReport, type RunSummary } from '../../api'
import type { Columns as TableColumns, SpecShape } from '../../draft'
import { RUN_STATUS_LABEL } from '../../labels'
import { fmtDur, fmtNum, fmtTime, useAsync, useNarrow, useStoredFlag, useStoredNumber } from '../../lib'
import { splitColumn } from '../../nodeSummary'
import { Callout, Status } from '../../ui'
import { Tabs } from '@/components/TabRow'
import { useLeaving } from '@/components/useLeaving'
import { OVERLINE, uiScale } from '../../uiStyle'
import { CATEGORY_LABEL, type FlowNodeCategory, type FlowNodeType } from '../FlowNode'
import { typeMark } from '../FlowNode/typeMark'
import { Fact, Facts } from '../inspector/Facts'
import type { DockTable } from './DockGrid'
import { RunPanel } from '../inspector/RunSummary'

const DraftRows = lazy(() => import('./DraftRows'))
const DockGrid = lazy(() => import('./DockGrid'))

export type FlowSummary = { nodes: FlowNodeType[]; waiting: number }
export type Validation = { ok: boolean; text: string } | null
type View = 'data' | 'columns' | 'stats'
/** How to show a table the last run did not make, or made differently. */
export type Preview = {
  spec: SpecShape
  columns: TableColumns
  /** What the rows of a table depend on, when they have to be computed for looking; nothing when the last run has them. */
  recipe: (table: string) => string | undefined
  /** The first thing on the way to the table that is not filled in. */
  problem: (table: string, node: string) => string | undefined
  /** The node itself is new or edited. */
  changed: (nodeId: string) => boolean
  onStats: (spec: SpecShape, nodes: NodeStat[]) => void
}

type Props = {
  jobId: string
  specVersion: number | null
  node?: ApiNode
  /** The same node as drawn: category, state and metrics already derived. */
  view?: FlowNodeType
  report: RunReport | null
  /** The last run as it was, without the draft. */
  lastRun: RunReport | null
  checksOn: CheckResult[]
  validation: Validation
  summary: FlowSummary
  history: RunSummary[]
  onPick: (nodeId: string) => void
  preview: Preview
}

const MIN_H = 140
const defaultH = () => Math.round(264 * uiScale())
/** Its title row alone; a number, so the height can move between open and closed. */
const headH = () => 40 * uiScale()
const maxH = () => Math.max(MIN_H, Math.round(window.innerHeight * 0.7))

/**
 * The data under the canvas. It follows the selection: rows, columns and statistics of the selected
 * table, or the last run when nothing is selected. Everything shown was reported by a run.
 */
export function DataDock(p: Props) {
  const { node } = p
  const narrow = useNarrow()
  const [stored, setStored] = useStoredFlag(narrow ? 'flow-dock:m' : 'flow-dock')
  const open = stored ?? !narrow
  const [height, setHeight] = useStoredNumber('flow-dock-h', defaultH())
  const [drag, setDrag] = useState<number | null>(null)
  const leaving = useLeaving(open)
  const [view, setView] = useState<View>('data')
  const h = Math.min(drag ?? height, maxH())
  const clamp = (v: number) => Math.min(Math.max(MIN_H, Math.round(v)), maxH())

  const onPointerDown = (e: ReactPointerEvent) => {
    e.preventDefault()
    const y0 = e.clientY
    let last = h
    const move = (ev: PointerEvent) => { last = clamp(h + y0 - ev.clientY); setDrag(last) }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDrag(null); setHeight(last)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowUp') setHeight(clamp(h + 20))
    else if (e.key === 'ArrowDown') setHeight(clamp(h - 20))
    else if (e.key === 'Home') setHeight(defaultH())
  }

  return (
    <section aria-label="Panel data" className={cn('paper relative mx-3 mb-3 flex flex-none flex-col', drag == null && 'transition-[height] duration-240 ease-[var(--curve)]')} style={{ height: open ? h : narrow ? 'auto' : headH() }}>
      {open && !narrow && (
        <div role="separator" aria-orientation="horizontal" aria-label="Ubah tinggi panel data" aria-valuenow={h} aria-valuemin={MIN_H} aria-valuemax={maxH()} tabIndex={0}
          onPointerDown={onPointerDown} onKeyDown={onKeyDown} onDoubleClick={() => setHeight(defaultH())} title="Seret untuk mengubah tinggi; klik dua kali untuk mengembalikan"
          className="absolute inset-x-0 top-0 z-10 h-1.5 cursor-row-resize hover:bg-link/40 focus-visible:bg-link/60 focus-visible:outline-none" />
      )}
      <div className="flex min-h-10 flex-none items-center gap-3 pr-1.5 pl-4">
        <h2 className="m-0 max-w-[40%] truncate text-body font-bold text-t1">{node ? node.label : 'Eksekusi terakhir'}</h2>
        {node && open && (
          <Tabs value={view} onChange={setView} className="min-w-0 [&_[data-slot=tabs-list]]:h-10 [&_[data-slot=tabs-list]]:px-0"
            tabs={[['data', 'Data'], ['columns', 'Kolom'], ['stats', 'Statistik']]} />
        )}
        {!node && <span className="truncate text-caption text-t3"><span className="font-medium text-t2">Pilih node</span> di kanvas untuk melihat datanya.</span>}
        <Button variant="ghost" size="icon-md" className="ml-auto text-t2" aria-expanded={open} aria-label={open ? 'Tutup panel data' : 'Buka panel data'} onClick={() => setStored(!open)}>{open ? <ChevronDown /> : <ChevronUp />}</Button>
      </div>
      {(open || leaving) && (
        <div inert={leaving} className="flex min-h-0 flex-1 flex-col overflow-auto">
          {!node ? <Overview {...p} report={p.lastRun} /> : view === 'data' ? <Rows key={node.id} {...p} node={node} /> : view === 'columns' ? <Columns key={node.id} {...p} node={node} /> : <Stats {...p} node={node} />}
        </div>
      )}
    </section>
  )
}

const Note = ({ children }: { children: ReactNode }) => <p className="m-0 px-4 py-3 text-body text-t2">{children}</p>

/* ---------------- rows ---------------- */

/** The table whose rows a node is about. */
function tableOf(node: ApiNode, spec: SpecShape): string {
  if (node.zone === 'load') return String(spec.outputs?.[node.id.replace(/^load:/, '')]?.input ?? '')
  if (node.zone === 'output') return String(node.data.input ?? '')
  return node.kind === 'check' ? String(node.data.table ?? (node.data.left as { table?: string } | undefined)?.table ?? '') : node.label
}

/** Which table or file holds the rows of this node, as the last run left them. */
function rowsSource(node: ApiNode, report: RunReport | null): { from: 'table' | 'output'; name: string } | { none: string } {
  if (!report) return { none: 'Baris data tampil setelah pipeline dijalankan.' }
  if (node.zone === 'ml') return { none: 'Barisnya bisa dilihat di Hasil kalau tabel ini ditulis sebagai output.' }
  if (node.zone === 'output' || node.zone === 'load') {
    const name = node.zone === 'load' ? node.id.replace(/^load:/, '') : node.label
    if (report.outputs.some((o) => o.name === name)) return { from: 'output', name }
    const why = report.blocked?.[name]
    return { none: why ? `Tidak ada file: output ini dilewati karena ${why.join(', ')} gagal.` : 'Output ini tidak ditulis pada eksekusi terakhir.' }
  }
  const name = tableOf(node, {})
  return report.nodes.some((n) => n.id === name) ? { from: 'table', name } : { none: 'Eksekusi terakhir tidak menghasilkan tabel ini.' }
}

/** A short pause before asking: the server computes a step again, so clicking through nodes should not queue work. */
const WAIT_MS = 250

function Rows({ jobId, node, report, specVersion, preview }: Props & { node: ApiNode }) {
  const table = tableOf(node, preview.spec)
  const recipe = node.zone === 'ml' ? undefined : preview.recipe(table)
  if (recipe) {
    return <Suspense fallback={<Note>Menyiapkan pratinjau…</Note>}><DraftRows jobId={jobId} spec={preview.spec} table={table} recipe={recipe} problem={preview.problem(table, node.label)} onStats={preview.onStats} /></Suspense>
  }
  const src = node.zone === 'output' && report && preview.changed(node.id) ? { from: 'table' as const, name: table } : rowsSource(node, report)
  if ('none' in src) return <Note>{src.none}</Note>
  return <RowGrid jobId={jobId} src={src} report={report!} specVersion={specVersion} tested={node.kind === 'check'} />
}

function RowGrid({ jobId, src, report, specVersion, tested }: { jobId: string; src: { from: 'table' | 'output'; name: string }; report: RunReport; specVersion: number | null; tested: boolean }) {
  const [ready, setReady] = useState(false)
  useEffect(() => { const t = window.setTimeout(() => setReady(true), WAIT_MS); return () => window.clearTimeout(t) }, [])
  const at = [jobId, src.from, src.name, report.ref, report.spec_sha256, ready]
  const res = useAsync<DockTable | null>(
    () => (!ready ? Promise.resolve(null) : src.from === 'output' ? api.outputSample(jobId, src.name, { n: 100 }) : api.tableSample(jobId, src.name, 100)), at,
  )
  // The shapes of an output are asked for apart, so its rows do not wait for them.
  const shape = useAsync(() => (ready && src.from === 'output' ? api.outputProfile(jobId, src.name) : Promise.resolve(null)), at)
  const table = useMemo(() => res.data && { ...res.data, profile: res.data.profile ?? shape.data?.columns }, [res.data, shape.data])
  if (res.error) {
    return (
      <div className="flex items-center gap-3 px-4 py-3 text-body text-t2">
        <CircleAlert className="size-4 flex-none text-warning" aria-hidden />
        <span className="min-w-0 flex-1">{String((res.error as Error)?.message ?? res.error)}</span>
        <Button variant="outline" size="md" onClick={res.reload}><RotateCw />Coba lagi</Button>
      </div>
    )
  }
  if (!table) return <Note><span role="status">{src.from === 'table' ? 'Menghitung ulang tabel dari eksekusi terakhir…' : 'Membaca file output…'}</span></Note>
  const { rows, total } = table
  const scope = [
    tested && `tabel ${src.name}`,
    rows.length < total ? `${fmtNum(rows.length)} dari ${fmtNum(total)} baris` : `${fmtNum(total)} baris`,
    src.from === 'table' ? `dihitung ulang dari eksekusi ${report.ref ?? 'terakhir'}` : `dari file output eksekusi ${report.ref ?? 'terakhir'}`,
    specVersion && report.ref && report.ref !== `v${specVersion}` && `spec sekarang v${specVersion}, belum dijalankan`,
  ].filter(Boolean).join(' · ')
  return <Suspense fallback={<Note>Menyiapkan tabel…</Note>}><DockGrid table={table} label={`Baris ${src.name}`}>{scope}</DockGrid></Suspense>
}

/* ---------------- columns ---------------- */

const PREVIEW_COLS = 24

function Columns({ node, report, preview }: Props & { node: ApiNode }) {
  const [all, setAll] = useState(false)
  const src = rowsSource(node, report)
  const name = 'name' in src ? src.name : node.label
  const spec = node.zone === 'output' ? String(node.data.input ?? '') : name
  const stat = report?.nodes.find((x) => x.id === spec)
  const schema = stat?.schema_out ?? preview.columns[spec]?.map((c) => `${c.name} ${c.type}`) ?? []
  if (!report && !schema.length) return <Note>Kolom dicatat saat eksekusi. Jalankan pipeline dulu.</Note>
  if (!schema.length) return <Note>Eksekusi terakhir tidak melaporkan kolom untuk node ini.</Note>
  const shown = all ? schema : schema.slice(0, PREVIEW_COLS)
  return (
    <div className="p-4">
      <ul aria-label="Kolom tabel" className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(13.75rem,1fr))] gap-x-6 p-0">
        {shown.map((s) => {
          const [n, t] = splitColumn(s)
          return (
            <li key={s} className="flex h-7 items-center gap-2 border-b text-body">
              <span className="w-8 flex-none text-caption text-t3" aria-hidden>{typeMark(t)}</span>
              <span className="min-w-0 flex-1 truncate font-narrow font-medium text-t1" title={n}>{n}</span>
              <span className="flex-none text-caption text-t3">{t}</span>
            </li>
          )
        })}
      </ul>
      {schema.length > PREVIEW_COLS && <Button variant="ghost" size="sm" className="mt-2 -ml-3 text-t2" onClick={() => setAll((v) => !v)}>{all ? 'Ringkas' : `Tampilkan semua ${schema.length} kolom`}</Button>}
      {stat && stat.columns > schema.length && <p className="m-0 mt-2 text-caption text-t3">{schema.length} kolom pertama dari {fmtNum(stat.columns)}.</p>}
    </div>
  )
}

/* ---------------- statistics ---------------- */

function Stats({ node, view, report, checksOn }: Props & { node: ApiNode }) {
  const stat = report?.nodes.find((x) => x.id === node.label)
  const out = report?.outputs.find((o) => o.name === node.label)
  const d = view?.data
  if (!report) return <Note>Statistik dicatat saat eksekusi. Jalankan pipeline dulu.</Note>
  const inputs = view?.data.category === 'step' && stat ? stat : undefined
  const rows: [string, ReactNode][] = stat ? [
    ...(inputs ? [['Baris masuk', fmtNum(stat.rows_in)] as [string, ReactNode]] : []),
    ['Baris keluar', fmtNum(stat.rows_out)],
    ...(d?.delta?.dropped ? [['Dibuang', d.delta.dropped] as [string, ReactNode]] : []),
    ['Kolom', fmtNum(stat.columns)],
    ['Durasi', fmtDur(stat.seconds)],
  ] : [
    ...(d?.rows != null ? [[node.kind === 'check' ? 'Baris bermasalah' : 'Baris', fmtNum(d.rows)] as [string, ReactNode]] : []),
    ...(out ? [['Kolom', fmtNum(out.columns)], ['Format', out.format], ['File', out.path]] as [string, ReactNode][] : []),
    ...(d?.metrics?.seconds != null ? [['Durasi', fmtDur(d.metrics.seconds)] as [string, ReactNode]] : []),
  ]
  if (!rows.length && !checksOn.length) return <Note>Eksekusi terakhir tidak melaporkan angka untuk node ini.</Note>
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-5 p-4 md:grid-cols-2 xl:grid-cols-3">
      {rows.length > 0 && <Facts label="Hasil eksekusi node">{rows.map(([k, v]) => <Fact key={k} k={k}>{v}</Fact>)}</Facts>}
      {(checksOn.length > 0 || stat?.note) && (
        <div className="flex flex-col gap-3">
          {checksOn.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0" aria-label="Pemeriksaan pada tabel ini">
              {checksOn.map((c) => (
                <li key={c.name} className="flex items-start gap-2 text-body">
                  {c.passed ? <CheckCircle2 className="mt-0.5 size-3.5 flex-none text-success" aria-label="lolos" /> : <CircleAlert className="mt-0.5 size-3.5 flex-none text-error" aria-label="gagal" />}
                  <span className="min-w-0"><span className="font-medium text-t1">{c.name}</span> <span className="text-t3">{c.kind}</span>{!c.passed && <span className="block text-error">{c.message || `${fmtNum(c.bad_rows)} baris bermasalah`}</span>}</span>
                </li>
              ))}
            </ul>
          )}
          {stat?.note && <p className="m-0 text-caption text-t3">Catatan mesin: {stat.note}</p>}
        </div>
      )}
    </div>
  )
}

/* ---------------- nothing selected: the last run ---------------- */

/** What went wrong and what it held back, before any other fact of the run. Each line opens its node. */
function Problems({ nodes, onPick }: { nodes: FlowNodeType[]; onPick: (id: string) => void }) {
  const failed = nodes.filter((n) => n.data.status === 'failed')
  const skipped = nodes.filter((n) => n.data.status === 'blocked')
  if (!failed.length && !skipped.length) return null
  const line = (n: FlowNodeType) => {
    const bad = n.data.status === 'failed'
    const why = n.data.lines?.find((l) => l.tone === 'error')?.text
    return (
      <li key={n.id}>
        <button type="button" onClick={() => onPick(n.id)} className={cn('flex w-full cursor-pointer items-baseline gap-2 rounded-control border-0 px-3 py-1 text-left text-body transition-colors', bad ? 'bg-error/10 hover:bg-error/15' : 'bg-raised hover:bg-raised/60')}>
          <span className={cn('flex-none font-bold', bad ? 'text-error' : 'text-t1')}>{n.data.label}</span>
          <span className="min-w-0 truncate text-t2" title={why}>{why ?? (bad ? 'gagal' : 'dilewati')}</span>
        </button>
      </li>
    )
  }
  return <ul aria-label="Masalah pada eksekusi terakhir" className="m-0 flex list-none flex-col gap-1 p-0">{failed.map(line)}{skipped.map(line)}</ul>
}

function Overview({ summary, validation, history, jobId, report, onPick }: Props) {
  const byCat = new Map<FlowNodeCategory, number>()
  for (const n of summary.nodes) { const c = n.data.category ?? 'step'; byCat.set(c, (byCat.get(c) ?? 0) + 1) }
  const recent = history.slice(-5).reverse()
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-5 p-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        {validation && <Callout tone={validation.ok ? 'success' : 'error'} className="w-full"><pre className="m-0 font-mono text-xs whitespace-pre-wrap text-t1">{validation.text}</pre></Callout>}
        <Problems nodes={summary.nodes} onPick={onPick} />
        {report ? <RunPanel report={report} /> : <p className="m-0 text-body text-t2">Belum ada eksekusi.</p>}
      </div>
      {summary.nodes.length > 0 && (
        <div>
          <h3 className={cn(OVERLINE, 'mb-2')}>Isi pipeline</h3>
          <Facts label="Ringkasan pipeline">
            {[...byCat].map(([c, n]) => <Fact key={c} k={CATEGORY_LABEL[c]}>{n}</Fact>)}
            {summary.waiting > 0 && <Fact k="Persetujuan tertunda" tone="warn">{summary.waiting}</Fact>}
          </Facts>
        </div>
      )}
      {recent.length > 0 && (
        <div>
          <div className="mb-2 flex items-center"><h3 className={OVERLINE}>Riwayat eksekusi</h3><a href={`#/${encodeURIComponent(jobId)}/runs`} className="tap ml-auto inline-flex items-center justify-end text-caption">Semua</a></div>
          <ul className="m-0 flex list-none flex-col p-0" aria-label="Riwayat eksekusi terakhir">
            {recent.map((r, k) => (
              <li key={k} className="grid grid-cols-[auto_1fr_auto_auto] items-baseline gap-3 border-t border-border/60 py-1.5 text-body first:border-t-0 first:pt-0">
                <span className="font-medium text-t1">{r.ref ?? '-'}</span>
                <span className="min-w-0 truncate text-t3">{fmtTime(r.at)}</span>
                <span className="text-t3 tabular-nums">{fmtDur(r.seconds)}</span>
                <Status s={r.status === 'ok' ? 'ok' : r.status === 'failed' ? 'failed' : 'partial'}>{RUN_STATUS_LABEL[r.status] ?? r.status}</Status>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
