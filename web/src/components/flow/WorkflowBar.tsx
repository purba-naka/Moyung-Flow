import { createContext, type ReactNode } from 'react'
import { CircleAlert, Clock, GitBranch } from 'lucide-react'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/utils'
import type { Gate, Job } from '../../api'
import { fmtDur, fmtTime } from '../../lib'
import { countDecisions, runBlockers } from '../../route'
import type { summaryLevel } from '../../runModel'

/**
 * Level-2 header: the workflow context toolbar under the global navigation. It owns the workflow
 * status (name, spec version, last run, rejected run, pending decisions) so it is shown exactly once.
 * Pages add their own actions through `WorkflowActionsSlot` (the Flow page puts Validasi, Edit JSON
 * and Run there); a page rendered on its own (tests) renders the bar itself.
 */
export const WorkflowActionsSlot = createContext<HTMLElement | null>(null)

type Level = ReturnType<typeof summaryLevel>
const TONE: Record<string, string> = { ok: 'bg-success', failed: 'bg-error' }

export function WorkflowStatus({ job, gates, level }: { job: Job; gates: Gate[]; level?: Level }) {
  const last = job.runs.at(-1)
  const lv = level ?? null
  const pending = countDecisions(job, gates)
  const blockers = runBlockers(gates).map((g) => g.checkpoint)
  const href = (tab: string) => `#/${encodeURIComponent(job.id)}/${tab}`
  const err = job.last_run_error
  return (
    <>
      <div className="flex min-w-0 items-center gap-2">
        <GitBranch className="size-4 flex-none text-t3" aria-hidden />
        <span className="truncate text-sm font-semibold text-t1" title={job.title || job.id}>{job.title || job.id}</span>
        <span className="hidden flex-none rounded-md bg-raised px-1.5 py-0.5 font-mono text-caption text-t2 sm:inline">{job.spec_version ? `spec v${job.spec_version}` : 'belum ada spec'}</span>
      </div>
      <span className="hidden h-4 w-px flex-none bg-border md:block" aria-hidden />
      {last && lv && (
        <Tip content={`Dijalankan ${fmtTime(last.at)}, ${fmtDur(last.seconds)}`}>
          <a href={href('runs')} className="hidden flex-none items-center gap-1.5 text-caption text-t2 no-underline hover:text-t1 hover:no-underline md:inline-flex">
            <span className={cn('size-2 rounded-full', TONE[lv.level] ?? 'bg-warning')} aria-hidden />
            Eksekusi terakhir {last.ref ?? ''}: {lv.label}
          </a>
        </Tip>
      )}
      {!last && <span className="hidden flex-none text-caption text-t3 md:inline">belum pernah dijalankan</span>}
      {err && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="inline-flex flex-none cursor-pointer items-center gap-1 rounded-md border-0 bg-error/10 px-2 py-0.5 text-caption font-medium text-error hover:bg-error/15" aria-label="Eksekusi terakhir ditolak moyung, lihat alasan">
              <CircleAlert className="size-3.5" aria-hidden />Eksekusi ditolak
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[420px] p-3">
            <div role="alert">
              <div className="flex items-center gap-2 text-body font-semibold text-error">Eksekusi terakhir ditolak moyung <span className="font-mono text-caption font-normal text-t3">{fmtTime(err.at)}</span></div>
              <pre className="m-0 mt-1.5 max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-t1">{err.text}</pre>
              <Button asChild variant="outline" size="md" className="mt-2.5"><a href={href('approvals')}>Buka Persetujuan</a></Button>
            </div>
          </PopoverContent>
        </Popover>
      )}
      {pending > 0 && (
        <Tip content={blockers.length ? <>Menahan eksekusi: <span className="font-mono">{blockers.join(', ')}</span></> : 'Pertanyaan agent atau permintaan eksekusi menunggu keputusan Anda'}>
          <a href={href('approvals')} className="inline-flex flex-none items-center gap-1.5 rounded-md bg-warning/10 px-2 py-0.5 text-caption font-medium text-warning no-underline hover:bg-warning/15 hover:no-underline">
            <Clock className="size-3.5" aria-hidden />Menunggu {pending} persetujuan
          </a>
        </Tip>
      )}
    </>
  )
}

/** The bar itself; `actions` is either a portal target (shell) or the page's own buttons (standalone). */
export function WorkflowBar({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex h-11 flex-none items-center gap-3 border-b bg-canvas px-4" role="region" aria-label="Konteks workflow">
      <div className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden">{children}</div>
      <div className="flex flex-none items-center gap-1.5">{actions}</div>
    </div>
  )
}
