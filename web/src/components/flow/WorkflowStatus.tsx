import { CircleAlert } from 'lucide-react'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/utils'
import type { Job } from '../../api'
import { fmtDur, fmtTime } from '../../lib'
import type { summaryLevel } from '../../runModel'

/**
 * Workflow status for the canvas toolbar: spec version, last run and a rejected run. It lives on
 * the canvas, not in the global header, so the header stays one row. Pending decisions are shown
 * once, as a count on the Persetujuan tab.
 */
type Level = ReturnType<typeof summaryLevel>
const TONE: Record<string, string> = { ok: 'bg-success', failed: 'bg-error' }

export function WorkflowStatus({ job, level }: { job: Job; level?: Level }) {
  const last = job.runs.at(-1)
  const href = (tab: string) => `#/${encodeURIComponent(job.id)}/${tab}`
  const err = job.last_run_error
  return (
    <div className="flex min-w-0 items-center gap-2 px-1.5 max-sm:px-0.5">
      <span className="flex-none font-mono text-caption whitespace-nowrap text-t2 max-sm:hidden">{job.spec_version ? `spec v${job.spec_version}` : 'belum ada spec'}</span>
      {last && level && (
        <Tip content={`Dijalankan ${fmtTime(last.at)}, ${fmtDur(last.seconds)}`}>
          <a href={href('runs')} className="tap inline-flex min-w-0 max-sm:hidden items-center justify-center gap-1.5 text-caption text-t2 no-underline hover:text-t1 hover:no-underline">
            <span className={cn('size-2 flex-none rounded-full', TONE[level.level] ?? 'bg-warning')} aria-hidden />
            <span className="truncate max-md:sr-only">Eksekusi terakhir {last.ref ?? ''}: {level.label}</span>
          </a>
        </Tip>
      )}
      {!last && <span className="flex-none text-caption text-t3 max-md:hidden">belum pernah dijalankan</span>}
      {err && (
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" className="inline-flex flex-none cursor-pointer items-center gap-1 rounded-md border-0 bg-error/10 px-1.5 py-0.5 text-caption font-medium text-error hover:bg-error/15" aria-label="Eksekusi terakhir ditolak moyung, lihat alasan">
              <CircleAlert className="size-3.5" aria-hidden />Ditolak
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[min(420px,calc(100vw-24px))] p-3">
            <div role="alert">
              <div className="flex items-center gap-2 text-body font-semibold text-error">Eksekusi terakhir ditolak moyung <span className="font-mono text-caption font-normal text-t3">{fmtTime(err.at)}</span></div>
              <pre className="m-0 mt-1.5 max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap text-t1">{err.text}</pre>
              <Button asChild variant="outline" size="md" className="mt-2.5"><a href={href('approvals')}>Buka Persetujuan</a></Button>
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  )
}
