import { useEffect, useRef, useState } from 'react'
import { cn } from '@/utils'
import { fmtTime, useStoredFlag } from '../lib'
import { versionOf } from '../specChanges'
import { countDecisions, type JobCtx } from '../route'
import { SUBJECT, TASK, TITLE } from '@/components/approvals/model'
import { GateReview, QuestionReview, RunReview, isAboutSpec } from '@/components/approvals/reviews'

/**
 * Everything that waits for a person, in the order it is dealt with: what holds the run, questions, the run,
 * the load. One decision is open at a time, the first unless another is picked; answering it opens the next.
 */
export function ApprovalsPage(ctx: JobCtx) {
  const { job, gates } = ctx
  const blocking = gates.filter((g) => g.blocking)
  const runGates = blocking.filter((g) => g.blocks === 'run'), loadGates = blocking.filter((g) => g.blocks === 'load')
  const n = countDecisions(job, gates)
  const gateKey = (checkpoint: string, ref: string | null) => `g:${checkpoint}:${ref}`
  const keys = [
    ...runGates.map((g) => gateKey(g.checkpoint, g.ref)), ...job.pending.map((q) => `q:${q.id}`),
    ...(job.run_requests.length ? ['run'] : []), ...loadGates.map((g) => gateKey(g.checkpoint, g.ref)),
  ]
  /** `null`: the person folded everything. */
  const [picked, setPicked] = useState<string | null | undefined>(undefined)
  const current = picked === null ? null : picked && keys.includes(picked) ? picked : keys[0]
  const fold = (key: string) => ({ foldable: keys.length > 1, open: key === current, onOpenChange: (open: boolean) => setPicked(open ? key : null) })

  const [detail = false, onDetail] = useStoredFlag('approval-detail')

  const list = useRef<HTMLDivElement>(null)
  const before = useRef(n)
  useEffect(() => {
    // The answered card is gone, and the button that had the focus with it: go on at the one that opened.
    if (n < before.current && document.activeElement === document.body) {
      (list.current?.querySelector<HTMLElement>('h2 > button[aria-expanded="true"]') ?? list.current)?.focus()
    }
    before.current = n
  }, [n])

  const shownIn = new Map<string, string>()
  const sameAs = new Map<string, string>()
  for (const g of [...runGates, ...loadGates].filter(isAboutSpec)) {
    const k = `${g.approval?.ref ?? ''}>${g.ref}`
    if (shownIn.has(k)) sameAs.set(g.checkpoint, shownIn.get(k)!)
    else shownIn.set(k, TASK[g.checkpoint]?.(g.ref ?? '').replace('?', '') ?? g.checkpoint)
  }
  const review = (list: typeof gates) => list.map((g) => {
    const key = gateKey(g.checkpoint, g.ref)
    return <GateReview key={key} {...ctx} {...fold(key)} detail={detail} onDetail={onDetail} gate={g} sameAs={sameAs.get(g.checkpoint)} />
  })
  const history = Object.entries(job.approvals).sort((a, b) => b[1].at.localeCompare(a[1].at))

  return (
    <div className="@container min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="page-in max-w-[142.5rem] px-4 pt-6 pb-10 sm:px-8">
        <h1 className="m-0 text-2xl leading-tight font-bold tracking-tight text-t1">Persetujuan</h1>
        {/* One card says it by itself. */}
        <p className={cn('m-0', n > 1 ? 'mt-0.5 text-body text-t2' : 'sr-only')} aria-live="polite">{n ? `${n} keputusan menunggu Anda` : 'Semua sudah diputuskan'}</p>

        <div className={cn('mt-4', history.length > 0 && '@min-[1200px]:grid @min-[1200px]:grid-cols-[minmax(0,1fr)_16rem] @min-[1200px]:items-start @min-[1200px]:gap-x-10')}>
        <div ref={list} tabIndex={-1} className="flex min-w-0 flex-col gap-2.5 outline-none">
          {n === 0 && (
            <section className="paper px-4 py-5 sm:px-5">
              <h2 className="m-0 text-title font-bold text-t1">Tidak ada yang menunggu</h2>
              <p className="m-0 mt-1 text-body text-t2">Versi baru yang perlu disetujui, pertanyaan agent, dan permintaan eksekusi akan muncul di sini.</p>
            </section>
          )}
          {review(runGates)}
          {job.pending.map((q) => <QuestionReview key={q.id} {...ctx} {...fold(`q:${q.id}`)} q={q} />)}
          {job.run_requests.length > 0 && <RunReview {...ctx} {...fold('run')} />}
          {review(loadGates)}
        </div>

        {history.length > 0 && (
          <section className="mt-8 @min-[1200px]:sticky @min-[1200px]:top-6 @min-[1200px]:mt-3" aria-labelledby="past-decisions">
            <h2 id="past-decisions" className="m-0 text-body font-semibold text-t2">Sudah disetujui</h2>
            <ul aria-labelledby="past-decisions" className="m-0 mt-2 flex list-none flex-col gap-2.5 p-0 text-body">
              {history.map(([cp, a]) => (
                <li key={cp} title={[TITLE[cp] ?? cp, a.ref].filter(Boolean).join(' ')}>
                  <span className="block text-t1">{SUBJECT[cp] ?? cp}{versionOf(a.ref) != null && ` ${a.ref}`}</span>
                  <span className="block text-caption break-words text-t3 tabular-nums">{a.by}, {fmtTime(a.at)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        </div>
      </div>
    </div>
  )
}
