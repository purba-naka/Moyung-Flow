import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isAboutSpec, subjectOf, TASK } from '@/components/approvals/model'
import { GateReview, QuestionReview, RunReview, type Pane } from '@/components/approvals/reviews'
import { useStoredFlag } from '@/lib'
import { countDecisions, type JobCtx } from '@/route'
import { versionOf } from '@/specChanges'
import { DockList, type DockItem } from './DockList'

/**
 * Everything that waits for a person, in the order it is dealt with: what holds the run, questions, the run,
 * the load. One decision at a time; answering it brings up the next.
 */
export default function ApprovalsTab({ onPane, ...ctx }: JobCtx & { onPane: Pane }) {
  const { job, gates } = ctx
  const blocking = gates.filter((g) => g.blocking)
  const held = blocking.filter((g) => g.blocks === 'run'), loads = blocking.filter((g) => g.blocks === 'load')
  const [detail = false, onDetail] = useStoredFlag('approval-detail')

  const shownIn = new Map<string, string>()
  const review = (list: typeof gates) => list.map((g) => {
    const about = isAboutSpec(g), same = `${g.approval?.ref ?? ''}>${g.ref}`
    const sameAs = about ? shownIn.get(same) : undefined
    if (about && !sameAs) shownIn.set(same, TASK[g.checkpoint]?.(g.ref ?? '').replace('?', '') ?? g.checkpoint)
    const id = `g:${g.checkpoint}:${g.ref}`
    return {
      id, text: `${subjectOf(g, gates)}${versionOf(g.ref) != null ? ` ${g.ref}` : ''}`,
      body: <GateReview key={id} {...ctx} detail={detail} onDetail={onDetail} gate={g} sameAs={sameAs} onPane={onPane} />,
    }
  })
  const items: (DockItem & { body: ReactNode })[] = [
    ...review(held),
    ...job.pending.map((q) => ({ id: `q:${q.id}`, text: q.question, body: <QuestionReview key={q.id} {...ctx} q={q} /> })),
    ...(job.run_requests.length ? [{ id: 'run', text: `Jalankan v${job.spec_version}`, body: <RunReview key="run" {...ctx} /> }] : []),
    ...review(loads),
  ]
  const [picked, setPicked] = useState<string | null>(null)
  const current = items.find((i) => i.id === picked) ?? items[0]

  const n = countDecisions(job, gates)
  const box = useRef<HTMLDivElement>(null)
  const before = useRef(n)
  useEffect(() => {
    // The answered decision is gone, and the button that had the focus with it: go on at the next one.
    if (n < before.current && document.activeElement === document.body) box.current?.querySelector<HTMLElement>('article h3')?.focus()
    before.current = n
  }, [n])
  if (!current) return null
  return (
    <div ref={box} className="flex min-h-0 flex-1">
      <DockList label="Menunggu keputusan" items={items} value={current.id} onPick={setPicked}>{current.body}</DockList>
    </div>
  )
}
