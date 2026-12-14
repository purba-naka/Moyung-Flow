import { SelHighlight } from '@/components/fx'
import { CheckCircle2, Inbox, ShieldCheck } from 'lucide-react'
import { SideBar } from '@/components/SideBar'
import { useState } from 'react'
import { fmtTime } from '../lib'
import type { JobCtx } from '../route'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/utils'
import { PageHeader } from '../ui'
import { RISK_VARIANT, TITLE, TYPE_META, riskOfItem, type Item } from '@/components/approvals/model'
import { GateReview, QuestionReview, RunReview } from '@/components/approvals/reviews'

export function ApprovalsPage({ job, gates, reload }: JobCtx) {
  const items: Item[] = [
    ...gates.filter((g) => g.blocking).map((g) => ({ type: 'gate' as const, key: `g:${g.checkpoint}`, gate: g })),
    ...job.pending.map((q) => ({ type: 'question' as const, key: `q:${q.id}`, q })),
    ...job.run_requests.map((r, i) => ({ type: 'run' as const, key: `r:${i}`, reason: r.reason, by: r.by })),
  ]
  const [sel, setSel] = useState<string | null>(null)
  const current = items.find((i) => i.key === sel) ?? items[0]
  const history = Object.entries(job.approvals).sort((a, b) => b[1].at.localeCompare(a[1].at))

  return (
    <>
      <SideBar id="approvals" label="daftar persetujuan" title="Menunggu keputusan" count={<Badge variant={items.length ? 'warning' : 'neutral'} className="font-mono">{items.length}</Badge>} railCount={items.length} icon={ShieldCheck} defaultWidth="md">
        <div className="flex flex-col gap-1 px-2 pt-2 pb-3" role="listbox" aria-label="Item yang menunggu">
          {items.length === 0 && <p className="px-2 py-3 text-xs text-t3">Tidak ada yang menunggu.</p>}
          {items.map((it) => {
            const meta = TYPE_META[it.type]
            const risk = riskOfItem(it)
            const on = current?.key === it.key
            const Icon = meta.icon
            return (
              <button
                key={it.key}
                role="option"
                aria-selected={on}
                onClick={() => setSel(it.key)}
                className={cn(
                  'group relative isolate flex w-full cursor-pointer gap-3 rounded-lg p-2.5 text-left transition-colors',
                  !on && 'hover:bg-raised/60',
                )}
              >
                {on && <SelHighlight id="appr-sel" />}
                <span className={cn('mt-0.5 grid size-7 flex-none place-items-center rounded-md', meta.tone)}><Icon className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-mono text-caption text-t3">
                      {it.type === 'gate' ? it.gate.checkpoint : it.type === 'question' ? `ask_human ${it.q.id}` : 'request_run'}
                    </span>
                    <Badge variant={RISK_VARIANT[risk]} className="ml-auto h-[18px] px-1.5 text-micro">{risk}</Badge>
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-body leading-snug font-medium text-t1">
                    {it.type === 'gate' ? TITLE[it.gate.checkpoint] ?? it.gate.checkpoint : it.type === 'question' ? it.q.question : it.reason}
                  </span>
                  {it.type === 'gate' && (
                    <span className="mt-1 block font-mono text-caption text-t3">ref {it.gate.ref} · menahan {it.gate.blocks === 'run' ? 'run' : 'muat'}</span>
                  )}
                </span>
              </button>
            )
          })}
        </div>

        <div className="mt-auto border-t px-4 py-3">
          <h3 className="mb-2 text-caption font-semibold tracking-wider text-t3 uppercase">Keputusan sebelumnya</h3>
          {history.length === 0 && <p className="text-xs text-t3">Belum ada.</p>}
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {history.map(([cp, a]) => (
              <li key={cp} className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-3.5 text-success" />
                <span className="min-w-0">
                  <span className="block truncate font-mono text-xs text-t1">{cp}</span>
                  <span className="block font-mono text-caption text-t3">{a.ref ?? '-'} · {a.by} · {fmtTime(a.at)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </SideBar>

      <section className="flex min-w-0 flex-1 flex-col">
        {!current ? (
          <>
            <PageHeader title="Tidak ada yang menunggu" description="Gate dari moyung, pertanyaan agent, dan permintaan run akan muncul di sini." />
            <div className="grid flex-1 place-items-center p-8">
              <span className="grid size-11 place-items-center rounded-xl border bg-raised text-t3"><Inbox className="size-5" /></span>
            </div>
          </>
        ) : current.type === 'gate' ? <GateReview key={current.key} job={job} gates={gates} reload={reload} gate={current.gate} />
          : current.type === 'question' ? <QuestionReview key={current.key} job={job} gates={gates} reload={reload} q={current.q} />
          : <RunReview key={current.key} job={job} gates={gates} reload={reload} reason={current.reason} by={current.by} />}
      </section>
    </>
  )
}
