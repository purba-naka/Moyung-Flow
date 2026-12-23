import { ChevronDown, ChevronRight, History, ListPlus, Lock, Play, RotateCw, TriangleAlert } from 'lucide-react'
import { SideBar } from '@/components/SideBar'
import { useMemo, useState, type ReactNode } from 'react'
import { api, type Notice, type RunReport, type RunSummary } from '../api'
import { go, runBlockers, type JobCtx } from '../route'
import { Empty, ErrorBox, Loading, MetaLine } from '../ui'
import { PageHeader } from '@/components/PageHeader'
import { OVERLINE } from '../uiStyle'
import { fmtDur, fmtNum, fmtTime, toastError, useAsync, useRun, useStoredFlag } from '../lib'
import { buildLedger, reportOfSummary, type LedgerSpec } from '../runLedger'
import { compareRuns, lostByNode, normalizeNotices, readCoverage, reportLevel, summaryLevel } from '../runModel'
import { stageSuggestion } from '../suggest'
import { NoticePanel } from '@/components/runs/NoticePanel'
import { RunLedger } from '@/components/runs/RunLedger'
import { RunLog } from '@/components/runs/RunLog'
import { RunStatusBadge } from '@/components/runs/RunStatus'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/utils'

const NUM = 'text-right tabular-nums'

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
      <SideBar id="runs" label="riwayat eksekusi" title="Riwayat eksekusi" railCount={runs.length} icon={History} defaultWidth="sm" defaultOpen={runs.length >= HISTORY_OPEN_FROM}>
        {runs.length === 0 && <p className="m-0 px-4 py-3 text-xs text-t3">Belum ada eksekusi.</p>}
        {runs.length > 0 && (
        <nav aria-label="Riwayat eksekusi">
          <ul className="m-0 flex list-none flex-col gap-0.5 px-2 py-0">
          {runs.map((s, i) => {
            const on = i === 0 ? sel <= 0 : sel === i
            const level = i === 0 && r ? reportLevel(r) : summaryLevel(s)
            return (
              <li key={runIds[i]}>
              <button
                type="button"
                aria-current={on ? 'true' : undefined}
                onClick={() => setSelId(i === 0 ? null : runIds[i])}
                className={cn('w-full cursor-pointer rounded-control border-0 bg-transparent px-2.5 py-2 text-left transition-colors hover:bg-raised', on && 'bg-raised')}
              >
                <span className="flex items-center gap-2 text-body">
                  <RunStatusBadge view={level} iconOnly />
                  <span className={cn('text-t1', on && 'font-bold')}>{s.ref ?? '-'}</span>
                  <span className="ml-auto text-caption text-t3 tabular-nums">{fmtTime(s.at)}</span>
                </span>
                <span className={level.level === 'ok' ? 'sr-only' : 'mt-0.5 block pl-5.5 text-caption text-t2'}>{level.label}</span>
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
      </SideBar>

      <section className="min-w-0 flex-1 overflow-auto">
        {/* Block flow (not flex) so overflow-hidden children never shrink below their content. */}
        {selected ? <SummaryView s={selected} job={job} onBack={() => setSelId(null)} />
          : last.loading && !last.data ? <Loading />
          : last.error ? <ErrorBox error={last.error} onRetry={last.reload} />
          : !r ? <Empty center icon={History} title="Belum ada eksekusi">Simpan spec lalu tekan Jalankan di Alur. Eksekusi selalu menunggu konfirmasi Anda.</Empty>
          : <FullReport r={r} text={last.data?.text ?? ''} ctx={{ job, gates, reload }} />}
      </section>
    </>
  )
}

/* ---------------- latest run: full report ---------------- */

function RunAgain({ ctx, ran }: { ctx: JobCtx; ran: string | null }) {
  const { job, gates, reload } = ctx
  const blockers = runBlockers(gates).map((g) => g.checkpoint)
  const [busy, rerun] = useRun(job, reload)
  const label = ran === `v${job.spec_version}` ? 'Jalankan ulang' : `Jalankan v${job.spec_version}`
  if (blockers.length > 0) {
    return (
      <Tip content={<>Setujui dulu: <span className="tabular-nums">{blockers.join(', ')}</span></>}>
        <Button variant="blocked" size="md" onClick={() => go(job.id, 'approvals')}><Lock />{label}</Button>
      </Tip>
    )
  }
  return (
    <Button variant="outline" size="md" onClick={rerun} disabled={busy || job.running || !job.spec_version}>
      {job.running ? <Play /> : <RotateCw />}{job.running ? 'Berjalan...' : busy ? 'Memulai...' : label}
    </Button>
  )
}

/** When the run began: the history line holds the end time, and the report knows how long it took. */
function startedAt(endIso: string | undefined, seconds: number): string {
  if (!endIso) return ''
  const end = new Date(endIso).getTime()
  return Number.isNaN(end) ? '' : fmtTime(new Date(end - seconds * 1000).toISOString())
}

type FactProps = { value?: string; label: string; tone?: 'warning' | 'error'; hint?: string; onClick?: () => void; expanded?: boolean }

/** One fact of a run, number and word together. It only takes colour when something is wrong. */
function Fact({ value, label, tone, hint, onClick, expanded }: FactProps) {
  const color = tone === 'error' ? 'text-error' : tone === 'warning' ? 'text-warning' : ''
  const inner = <>{value && <span className={cn('font-semibold tabular-nums', color || 'text-t1')}>{value}</span>}<span className={color || 'text-t2'}>{label}</span></>
  const cls = 'inline-flex items-baseline gap-1.5'
  const body = onClick
    ? <button type="button" onClick={onClick} aria-expanded={expanded} className={cn(cls, 'cursor-pointer border-0 bg-transparent p-0 underline decoration-border-strong underline-offset-4 hover:decoration-current')}>{inner}</button>
    : <span className={cls} tabIndex={hint ? 0 : undefined}>{inner}</span>
  return hint ? <Tip content={hint}>{body}</Tip> : body
}

/** What came of the run, in one line. */
const Facts = ({ children }: { children: ReactNode }) =>
  <div role="group" aria-label="Ringkasan eksekusi" className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-4 pt-4 pb-3 text-body sm:px-8">{children}</div>

/** Everything else there is to know about a run: rows in, times, passed checks, totals, the log. Remembered. */
const DetailToggle = ({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) =>
  <Button variant="ghost" size="md" className="text-t2 aria-pressed:bg-accent aria-pressed:text-t1" aria-pressed={on} onClick={() => onChange(!on)}><ListPlus />Rincian</Button>

/** "2" when all of them, "1 dari 2" when not. */
const outOf = (n: number, all: number) => (n === all ? fmtNum(n) : `${fmtNum(n)} dari ${fmtNum(all)}`)

/** The spec version a run used, for its rules. A version that is gone or unreadable leaves the ledger without them. */
function useSpecOf(jobId: string, ref: string | null) {
  const ver = /^v(\d+)$/.exec(ref ?? '')?.[1]
  return useAsync<LedgerSpec | undefined>(async () => {
    if (!ver) return undefined
    const { text } = await api.spec(jobId, Number(ver))
    try { return JSON.parse(text || '{}') as LedgerSpec } catch { return undefined }
  }, [jobId, ver])
}

function FullReport({ r, text, ctx }: { r: RunReport; text: string; ctx: JobCtx }) {
  const { job } = ctx
  const notices = useMemo(() => normalizeNotices(r), [r])
  const level = reportLevel(r)
  const cov = readCoverage(r, notices)
  const blocked = Object.keys(r.blocked ?? {})
  const passed = r.checks.filter((c) => c.passed).length
  const failedErr = r.checks.some((c) => !c.passed && c.severity !== 'warn')
  const lost = (r.verify?.lost ?? []).map(String)
  const [lostOpen, setLostOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [detail = false, setDetail] = useStoredFlag('run-detail')
  const started = startedAt(job.runs.at(-1)?.at, r.seconds)

  const spec = useSpecOf(job.id, r.ref)
  const ledger = useMemo(() => buildLedger(r, spec.data), [r, spec.data])
  const openNode = (nodeId: string) => { stageSuggestion({ job: job.id, nodeId }); go(job.id, 'flow') }

  const fix = (n: Notice) => {
    const nodeId = n.node ? (n.suggestion?.action === 'set_region_end' ? `src:${n.node}` : `out:${n.node}`) : ''
    if (!nodeId) return
    stageSuggestion({ job: job.id, nodeId, notice: n })
    go(job.id, 'flow')
  }

  return (
    <>
      <PageHeader title={<>Eksekusi terakhir<RunStatusBadge view={level} className="text-body" /></>} actions={<><DetailToggle on={detail} onChange={setDetail} /><RunAgain ctx={ctx} ran={r.ref} /></>}>
        <MetaLine className="text-t3" items={[
          r.ref, started, fmtDur(r.seconds),
          ...(detail ? ['dimulai manual', `sha ${r.spec_sha256.slice(0, 8)}`, `moyung ${r.engine_version}`] : []),
        ]} />
      </PageHeader>

      <NoticePanel notices={notices} issues={r.issues} onFix={fix}
        failed={r.status === 'failed'}
        impact={r.status === 'failed' ? (r.outputs.length ? `${r.outputs.length} output sempat ditulis sebelum gagal.` : 'Tidak ada output yang ditulis pada eksekusi ini.') : undefined}
        onOpenNode={openNode}
        onLog={() => { setDetail(true); setLogOpen(true); window.setTimeout(() => document.getElementById('run-log')?.scrollIntoView({ block: 'start' }), 0) }} />

      <Facts>
        <Fact value={cov.partial ? outOf(cov.read, cov.detected) : fmtNum(cov.read)} label="baris dibaca" tone={cov.partial ? 'warning' : undefined}
          hint={cov.partial ? `${fmtNum(cov.detected - cov.read)} baris terisi terdeteksi di bawah tabel tetapi tidak dibaca.` : undefined} />
        <Fact value={outOf(r.outputs.length, Math.max(r.outputs.length + blocked.length, ledger.written.length))} label="output ditulis"
          tone={blocked.length ? 'warning' : undefined} hint={blocked.length ? `Dilewati: ${blocked.join(', ')}` : undefined} />
        {r.checks.length > 0
          ? <Fact value={outOf(passed, r.checks.length)} label="pemeriksaan lolos" tone={passed === r.checks.length ? undefined : failedErr ? 'error' : 'warning'} />
          : <Fact label="tanpa pemeriksaan" />}
        {lost.length > 0 && <Fact value={fmtNum(lost.length)} label="kolom hilang" tone="warning" onClick={() => setLostOpen((v) => !v)} expanded={lostOpen} />}
      </Facts>

      {lostOpen && lost.length > 0 && <LostPanel lost={lost} job={job.id} />}

      <div className="flex flex-col gap-2 px-4 pb-8 sm:px-8">
        {!!spec.error && <p className="m-0 flex items-center gap-1.5 text-caption text-warning" role="status"><TriangleAlert className="size-3.5" />Aturan pemeriksaan tidak bisa dimuat dari spec {r.ref}; pemeriksaan ditulis terpisah tanpa aturan.</p>}
        <RunLedger ledger={ledger} detail={detail} onOpen={openNode} />
        {detail && (
          <div id="run-log" className="flex flex-col gap-2.5 pt-4">
            <button type="button" className="flex w-fit cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-t3 hover:text-t2" aria-expanded={logOpen} onClick={() => setLogOpen((v) => !v)}>
              {logOpen ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              <h2 className={OVERLINE}>Log mentah</h2>
            </button>
            {logOpen && <RunLog text={text} filename={`run-${job.id}-${r.ref ?? 'latest'}.txt`} />}
          </div>
        )}
      </div>
    </>
  )
}

function LostPanel({ lost, job }: { lost: string[]; job: string }) {
  const groups = lostByNode(lost)
  return (
    <section className="mx-4 mb-3 paper note-warning sm:mx-8 py-3 pr-4 pl-4" aria-label="Kolom hilang">
      <p className="m-0 mb-2.5 text-xs text-t2">Kolom angka sumber yang tidak muncul di output mana pun dan belum dikecualikan. Load ke database ditolak sampai kolom ini masuk ke output atau dikecualikan dengan alasan.</p>
      <div className="flex flex-col gap-3">
        {groups.map((g) => (
          <div key={g.node}>
            <div className="mb-1 flex items-center gap-2">
              <code className="rounded bg-raised px-1.5 py-0.5 font-mono text-caption text-t2">{g.node}</code>
              <span className="tabular-nums text-caption text-t3">{g.columns.length} kolom</span>
              {g.node !== '—' && <a className="tap ml-auto inline-flex items-center text-xs" href={`#/${encodeURIComponent(job)}/flow`}>Lihat di Alur</a>}
            </div>
            <ul className="m-0 flex list-none flex-col p-0">
              {g.columns.map((c) => (
                <li key={c.column} className="flex items-baseline gap-2 border-t border-border/60 py-1 text-body first:border-t-0">
                  <span className="min-w-0 flex-1 break-words text-t1">{c.column}</span>
                  {c.nonZero != null && <span className="flex-none tabular-nums text-caption text-t3">{fmtNum(c.nonZero)} nilai</span>}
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
  const level = summaryLevel(s)
  const spec = useSpecOf(job.id, s.ref)
  const ledger = useMemo(() => buildLedger(reportOfSummary(s, spec.data), spec.data), [s, spec.data])
  const [detail = false, setDetail] = useStoredFlag('run-detail')
  const written = Object.keys(s.rows).length
  const files = Object.entries(s.files ?? {})
  return (
    <>
      <PageHeader title={<>Eksekusi {s.ref ?? ''}<RunStatusBadge view={level} className="text-body" /></>}
        actions={<><DetailToggle on={detail} onChange={setDetail} /><Button variant="outline" size="md" onClick={onBack}>Ke eksekusi terakhir</Button></>}>
        <MetaLine className="text-t3" items={[
          fmtTime(s.at), fmtDur(s.seconds),
          <Tip content="Waktu per tabel, pemeriksaan yang lolos, dan log hanya ada untuk eksekusi terakhir."><span tabIndex={0}>ringkasan eksekusi lama</span></Tip>,
          ...(detail ? [s.spec_sha256 && `sha ${s.spec_sha256.slice(0, 8)}`, s.engine_version && `moyung ${s.engine_version}`] : []),
        ]} />
      </PageHeader>

      <Facts>
        <Fact value={outOf(written, written + s.blocked.length)} label="output ditulis" tone={s.blocked.length ? 'warning' : undefined}
          hint={s.blocked.length ? `Dilewati: ${s.blocked.join(', ')}` : undefined} />
        {s.checks_failed.length > 0 && <Fact value={fmtNum(s.checks_failed.length)} label="pemeriksaan gagal" tone="error" hint={s.checks_failed.join(', ')} />}
      </Facts>

      <div className="flex flex-col gap-6 px-4 pb-8 sm:px-8">
        <div className="flex flex-col gap-2">
          <RunLedger ledger={ledger} detail={detail} timed={false} />
          {!s.nodes?.length && <p className="m-0 text-caption text-t3">Ringkasan eksekusi ini tidak menyimpan baris per tabel, hanya output.</p>}
        </div>
        {s.drift && <p className="m-0 flex items-center gap-1.5 text-caption text-warning"><TriangleAlert className="size-3.5" />{s.drift}</p>}
        {latest && latest !== s && <Compare a={s} b={latest} detail={detail} />}
        {detail && files.length > 0 && (
          <section className="flex max-w-[45rem] flex-col gap-2">
            <h2 className={OVERLINE}>File input</h2>
            <ul className="m-0 flex list-none flex-col p-0">
              {files.map(([role, sha]) => (
                <li key={role} className="flex items-center gap-2 py-1 text-body">
                  <span className="font-medium text-t1">{role}</span>
                  <span className="text-t2">{s.names?.[role] ?? ''}</span>
                  <span className="ml-auto text-caption text-t3">sha {sha.slice(0, 8)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  )
}

/** Older run vs the latest, from history lines only. Values the history did not record say so. */
function Compare({ a, b, detail }: { a: RunSummary; b: RunSummary; detail: boolean }) {
  const d = compareRuns(a, b)
  if (!detail) {
    const rows = (n: number) => `${fmtNum(n)} baris`
    const changes = [
      ...d.newlyFailed.map((c) => ({ key: `c:${c}`, name: c, text: 'sekarang gagal', tone: 'text-error' })),
      ...d.resolved.map((c) => ({ key: `c:${c}`, name: c, text: 'sudah lolos', tone: 'text-success' })),
      ...d.outputs.filter((o) => o.a !== o.b).map((o) => ({
        key: `o:${o.name}`, name: o.name, tone: 'text-t2', text: o.b == null ? 'tidak ditulis' : o.a == null ? `ditulis, ${rows(o.b)}` : `dari ${fmtNum(o.a)} menjadi ${rows(o.b)}`,
      })),
    ]
    if (!changes.length) return <p className="m-0 text-body text-t2">Hasilnya sama dengan eksekusi terakhir.</p>
    return (
      <section aria-label="Perbandingan dengan eksekusi terakhir">
        <h2 className={OVERLINE}>Yang berubah di eksekusi terakhir</h2>
        <ul className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0 text-body">
          {changes.map((c) => <li key={c.key}><span className="font-medium text-t1">{c.name}</span> <span className={c.tone}>{c.text}</span></li>)}
        </ul>
      </section>
    )
  }
  const delta = (x: number | null, y: number | null) => {
    if (x == null || y == null) return <span className="text-t3">tidak tercatat</span>
    const n = y - x
    return <span className={n === 0 ? 'text-t3' : 'text-t1'}>{n > 0 ? '+' : ''}{fmtNum(n)}</span>
  }
  const dur = d.seconds[1] - d.seconds[0]
  return (
    <section className="flex flex-col gap-2.5" aria-label="Perbandingan dengan eksekusi terakhir">
      <h2 className={OVERLINE}>Dibandingkan dengan eksekusi terakhir</h2>
      <div className="overflow-x-auto paper">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Aspek</TableHead>
            <TableHead className="text-right">{a.ref ?? 'lama'} · {fmtTime(a.at)}</TableHead>
            <TableHead className="text-right">{b.ref ?? 'terakhir'} · {fmtTime(b.at)}</TableHead>
            <TableHead className="text-right">Selisih</TableHead>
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
                <TableCell className="tabular-nums text-xs text-t1">{o.name} <span className="font-sans text-t3">baris</span></TableCell>
                <TableCell className={NUM}>{o.a == null ? <span className="text-t3">-</span> : fmtNum(o.a)}</TableCell>
                <TableCell className={NUM}>{o.b == null ? <span className="text-t3">-</span> : fmtNum(o.b)}</TableCell>
                <TableCell className={NUM}>{delta(o.a, o.b)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-caption">
        {d.newlyFailed.length > 0 && <span className="text-error">Baru gagal: {d.newlyFailed.join(', ')}</span>}
        {d.resolved.length > 0 && <span className="text-success">Sudah lolos: {d.resolved.join(', ')}</span>}
        {d.blockedA.length !== d.blockedB.length && <span className="text-t2">Output dilewati: {d.blockedA.length} → {d.blockedB.length}</span>}
      </div>
    </section>
  )
}
