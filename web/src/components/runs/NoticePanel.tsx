import { CircleX, TriangleAlert, Wrench } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Notice, RunReport } from '../../api'
import { describeNotice, noticeNodeId, suggestionLabel } from '../../runModel'

function Chip({ children }: { children: string }) {
  return <code className="w-fit max-w-full truncate rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-t2" title={children}>{children}</code>
}

/**
 * Warnings (and, for a failed run, problems) of the run, right under the header: a run that
 * finished is only as good as what it warned about. Each warning names its node and its impact;
 * a warning with a fix gets a button that opens the node in Alur with the fix ready to apply.
 */
export function NoticePanel({ notices, issues, onFix }: { notices: Notice[]; issues: RunReport['issues']; onFix: (n: Notice) => void }) {
  if (!notices.length && !issues.length) return null
  return (
    <div className="mx-6 mt-5 flex flex-col gap-3">
      {issues.length > 0 && (
        <section className="rounded-lg border border-error/30 bg-error/5 px-4 py-3" aria-label="Masalah">
          <h2 className="m-0 mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-error uppercase">
            <CircleX className="size-3.5" aria-hidden />Masalah ({issues.length})
          </h2>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {issues.map((i, k) => (
              <li key={k} className="flex flex-col gap-1 text-[13px] text-t1">
                {i.where && <Chip>{i.where}</Chip>}
                <span>{i.message}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {notices.length > 0 && (
        <section className="rounded-lg border border-warning/30 bg-warning/5" aria-label="Peringatan">
          <h2 className="m-0 flex items-center gap-1.5 border-b border-warning/20 px-4 py-2.5 text-[11px] font-semibold tracking-wider text-warning uppercase">
            <TriangleAlert className="size-3.5" aria-hidden />Peringatan ({notices.length})
          </h2>
          <ul className="m-0 flex list-none flex-col p-0">
            {notices.map((n, k) => {
              const d = describeNotice(n)
              const fix = suggestionLabel(n)
              return (
                <li key={k} className="flex items-start gap-4 border-t border-warning/15 px-4 py-3 first:border-t-0" title={n.text}>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    {n.node && <Chip>{n.node}</Chip>}
                    <div className="text-[13px] font-medium text-t1">{d.title}</div>
                    {d.impact && <div className="text-xs text-t2">{d.impact}</div>}
                  </div>
                  {fix && noticeNodeId(n) && (
                    <Button variant="outline" size="md" className="flex-none" onClick={() => onFix(n)}><Wrench />{fix}</Button>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}
    </div>
  )
}
