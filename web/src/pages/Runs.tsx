import { motion } from 'motion/react'
import {
  ChevronDown, ChevronRight, CircleAlert, CheckCircle2, Columns3, FileClock, FileInput, FileOutput, History, Lock, Play, RotateCw,
  ShieldCheck, TriangleAlert, Workflow,
} from 'lucide-react'
import { SideBar } from '@/components/SideBar'
import { useMemo, useState } from 'react'
import { api, type Notice, type NodeStat, type RunReport, type RunSummary } from '../api'
import { go, runBlockers, type JobCtx } from '../route'
import { Empty, ErrorBox, Kpi, KpiStrip, Loading, PageHeader } from '../ui'
import { OVERLINE } from '../uiStyle'
import { fmtDur, fmtNum, fmtTime, toastError, useAsync, useRun } from '../lib'
import { checkRule } from '../nodeSummary'
import { compareRuns, lostByNode, normalizeNotices, readCoverage, reportLevel, rowChange, summaryLevel, executionRows } from '../runModel'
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

/** History starts closed when there is little of it: a project with one or two runs has nothing to browse. */
const HISTORY_OPEN_FROM = 3
/** Runs shown in the history before asking for more; job.runs is capped server-side at this many. */
const RUNS_CAP = 50
const RUNS_PAGE_FROM = 20

export function RunsPage({ job, gates, reload }: JobCtx) {
  const last = useAsync(() => api.lastRun(job.id), [job.id, job.runs.length])
  const base = job.runs.length
  const stamp = `${job.id}|${job.runs.at(-1)?.at ?? ''}|${base}`
  const [more, setMore] = useState<{ stamp: string; older: RunSummary[]; next: number | null } | null>(null)
  const [moreBusy, setMoreBusy] = useState(false)
  const cur = more?.stamp === stamp ? more : null
  const runs = [...[...job.runs].reverse(), ...(cur?.older ?? [])]
  // job.runs holds only the newest ~20; the server pages the rest.
  const canMore = cur ? cur.next != null : base >= RUNS_PAGE_FROM
  const showMore = async () => {
    setMoreBusy(true)
    try {
      const pg = cur ? await api.runsPage(job.id, RUNS_CAP, cur.next ?? undefined) : await api.runsPage(job.id, RUNS_CAP)
      setMore({ stamp, older: [...(cur?.older ?? []), ...(cur ? pg.runs : pg.runs.slice(base))], next: pg.next_before })
    } catch (x) { toastError(x) } finally { setMoreBusy(false) }
  }
  const runIds = runs.map((s, i) => `${s.at}#${runs.slice(0, i).filter((x) => x.at === s.at).length}`)
  const [selId, setSelId] = useState<string | null>(null)
  const sel = runIds.indexOf(selId ?? '')
  const selected = sel > 0 ? runs[sel] : null // index 0 = latest = full report
  const r = last.data?.report

  return (
    <>
      <SideBar id="runs" label="riwayat eksekusi" title="Riwayat eksekusi" count={runs.length} railCount={runs.length} icon={History} defaultWidth="sm" defaultOpen={runs.length >= HISTORY_OPEN_FROM}>
        {runs.length === 0 && <p className="m-0 px-4 py-3 text-xs text-t3">Belum ada run.</p>}
        {runs.length > 0 && (
        <nav aria-label="Riwayat eksekusi">
          <ul className="m-0 flex list-none flex-col gap-1 px-2 pt-2">
          {runs.map((s, i) => {
            const on = i === 0 ? sel <= 0 : sel === i
            const level = i === 0 && r ? reportLevel(r) : summaryLevel(s)
            return (
              <li key={runIds[i]}>
              <button
                type="button"
                aria-current={on ? 'true' : undefined}
                onClick={() => setSelId(i === 0 ? null : runIds[i])}
                className={cn(
                  'relative w-full cursor-pointer rounded-lg py-2 pr-2.5 pl-3 text-left transition-colors',
                  !on && 'hover:bg-raised/60',
                  i > 0 && !on && 'opacity-75 hover:opacity-100',
                )}
              >
                {on && <motion.span layoutId="run-sel" className="absolute inset-0 rounded-lg border bg-raised shadow-[var(--shadow-card)] before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-link" transition={{ type: 'spring', stiffness: 500, damping: 40 }} aria-hidden />}
                <span className="relative flex items-center gap-2">
                  <span className="truncate font-mono text-xs text-t1">{s.ref ?? ''}</span>
                  {i === 0
                    ? <Badge variant="info" className="h-[18px] px-1.5 text-micro">terakhir</Badge>
                    : <Tip content="Hanya ringkasan; detail lengkap disimpan untuk run terakhir"><FileClock className="size-3.5 text-t3" aria-label="ringkasan" /></Tip>}
                  <span className="ml-auto font-mono text-caption text-t3 tabular-nums">{fmtDur(s.seconds)}</span>
                </span>
                <RunStatusBadge view={level} className="relative mt-1 text-caption" />
                <span className="relative mt-0.5 block font-mono text-caption text-t3">
                  {fmtTime(s.at)}
                  {s.checks_failed.length > 0 && <span className="text-error"> · {s.checks_failed.length} pemeriksaan gagal</span>}
                </span>
              </button>
              </li>
            )
          })}
          </ul>
        </nav>
        )}
        {canMore && (
          <div className="px-3 pt-2"><Button variant="outline" size="md" className="w-full" disabled={moreBusy} onClick={() => void showMore()}>Tampilkan lebih banyak</Button></div>
        )}
        {runs.length > 1 && (
          <p className="m-0 flex gap-1.5 px-4 py-3 text-xs text-t3">
            <FileClock className="mt-px size-3.5 flex-none" />Detail lengkap hanya untuk run terakhir; riwayat menyimpan ringkasan 20 run.
          </p>
        )}
      </SideBar>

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
  const [busy, rerun] = useRun(job, reload)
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
        title={<span className="flex items-center gap-2.5">Eksekusi terakhir<RunStatusBadge view={level} className="text-sm" /></span>}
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

      <NoticePanel notices={notices} issues={r.issues} onFix={fix}
        failed={r.status === 'failed'}
        impact={r.status === 'failed' ? (r.outputs.length ? `${r.outputs.length} output sempat ditulis sebelum gagal.` : 'Tidak ada output yang ditulis pada eksekusi ini.') : undefined}
        onOpenNode={(nodeId) => { stageSuggestion({ job: job.id, nodeId }); go(job.id, 'flow') }}
        onLog={() => { setLogOpen(true); window.setTimeout(() => document.getElementById('run-log')?.scrollIntoView({ block: 'start' }), 0) }} />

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
        <h2 className={OVERLINE}>Eksekusi</h2>
        <ExecutionTable rows={executionRows(r)} total={r.seconds} />
      </div>

      <div className="flex flex-col gap-2.5 px-6 pt-6">
        <h2 className={OVERLINE}>Pemeriksaan</h2>
        {!!spec.error && <p className="m-0 flex items-center gap-1.5 text-xs text-warning" role="status"><TriangleAlert className="size-3.5" />Aturan pemeriksaan tidak bisa dimuat dari spec {r.ref}; kolom aturan dikosongkan.</p>}
        <ChecksTable checks={r.checks} facts={facts} />
      </div>

      <div id="run-log" className="flex flex-col gap-2.5 px-6 pt-6 pb-6">
        <button type="button" className="flex w-fit cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-t3 hover:text-t2" aria-expanded={logOpen} onClick={() => setLogOpen((v) => !v)}>
          {logOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          <h2 className={OVERLINE}>Log mentah</h2>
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
              <code className="rounded bg-raised px-1.5 py-0.5 font-mono text-caption text-t2">{g.node}</code>
              <span className="font-mono text-caption text-t3">{g.columns.length} kolom</span>
              {g.node !== '—' && <a className="ml-auto text-xs" href={`#/${encodeURIComponent(job)}/flow`}>Lihat di Alur</a>}
            </div>
            <ul className="m-0 flex list-none flex-col p-0">
              {g.columns.map((c) => (
                <li key={c.column} className="flex items-baseline gap-2 border-t border-border/60 py-1 text-body first:border-t-0">
                  <span className="min-w-0 flex-1 break-words text-t1">{c.column}</span>
                  {c.nonZero != null && <span className="flex-none font-mono text-caption text-t3">{fmtNum(c.nonZero)} nilai</span>}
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
  const latest = job.runs.at(-1)
  const outRows = Object.values(s.rows).reduce((a, n) => a + n, 0)
  const level = summaryLevel(s)
  return (
    <>
      <PageHeader
        kicker="ringkasan eksekusi lama"
        title={<span className="flex items-center gap-2.5">Eksekusi {s.ref ?? ''}<RunStatusBadge view={level} className="text-sm" /></span>}
        actions={<>
          <Button variant="ghost" size="md" className="text-t2" onClick={onBack}>Ke eksekusi terakhir</Button>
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

      <div className="mx-6 mt-5 flex items-start gap-2.5 rounded-lg border border-link/25 bg-link/[0.05] px-3 py-2.5 text-body text-t2">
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

      {latest && latest !== s && <Compare a={s} b={latest} />}

      <div className="grid grid-cols-1 items-start gap-6 px-6 py-6 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2.5">
          <h2 className={OVERLINE}>Baris per node</h2>
          {s.nodes?.length ? (
            <div className="overflow-hidden rounded-panel border bg-surface">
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
          <h2 className={OVERLINE}>Output</h2>
          <div className="overflow-hidden rounded-panel border bg-surface">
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
              <h2 className={cn(OVERLINE, 'mt-3')}>File input</h2>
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

/** Older run vs the latest, from history lines only. Values the history did not record say so. */
function Compare({ a, b }: { a: RunSummary; b: RunSummary }) {
  const d = compareRuns(a, b)
  const delta = (x: number | null, y: number | null) => {
    if (x == null || y == null) return <span className="text-t3">tidak tercatat</span>
    const n = y - x
    return <span className={n === 0 ? 'text-t3' : 'text-t1'}>{n > 0 ? '+' : ''}{fmtNum(n)}</span>
  }
  const dur = d.seconds[1] - d.seconds[0]
  return (
    <section className="mx-6 mt-6 flex flex-col gap-2.5" aria-label="Perbandingan dengan eksekusi terakhir">
      <h2 className={OVERLINE}>Dibandingkan dengan eksekusi terakhir</h2>
      <div className="overflow-x-auto rounded-panel border bg-surface">
        <Table>
          <TableHeader><TableRow>
            <TableHead>ASPEK</TableHead>
            <TableHead className="text-right">{a.ref ?? 'lama'} · {fmtTime(a.at)}</TableHead>
            <TableHead className="text-right">{b.ref ?? 'terakhir'} · {fmtTime(b.at)}</TableHead>
            <TableHead className="text-right">SELISIH</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            <TableRow>
              <TableCell className="text-t2">Spesifikasi</TableCell>
              <TableCell className={NUM}>{a.ref ?? '-'}</TableCell>
              <TableCell className={NUM}>{b.ref ?? '-'}</TableCell>
              <TableCell className="text-right text-caption text-t2">{d.sameSpec == null ? 'sha tidak tercatat' : d.sameSpec ? 'isi sama' : 'isi berbeda'}</TableCell>
            </TableRow>
            <TableRow>
              <TableCell className="text-t2">Status</TableCell>
              <TableCell className="text-right"><RunStatusBadge view={summaryLevel(a)} className="justify-end text-caption" /></TableCell>
              <TableCell className="text-right"><RunStatusBadge view={summaryLevel(b)} className="justify-end text-caption" /></TableCell>
              <TableCell />
            </TableRow>
            <TableRow>
              <TableCell className="text-t2">Durasi</TableCell>
              <TableCell className={NUM}>{fmtDur(d.seconds[0])}</TableCell>
              <TableCell className={NUM}>{fmtDur(d.seconds[1])}</TableCell>
              <TableCell className={NUM}>{dur === 0 ? <span className="text-t3">0</span> : `${dur > 0 ? '+' : '−'}${fmtDur(Math.abs(dur))}`}</TableCell>
            </TableRow>
            {d.outputs.map((o) => (
              <TableRow key={o.name}>
                <TableCell className="font-mono text-xs text-t1">{o.name} <span className="font-sans text-t3">baris</span></TableCell>
                <TableCell className={NUM}>{o.a == null ? <span className="text-t3">-</span> : fmtNum(o.a)}</TableCell>
                <TableCell className={NUM}>{o.b == null ? <span className="text-t3">-</span> : fmtNum(o.b)}</TableCell>
                <TableCell className={NUM}>{delta(o.a, o.b)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-caption">
        <span className={d.newlyFailed.length ? 'text-error' : 'text-t3'}>Baru gagal: {d.newlyFailed.length ? d.newlyFailed.join(', ') : 'tidak ada'}</span>
        <span className={d.resolved.length ? 'text-success' : 'text-t3'}>Sudah lolos: {d.resolved.length ? d.resolved.join(', ') : 'tidak ada'}</span>
        {(d.blockedA.length > 0 || d.blockedB.length > 0) && <span className="text-t2">Output dilewati: {d.blockedA.length} → {d.blockedB.length}</span>}
      </div>
    </section>
  )
}
