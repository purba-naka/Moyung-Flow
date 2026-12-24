import { useState } from 'react'
import { api, type Job, type RunReport, type RunSummary } from '@/api'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtDur, fmtNum, fmtTime, toastError, useAsync } from '@/lib'
import type { Ledger, LedgerSpec } from '@/runLedger'
import { compareRuns, lostByNode, normalizeNotices, readCoverage, summaryLevel } from '@/runModel'
import { OVERLINE } from '@/uiStyle'
import { cn } from '@/utils'
import { RunStatusBadge } from './RunStatus'

const NUM = 'text-right tabular-nums'

/** Runs shown in the history before asking for more; job.runs is capped server-side at this many. */
const RUNS_CAP = 50
const RUNS_PAGE_FROM = 20

/** Every run of the project, newest first. job.runs holds only the newest ~20; the server pages the rest. */
export function useRunHistory(job: Job) {
  const base = job.runs.length
  const stamp = `${job.id}|${job.runs.at(-1)?.at ?? ''}|${base}`
  const [more, setMore] = useState<{ stamp: string; older: RunSummary[]; next: number | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const cur = more?.stamp === stamp ? more : null
  const runs = [...[...job.runs].reverse(), ...(cur?.older ?? [])]
  const showMore = async () => {
    setBusy(true)
    try {
      const pg = cur ? await api.runsPage(job.id, RUNS_CAP, cur.next ?? undefined) : await api.runsPage(job.id, RUNS_CAP)
      setMore({ stamp, older: [...(cur?.older ?? []), ...(cur ? pg.runs : pg.runs.slice(base))], next: pg.next_before })
    } catch (x) { toastError(x) } finally { setBusy(false) }
  }
  const ids = runs.map((s, i) => `${s.at}#${runs.slice(0, i).filter((x) => x.at === s.at).length}`)
  return { runs, ids, busy, more: (cur ? cur.next != null : base >= RUNS_PAGE_FROM) ? showMore : undefined }
}

/** When the run began: the history line holds the end time, and the report knows how long it took. */
export function startedAt(endIso: string | undefined, seconds: number): string {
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

/** "2" when all of them, "1 dari 2" when not. */
const outOf = (n: number, all: number) => (n === all ? fmtNum(n) : `${fmtNum(n)} dari ${fmtNum(all)}`)

/** What came of the latest run: rows read, outputs written, checks, columns that went nowhere. */
export function ReportFacts({ r, ledger, lostOpen, onLost }: { r: RunReport; ledger: Ledger; lostOpen: boolean; onLost: () => void }) {
  const cov = readCoverage(r, normalizeNotices(r))
  const blocked = Object.keys(r.blocked ?? {})
  const passed = r.checks.filter((c) => c.passed).length
  const failedErr = r.checks.some((c) => !c.passed && c.severity !== 'warn')
  const lost = r.verify?.lost?.length ?? 0
  return (
    <>
      <Fact value={cov.partial ? outOf(cov.read, cov.detected) : fmtNum(cov.read)} label="baris dibaca" tone={cov.partial ? 'warning' : undefined}
        hint={cov.partial ? `${fmtNum(cov.detected - cov.read)} baris terisi terdeteksi di bawah tabel tetapi tidak dibaca.` : undefined} />
      <Fact value={outOf(r.outputs.length, Math.max(r.outputs.length + blocked.length, ledger.written.length))} label="output ditulis"
        tone={blocked.length ? 'warning' : undefined} hint={blocked.length ? `Dilewati: ${blocked.join(', ')}` : undefined} />
      {r.checks.length > 0
        ? <Fact value={outOf(passed, r.checks.length)} label="pemeriksaan lolos" tone={passed === r.checks.length ? undefined : failedErr ? 'error' : 'warning'} />
        : <Fact label="tanpa pemeriksaan" />}
      {lost > 0 && <Fact value={fmtNum(lost)} label="kolom hilang" tone="warning" onClick={onLost} expanded={lostOpen} />}
    </>
  )
}

/** What history kept of an older run. */
export function SummaryFacts({ s }: { s: RunSummary }) {
  const written = Object.keys(s.rows).length
  return (
    <>
      <Fact value={outOf(written, written + s.blocked.length)} label="output ditulis" tone={s.blocked.length ? 'warning' : undefined}
        hint={s.blocked.length ? `Dilewati: ${s.blocked.join(', ')}` : undefined} />
      {s.checks_failed.length > 0 && <Fact value={fmtNum(s.checks_failed.length)} label="pemeriksaan gagal" tone="error" hint={s.checks_failed.join(', ')} />}
    </>
  )
}

/** The spec version a run used, for its rules. A version that is gone or unreadable leaves the ledger without them. */
export function useSpecOf(jobId: string, ref: string | null) {
  const ver = /^v(\d+)$/.exec(ref ?? '')?.[1]
  return useAsync<LedgerSpec | undefined>(async () => {
    if (!ver) return undefined
    const { text } = await api.spec(jobId, Number(ver))
    try { return JSON.parse(text || '{}') as LedgerSpec } catch { return undefined }
  }, [jobId, ver])
}

export function LostPanel({ lost, onOpen }: { lost: string[]; onOpen: (nodeId: string) => void }) {
  const groups = lostByNode(lost)
  return (
    <section className="mx-4 mb-3 paper note-warning px-4 py-3" aria-label="Kolom hilang">
      <p className="m-0 mb-2.5 text-xs text-t2">Kolom angka sumber yang tidak muncul di output mana pun dan belum dikecualikan. Load ke database ditolak sampai kolom ini masuk ke output atau dikecualikan dengan alasan.</p>
      <div className="flex flex-col gap-3">
        {groups.map((g) => (
          <div key={g.node}>
            <div className="mb-1 flex items-center gap-2">
              <code className="rounded bg-raised px-1.5 py-0.5 font-mono text-caption text-t2">{g.node}</code>
              <span className="tabular-nums text-caption text-t3">{g.columns.length} kolom</span>
              {g.node !== '—' && <Button variant="ghost" size="md" className="ml-auto text-t2" onClick={() => onOpen(`src:${g.node}`)}>Tunjukkan di kanvas</Button>}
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

/** Older run vs the latest, from history lines only. Values the history did not record say so. */
export function Compare({ a, b, detail }: { a: RunSummary; b: RunSummary; detail: boolean }) {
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
        <ul aria-label="Yang berubah di eksekusi terakhir" className="m-0 flex list-none flex-wrap gap-x-5 gap-y-0.5 p-0 text-body">
          <li className="text-t2" role="presentation">Di eksekusi terakhir:</li>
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
