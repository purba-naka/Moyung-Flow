import {
  ChevronDown, ChevronRight, CircleAlert, CheckCircle2, Columns3, FileClock, FileInput, FileOutput, History, Lock, PanelLeftClose, Play, RotateCw,
  ShieldCheck, TriangleAlert, Workflow,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { api, type Notice, type NodeStat, type RunReport, type RunSummary } from '../api'
import { go, runBlockers, type JobCtx } from '../route'
import { Empty, ErrorBox, Kpi, KpiStrip, Loading, PageHeader, SidePanel } from '../ui'
import { fmtDur, fmtNum, fmtTime, toast, useAction, useAsync } from '../lib'
import { checkRule } from '../nodeSummary'
import { lostByNode, normalizeNotices, readCoverage, reportLevel, rowChange, summaryLevel, executionRows } from '../runModel'
import { stageSuggestion } from '../suggest'
import { ChecksTable } from '@/components/runs/ChecksTable'
import { ExecutionTable } from '@/components/runs/ExecutionTable'
import { NoticePanel } from '@/components/runs/NoticePanel'
import { RunLog } from '@/components/runs/RunLog'
import { RunStatusBadge } from '@/components/runs/RunStatus'
import { Tip } from '@/components/tip'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/utils'

const NUM = 'text-right font-mono tabular-nums'
const OVER = 'm-0 text-[11px] font-semibold tracking-wider text-t3 uppercase'

/** History starts closed when there is little of it: a project with one or two runs has nothing to browse. */
const HISTORY_OPEN_FROM = 3

export function RunsPage({ job, gates, reload }: JobCtx) {
  const last = useAsync(() => api.lastRun(job.id), [job.id, job.runs.length])
  const runs = [...job.runs].reverse()
  const runIds = runs.map((s, i) => `${s.at}#${runs.slice(0, i).filter((x) => x.at === s.at).length}`)
  const [selId, setSelId] = useState<string | null>(null)
  const [historyOpen, setHistoryOpen] = useState<boolean | null>(null)
  const open = historyOpen ?? runs.length >= HISTORY_OPEN_FROM
  const sel = runIds.indexOf(selId ?? '')
  const selected = sel > 0 ? runs[sel] : null // index 0 = latest = full report
  const r = last.data?.report

  return (
    <>
      {open ? (
        <SidePanel width="sm">
          <div className="flex items-center gap-2 px-4 pt-4 pb-2">
            <h2 className="m-0 text-[15px] font-semibold text-t1">Riwayat run</h2>
            <span className="font-mono text-xs text-t3">{runs.length}</span>
            <Button variant="ghost" size="icon-sm" className="ml-auto text-t3" aria-label="Tutup riwayat run" onClick={() => setHistoryOpen(false)}><PanelLeftClose /></Button>
          </div>
        {runs.length === 0 && <p className="m-0 px-4 py-3 text-xs text-t3">Belum ada run.</p>}
        <div className="flex flex-col gap-1 px-2 pt-2" role="listbox" aria-label="Riwayat run">
          {runs.map((s, i) => {
            const on = i === 0 ? sel <= 0 : sel === i
            const level = i === 0 && r ? reportLevel(r) : summaryLevel(s)
            return (
              <button
                key={runIds[i]}
                role="option"
                aria-selected={on}
                aria-current={i === 0 ? 'true' : undefined}
                onClick={() => setSelId(i === 0 ? null : runIds[i])}
                className={cn(
                  'relative w-full cursor-pointer rounded-md border border-transparent py-2 pr-2.5 pl-3 text-left transition-colors',
                  on ? 'border-border bg-raised before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-link' : 'hover:bg-raised/60',
                  i > 0 && !on && 'opacity-75 hover:opacity-100',
                )}
              >
                <span className="flex items-center gap-2">
                  <span className="truncate font-mono text-xs text-t1">{s.ref ?? ''}</span>
                  {i === 0
                    ? <Badge variant="info" className="h-[18px] px-1.5 text-[10.5px]">terakhir</Badge>
                    : <Tip content="Hanya ringkasan; detail lengkap disimpan untuk run terakhir"><FileClock className="size-3.5 text-t3" aria-label="ringkasan" /></Tip>}
                  <span className="ml-auto font-mono text-[11px] text-t3 tabular-nums">{fmtDur(s.seconds)}</span>
                </span>
                <RunStatusBadge view={level} className="mt-1 text-[11.5px]" />
                <span className="mt-0.5 block font-mono text-[11px] text-t3">
                  {fmtTime(s.at)}
                  {s.checks_failed.length > 0 && <span className="text-error"> · {s.checks_failed.length} pemeriksaan gagal</span>}
                </span>
              </button>
            )
          })}
        </div>
        {runs.length > 1 && (
          <p className="m-0 flex gap-1.5 px-4 py-3 text-xs text-t3">
            <FileClock className="mt-px size-3.5 flex-none" />Detail lengkap hanya untuk run terakhir; riwayat menyimpan ringkasan 20 run.
          </p>
        )}
        </SidePanel>
      ) : (
        <aside className="flex w-11 flex-none flex-col items-center gap-2 border-r bg-surface py-3" aria-label="Riwayat run (tertutup)">
          <Tip content={`Buka riwayat run (${runs.length})`} side="right">
            <Button variant="ghost" size="icon-sm" className="text-t2" aria-label="Buka riwayat run" onClick={() => setHistoryOpen(true)}><History /></Button>
          </Tip>
          <span className="font-mono text-[11px] text-t3" aria-hidden>{runs.length}</span>
        </aside>
      )}

      <section className="min-w-0 flex-1 overflow-auto">
        {/* Block flow (not flex) so overflow-hidden children never shrink below their content. */}
        {selected ? <SummaryView s={selected} job={job} onBack={() => setSelId(null)} />
          : last.loading && !last.data ? <Loading />
          : last.error ? <ErrorBox error={last.error} onRetry={last.reload} />
          : !r ? <Empty center icon={History} title="Belum ada run">Simpan spec lalu tekan Jalankan di Alur. Run selalu menunggu konfirmasi Anda.</Empty>
          : <FullReport r={r} text={last.data?.text ?? ''} ctx={{ job, gates, reload }} />}
      </section>
    </>
  )
}

/* ---------------- latest run: full report ---------------- */

function QuickActions({ ctx }: { ctx: JobCtx }) {
  const { job, gates, reload } = ctx
  const blockers = runBlockers(gates).map((g) => g.checkpoint)
  const [busy, act] = useAction()
  const rerun = () => act(async () => { await api.run(job.id); toast(`run v${job.spec_version} dimulai`); reload() })
  return (
    <>
      <Button variant="outline" size="md" asChild>
        <a href={`#/${encodeURIComponent(job.id)}/flow`}><Workflow />Lihat di Alur</a>
      </Button>
      {blockers.length > 0 ? (
        <Tip content={<>Setujui dulu: <span className="font-mono">{blockers.join(', ')}</span></>}>
          <Button variant="blocked" size="md" onClick={() => go(job.id, 'approvals')}><Lock />Jalankan ulang · perlu persetujuan</Button>
        </Tip>
      ) : (
        <Button variant="secondary" size="md" onClick={rerun} disabled={busy || job.running || !job.spec_version}>
          {job.running ? <Play /> : <RotateCw />}{job.running ? 'Berjalan...' : busy ? 'Memulai...' : `Jalankan ulang v${job.spec_version}`}
        </Button>
      )}
    </>
  )
}

/** When the run began: the history line holds the end time, and the report knows how long it took. */
function startedAt(endIso: string | undefined, seconds: number): string {
  if (!endIso) return ''
  const end = new Date(endIso).getTime()
  return Number.isNaN(end) ? '' : fmtTime(new Date(end - seconds * 1000).toISOString())
}

function FullReport({ r, text, ctx }: { r: RunReport; text: string; ctx: JobCtx }) {
  const { job } = ctx
  const notices = useMemo(() => normalizeNotices(r), [r])
  const level = reportLevel(r)
  const cov = readCoverage(r, notices)
  const blocked = Object.keys(r.blocked ?? {})
  const written = r.outputs.reduce((a, o) => a + o.rows, 0)
  const passed = r.checks.filter((c) => c.passed).length
  const failedErr = r.checks.some((c) => !c.passed && c.severity !== 'warn')
  const lost = (r.verify?.lost ?? []).map(String)
  const [lostOpen, setLostOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const started = startedAt(job.runs.at(-1)?.at, r.seconds)

  const ver = /^v(\d+)$/.exec(r.ref ?? '')?.[1]
  const spec = useAsync(async () => (ver ? api.spec(job.id, Number(ver)) : null), [job.id, ver])
  const checkSpecs = useMemo(() => {
    try { return (JSON.parse(spec.data?.text || '{}') as { checks?: Record<string, Record<string, unknown>> }).checks ?? {} } catch { return {} }
  }, [spec.data])
  const facts = (name: string) => {
    const d = checkSpecs[name]
    if (!d) return {}
    return { rule: checkRule(d), actual: d.kind === 'row_count' ? r.nodes.find((n) => n.id === d.table)?.rows_out : undefined }
  }

  const fix = (n: Notice) => {
    const nodeId = n.node ? (n.suggestion?.action === 'set_region_end' ? `src:${n.node}` : `out:${n.node}`) : ''
    if (!nodeId) return
    stageSuggestion({ job: job.id, nodeId, notice: n })
    go(job.id, 'flow')
  }

  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-2.5">Run terakhir<RunStatusBadge view={level} className="text-sm" /></span>}
        actions={<QuickActions ctx={ctx} />}
      >
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="neutral" className="font-mono">spec {r.ref}</Badge>
          <Badge variant="neutral" className="font-mono">sha {r.spec_sha256.slice(0, 8)}</Badge>
          <Badge variant="neutral" className="font-mono">moyung {r.engine_version}</Badge>
          <Badge variant="neutral" className="font-mono">{fmtDur(r.seconds)}</Badge>
          {started && <Badge variant="neutral" className="font-mono">mulai {started}</Badge>}
          <Tip content="Di Moyung Flow sebuah run hanya dimulai dari klik pengguna; agent dan folder pantauan hanya bisa meminta."><Badge variant="neutral">pemicu: manual</Badge></Tip>
        </div>
      </PageHeader>

      <NoticePanel notices={notices} issues={r.issues} onFix={fix} />

      <KpiStrip>
        <Kpi
          icon={cov.partial ? TriangleAlert : FileInput}
          value={cov.partial ? `${fmtNum(cov.read)} dari ${fmtNum(cov.detected)}` : fmtNum(cov.read)}
          label="baris dibaca"
          tone={cov.partial ? 'warning' : 'neutral'}
          hint={cov.partial ? `${fmtNum(cov.detected - cov.read)} baris terisi terdeteksi di bawah tabel tetapi tidak dibaca.` : undefined}
        />
        <Kpi icon={FileOutput} value={fmtNum(written)} label="baris ditulis" />
        <Kpi icon={Columns3} value={`${r.outputs.length} / ${r.outputs.length + blocked.length}`} label="output ditulis"
          tone={blocked.length ? 'warning' : 'success'} hint={blocked.length ? `Dilewati: ${blocked.join(', ')}` : undefined} />
        <Kpi icon={ShieldCheck} value={`${passed} / ${r.checks.length}`} label="pemeriksaan lolos"
          tone={!r.checks.length ? 'neutral' : passed === r.checks.length ? 'success' : failedErr ? 'error' : 'warning'} />
        <Kpi
          icon={lost.length ? CircleAlert : CheckCircle2}
          value={fmtNum(lost.length)}
          label="kolom hilang"
          tone={lost.length ? 'warning' : 'success'}
          hint={lost.length ? undefined : 'Semua kolom angka sumber terlacak.'}
          onClick={lost.length ? () => setLostOpen((v) => !v) : undefined}
          expanded={lost.length ? lostOpen : undefined}
        />
      </KpiStrip>

      {lostOpen && lost.length > 0 && <LostPanel lost={lost} job={job.id} />}

      <div className="flex flex-col gap-2.5 px-6 pt-6">
        <h2 className={OVER}>Eksekusi</h2>
        <ExecutionTable rows={executionRows(r)} total={r.seconds} />
      </div>

      <div className="flex flex-col gap-2.5 px-6 pt-6">
        <h2 className={OVER}>Pemeriksaan</h2>
        <ChecksTable checks={r.checks} facts={facts} />
      </div>

      <div className="flex flex-col gap-2.5 px-6 pt-6 pb-6">
        <button type="button" className="flex w-fit cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-t3 hover:text-t2" aria-expanded={logOpen} onClick={() => setLogOpen((v) => !v)}>
          {logOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          <h2 className={OVER}>Log mentah</h2>
        </button>
        {logOpen && <RunLog text={text} filename={`run-${job.id}-${r.ref ?? 'latest'}.txt`} />}
      </div>
    </>
  )
}

function LostPanel({ lost, job }: { lost: string[]; job: string }) {
  const groups = lostByNode(lost)
  return (
    <section className="mx-6 mt-3 rounded-lg border border-warning/30 bg-warning/5 px-4 py-3" aria-label="Kolom hilang">
      <p className="m-0 mb-2.5 text-xs text-t2">Kolom angka sumber yang tidak muncul di output mana pun dan belum dikecualikan. Load ke database ditolak sampai kolom ini masuk ke output atau dikecualikan dengan alasan.</p>
      <div className="flex flex-col gap-3">
        {groups.map((g) => (
          <div key={g.node}>
            <div className="mb-1 flex items-center gap-2">
              <code className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-t2">{g.node}</code>
              <span className="font-mono text-[11px] text-t3">{g.columns.length} kolom</span>
              {g.node !== '—' && <a className="ml-auto text-xs" href={`#/${encodeURIComponent(job)}/flow`}>Lihat di Alur</a>}
            </div>
            <ul className="m-0 flex list-none flex-col p-0">
              {g.columns.map((c) => (
                <li key={c.column} className="flex items-baseline gap-2 border-t border-border/60 py-1 text-[12.5px] first:border-t-0">
                  <span className="min-w-0 flex-1 break-words text-t1">{c.column}</span>
                  {c.nonZero != null && <span className="flex-none font-mono text-[11px] text-t3">{fmtNum(c.nonZero)} nilai</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}

/* ---------------- older run: summary only ---------------- */

function SummaryView({ s, job, onBack }: { s: RunSummary; job: JobCtx['job']; onBack: () => void }) {
  const outRows = Object.values(s.rows).reduce((a, n) => a + n, 0)
  const level = summaryLevel(s)
  return (
    <>
      <PageHeader
        kicker="ringkasan run lama"
        title={<span className="flex items-center gap-2.5">Run {s.ref ?? ''}<RunStatusBadge view={level} className="text-sm" /></span>}
        actions={<>
          <Button variant="ghost" size="md" className="text-t2" onClick={onBack}>Ke run terakhir</Button>
          <Button variant="outline" size="md" asChild><a href={`#/${encodeURIComponent(job.id)}/flow`}><Workflow />Lihat di Alur</a></Button>
        </>}
      >
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="neutral" className="font-mono">{fmtTime(s.at)}</Badge>
          {s.spec_sha256 && <Badge variant="neutral" className="font-mono">sha {s.spec_sha256.slice(0, 8)}</Badge>}
          {s.engine_version && <Badge variant="neutral" className="font-mono">moyung {s.engine_version}</Badge>}
          <Badge variant="neutral" className="font-mono">{fmtDur(s.seconds)}</Badge>
        </div>
      </PageHeader>

      <div className="mx-6 mt-5 flex items-start gap-2.5 rounded-lg border border-link/25 bg-link/[0.05] px-3 py-2.5 text-[13px] text-t2">
        <FileClock className="mt-0.5 size-4 flex-none text-link" />
        Riwayat hanya menyimpan ringkasan: jumlah baris per node dan output, pemeriksaan yang gagal, dan file input. Waktu per node dan laporan lengkap tersedia untuk run terakhir.
      </div>

      <KpiStrip>
        <Kpi icon={FileOutput} value={fmtNum(outRows)} label="baris ditulis" />
        <Kpi icon={Columns3} value={String(Object.keys(s.rows).length)} label="output ditulis" tone={s.blocked.length ? 'warning' : 'success'}
          hint={s.blocked.length ? `Dilewati: ${s.blocked.join(', ')}` : undefined} />
        <Kpi icon={ShieldCheck} value={String(s.checks_failed.length)} label="pemeriksaan gagal" tone={s.checks_failed.length ? 'error' : 'success'}
          hint={s.checks_failed.length ? s.checks_failed.join(', ') : undefined} />
        <Kpi icon={TriangleAlert} value={String(s.blocked.length)} label="output dilewati" tone={s.blocked.length ? 'warning' : 'success'} />
        <Kpi icon={FileInput} value={String(Object.keys(s.files ?? {}).length || '-')} label="file input" />
      </KpiStrip>

      <div className="grid grid-cols-2 items-start gap-6 px-6 py-6">
        <div className="flex min-w-0 flex-col gap-2.5">
          <h2 className={OVER}>Baris per node</h2>
          {s.nodes?.length ? (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader><TableRow><TableHead>NODE</TableHead><TableHead className="text-right">BARIS MASUK</TableHead><TableHead className="text-right">BARIS KELUAR</TableHead><TableHead>PERUBAHAN</TableHead></TableRow></TableHeader>
                <TableBody>{s.nodes.map((n) => (
                  <TableRow key={n.id}>
                    <TableCell className={cn('font-mono text-xs', s.blocked.includes(n.id) ? 'text-error' : 'text-t1')}>{n.id}</TableCell>
                    <TableCell className={NUM}>{fmtNum(n.rows_in)}</TableCell>
                    <TableCell className={NUM}>{fmtNum(n.rows_out)}</TableCell>
                    <TableCell className="font-mono text-xs text-t2">{rowChange({ ...n, kind: 'step', node: '', columns: 0, seconds: 0, note: '', schema_out: [] } as NodeStat)}</TableCell>
                  </TableRow>))}
                </TableBody>
              </Table>
            </div>
          ) : <p className="m-0 text-xs text-t3">Ringkasan run ini tidak menyimpan baris per node.</p>}
        </div>
        <div className="flex min-w-0 flex-col gap-2.5">
          <h2 className={OVER}>Output</h2>
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader><TableRow><TableHead>OUTPUT</TableHead><TableHead className="text-right">BARIS</TableHead></TableRow></TableHeader>
              <TableBody>
                {Object.entries(s.rows).map(([o, n]) => <TableRow key={o}><TableCell className="font-mono text-xs text-t1">{o}</TableCell><TableCell className={NUM}>{fmtNum(n)}</TableCell></TableRow>)}
                {s.blocked.map((b) => <TableRow key={b}><TableCell className="font-mono text-xs text-error">{b}</TableCell><TableCell className="text-right"><Badge variant="error">dilewati</Badge></TableCell></TableRow>)}
              </TableBody>
            </Table>
          </div>
          {s.files && Object.keys(s.files).length > 0 && (
            <>
              <h2 className={cn(OVER, 'mt-3')}>File input</h2>
              <div className="flex flex-col gap-1">
                {Object.entries(s.files).map(([role, sha]) => (
                  <div key={role} className="flex items-center gap-2 rounded-md border bg-surface px-3 py-1.5 text-xs">
                    <span className="font-mono text-t1">{role}</span>
                    <span className="text-t2">{s.names?.[role] ?? ''}</span>
                    <span className="ml-auto font-mono text-t3">{sha.slice(0, 8)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          {s.drift && <p className="m-0 flex items-center gap-1.5 text-xs text-warning"><TriangleAlert className="size-3.5" />{s.drift}</p>}
        </div>
      </div>
    </>
  )
}
