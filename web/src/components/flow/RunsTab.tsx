import { ChevronDown, ChevronRight, CircleX, ListPlus, LoaderCircle, TriangleAlert, Wrench } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { Job, Notice, RunReport, RunSummary } from '@/api'
import { Compare, LostPanel, ReportFacts, startedAt, SummaryFacts, useRunHistory, useSpecOf } from '@/components/runs/runParts'
import { RunLog } from '@/components/runs/RunLog'
import { RunStatusBadge } from '@/components/runs/RunStatus'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { fmtDur, fmtTime, useStoredFlag } from '@/lib'
import { buildLedger, reportOfSummary, type Ledger } from '@/runLedger'
import { describeNotice, issueNodeId, normalizeNotices, noticeNodeId, reportLevel, suggestionLabel, summaryLevel } from '@/runModel'
import { Callout } from '@/ui'
import { cn } from '@/utils'
import { DockBar } from './DockBar'
import { DockList } from './DockList'
import { RunLines } from './RunLines'
import type { Validation } from './DataDock'

type Props = {
  job: Job
  report: RunReport | null
  /** The log of the last run as the engine wrote it. */
  text: string
  validation: Validation
  /** Shows a node on the canvas above. */
  onOpen: (nodeId: string) => void
  /** Opens the node a warning is about, with its fix ready. */
  onFix: (nodeId: string, notice: Notice) => void
}

/** Runs in the panel under the canvas: which one on the left, what came of it on the right. */
export default function RunsTab(p: Props) {
  const { job, report } = p
  const { runs, ids, busy, more } = useRunHistory(job)
  const [picked, setPicked] = useState<string | null>(null)
  const at = Math.max(0, ids.indexOf(picked ?? ''))
  if (!runs.length) {
    return (
      <div className="px-4 py-1.5">
        <Validated value={p.validation} />
        <p className="m-0 text-body text-t2">{job.running ? 'Eksekusi pertama sedang berjalan…' : 'Belum ada eksekusi. Hasilnya tampil di sini setelah Anda menekan Jalankan.'}</p>
      </div>
    )
  }
  const level = (s: RunSummary, i: number) => (i === 0 && report ? reportLevel(report) : summaryLevel(s))
  return (
    <DockList label="Riwayat eksekusi" value={ids[at]} onPick={setPicked}
      items={runs.map((s, i) => ({ id: ids[i], icon: <RunStatusBadge view={level(s, i)} iconOnly />, text: s.ref ?? '-', side: fmtTime(s.at), more: level(s, i).label }))}
      foot={more && <Button variant="ghost" size="md" className="w-full text-t2" disabled={busy} onClick={() => void more()}>Tampilkan lebih banyak</Button>}>
      {at === 0 && report ? <Latest {...p} report={report} listed={runs.length > 1} /> : <Older key={ids[at]} s={runs[at]} job={job} />}
    </DockList>
  )
}

const Validated = ({ value }: { value: Validation }) => value && (
  <Callout tone={value.ok ? 'success' : 'error'} className="mb-2 w-full"><pre className="m-0 font-mono text-xs whitespace-pre-wrap text-t1">{value.text}</pre></Callout>
)

/** Outcome and figures, on the tab line. */
function Head({ children, meta, hint, detail, onDetail }: { children: ReactNode; meta: ReactNode[]; hint?: string; detail: boolean; onDetail: (on: boolean) => void }) {
  const time = <span className="inline-flex text-caption text-t3 tabular-nums" tabIndex={hint ? 0 : undefined}>{meta.filter(Boolean).join(' · ')}</span>
  return (
    <DockBar label="Ringkasan eksekusi" end={(
      <Tip content="Rincian: baris masuk, waktu, pemeriksaan, dan log">
        <Button variant="ghost" size="icon-md" className="flex-none text-t2 aria-pressed:bg-accent aria-pressed:text-t1" aria-label="Rincian" aria-pressed={detail} onClick={() => onDetail(!detail)}><ListPlus /></Button>
      </Tip>
    )}>
      {children}
      {hint ? <Tip content={hint}>{time}</Tip> : time}
    </DockBar>
  )
}

const Name = ({ children, onClick, className }: { children: ReactNode; onClick: () => void; className?: string }) =>
  <button type="button" title="Tunjukkan di kanvas" onClick={onClick} className={cn('tap-inset relative cursor-pointer border-0 bg-transparent p-0 text-left font-medium break-words underline-offset-4 hover:underline', className)}>{children}</button>

/** What the table under it cannot say: problems that belong to no line of it, and warnings with their fix. */
function Notes({ r, ledger, onOpen, onFix }: Pick<Props, 'onOpen' | 'onFix'> & { r: RunReport; ledger: Ledger }) {
  const rows = [...ledger.read, ...ledger.made, ...ledger.written]
  const told = new Set([...rows.filter((x) => x.state === 'failed').map((x) => x.node), ...[...rows.flatMap((x) => x.checks), ...ledger.loose].filter((c) => !c.passed).map((c) => `check:${c.name}`)])
  const issues = r.issues.filter((i) => !told.has(issueNodeId(i.where ?? '') ?? ''))
  const notices = normalizeNotices(r)
  if (!issues.length && !notices.length) return null
  return (
    <ul aria-label="Perlu diperhatikan" className="m-0 flex list-none flex-col gap-0.5 px-4 pb-1 text-body">
      {issues.map((i, k) => {
        const node = issueNodeId(i.where ?? '')
        return (
          <li key={`i${k}`} className="flex items-baseline gap-2">
            <CircleX className="size-3.5 flex-none translate-y-0.5 text-error" aria-hidden />
            <span className="min-w-0 break-words text-t1">{node ? <Name className="text-error" onClick={() => onOpen(node)}>{i.where.replace(/^\w+\./, '')}</Name> : i.where && <span className="font-medium text-error">{i.where}</span>} {i.message}</span>
          </li>
        )
      })}
      {notices.map((n, k) => {
        const d = describeNotice(n), fix = suggestionLabel(n), node = noticeNodeId(n)
        return (
          <li key={`n${k}`} className="flex items-start gap-2" title={n.text}>
            <TriangleAlert className="mt-[3px] size-3.5 flex-none text-warning" aria-hidden />
            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
            <span className="min-w-0 flex-1 basis-60 break-words text-t1">{n.node && node && <><Name onClick={() => onOpen(node)}>{n.node}</Name>: </>}{d.title}{d.impact && <span className="text-t2">. {d.impact}</span>}</span>
            {fix && node && <Button variant="ghost" size="md" className="flex-none text-link" onClick={() => onFix(node, n)}><Wrench />{fix}</Button>}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function Latest({ job, report: r, text, validation, onOpen, onFix, listed }: Props & { report: RunReport; /** The list beside it already says which run and when. */ listed: boolean }) {
  const spec = useSpecOf(job.id, r.ref)
  const ledger = useMemo(() => buildLedger(r, spec.data), [r, spec.data])
  const lost = (r.verify?.lost ?? []).map(String)
  const [lostOpen, setLostOpen] = useState(false)
  const [logOpen, setLogOpen] = useState(false)
  const [detail = false, setDetail] = useStoredFlag('run-detail')
  const yes = Object.values(job.approvals).find((a) => a.ref === r.ref)
  const broke = r.status === 'failed' ? r.issues.map((i) => ({ node: issueNodeId(i.where ?? ''), name: (i.where ?? '').replace(/^\w+\./, '') })).find((x) => x.node) : undefined
  return (
    <>
      <Head detail={detail} onDetail={setDetail} meta={[
        ...(listed ? [] : [r.ref, startedAt(job.runs.at(-1)?.at, r.seconds)]), fmtDur(r.seconds),
      ]} hint={`${fmtDur(ledger.outside)} di luar tabel: ${ledger.unmeasured ? 'membuka file, menulis hasil, dan langkah yang tidak dicatat waktunya' : 'membuka file, menyiapkan, dan memeriksa angka'}`}>
        {job.running
          ? <span role="status" className="inline-flex items-center gap-1.5 font-medium text-t1"><LoaderCircle className="size-3.5 animate-spin" aria-hidden />Sedang berjalan. Ini hasil sebelumnya:</span>
          : <span className="inline-flex items-center gap-1.5"><RunStatusBadge view={reportLevel(r)} className="text-body" />{broke && <span className="text-error">di <Name onClick={() => onOpen(broke.node!)}>{broke.name}</Name></span>}</span>}
        <ReportFacts r={r} ledger={ledger} lostOpen={lostOpen} onLost={() => setLostOpen(!lostOpen)} />
      </Head>
      {validation && <div className="px-4 pt-1"><Validated value={validation} /></div>}
      <Notes r={r} ledger={ledger} onOpen={onOpen} onFix={onFix} />
      {lostOpen && lost.length > 0 && <LostPanel lost={lost} onOpen={onOpen} />}
      {!!spec.error && <p className="m-0 flex items-center gap-1.5 px-4 pb-1 text-caption text-warning" role="status"><TriangleAlert className="size-3.5" />Aturan pemeriksaan tidak bisa dimuat dari spec {r.ref}; pemeriksaan ditulis terpisah tanpa aturan.</p>}
      <RunLines ledger={ledger} detail={detail} onOpen={onOpen} />
      {detail && (
        <div className="px-4 pb-2 text-caption text-t3">
          <div className="flex flex-wrap items-center gap-x-4">
          <button type="button" className="tap-inset relative inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-t2 hover:text-t1" aria-expanded={logOpen} onClick={() => setLogOpen(!logOpen)}>
            {logOpen ? <ChevronDown className="size-3.5" aria-hidden /> : <ChevronRight className="size-3.5" aria-hidden />}Log mentah
          </button>
          <span>{[yes && `disetujui ${yes.by}`, `sha ${r.spec_sha256.slice(0, 8)}`, `moyung ${r.engine_version}`].filter(Boolean).join(' · ')}</span>
          </div>
          {logOpen && <div className="mt-1.5"><RunLog text={text} filename={`run-${job.id}-${r.ref ?? 'latest'}.txt`} /></div>}
        </div>
      )}
    </>
  )
}

/** An older run, from what the history kept of it. */
function Older({ s, job }: { s: RunSummary; job: Job }) {
  const latest = job.runs.at(-1)
  const spec = useSpecOf(job.id, s.ref)
  const ledger = useMemo(() => buildLedger(reportOfSummary(s, spec.data), spec.data), [s, spec.data])
  const [detail = false, setDetail] = useStoredFlag('run-detail')
  const files = Object.entries(s.files ?? {})
  return (
    <>
      <Head detail={detail} onDetail={setDetail} meta={[
        fmtDur(s.seconds),
      ]}>
        <RunStatusBadge view={summaryLevel(s)} className="text-body" />
        <SummaryFacts s={s} />
      </Head>
      {s.drift && <p className="m-0 flex items-center gap-1.5 px-4 pb-2 text-caption text-warning"><TriangleAlert className="size-3.5" />{s.drift}</p>}
      {!detail && latest && latest !== s && <div className="px-4 pb-1"><Compare a={s} b={latest} detail={false} /></div>}
      <RunLines ledger={ledger} detail={false} />
      {!s.nodes?.length && <p className="m-0 px-4 pb-1.5 text-caption text-t3">Ringkasan eksekusi ini tidak menyimpan baris per tabel, hanya output.</p>}
      {detail && latest && latest !== s && <div className="px-4 pt-1 pb-1.5"><Compare a={s} b={latest} detail /></div>}
      {detail && (
        <p className="m-0 px-4 pb-2 text-caption text-t3">
          {[...files.map(([role, sha]) => `${role}: ${s.names?.[role] ?? 'file'} (sha ${sha.slice(0, 8)})`), s.spec_sha256 && `sha ${s.spec_sha256.slice(0, 8)}`, s.engine_version && `moyung ${s.engine_version}`].filter(Boolean).join(' · ')}
        </p>
      )}
    </>
  )
}
