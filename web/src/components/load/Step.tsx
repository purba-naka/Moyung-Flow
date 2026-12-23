import type { ReactNode } from 'react'
import { Check, Lock } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/utils'

export type Check = { key: string; ok: boolean; label: ReactNode; detail?: ReactNode; title?: string; action?: ReactNode }

/** Numbered step with a rail; the step that waits on the user is highlighted. */
export function Step({ n, title, state, children, meta }: { n: number; title: string; state: 'done' | 'active' | 'todo' | 'locked'; children: ReactNode; meta?: ReactNode }) {
  return (
    <section className="relative flex gap-4 pb-7 last:pb-0">
      <div className="flex flex-col items-center">
        <span className={cn(
          'grid size-7 flex-none place-items-center rounded-full border tabular-nums text-xs font-semibold',
          state === 'done' && 'border-success/40 bg-success/10 text-success',
          state === 'active' && 'border-link bg-link/15 text-link shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_12%,transparent)]',
          state === 'todo' && 'border-input bg-surface text-t3',
          state === 'locked' && 'border-dashed border-input bg-transparent text-t3',
        )}>
          {state === 'done' ? <Check className="size-3.5" /> : state === 'locked' ? <Lock className="size-3" /> : n}
        </span>
        <span className="mt-1 w-px flex-1 bg-border [section:last-child_&]:hidden" />
      </div>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="mb-3 flex items-center gap-2">
          <h2 className={cn('m-0 text-body font-semibold', state === 'active' ? 'text-t1' : 'text-t2')}>{title}</h2>
          {state === 'active' && <Badge variant="info" className="h-[18px] px-1.5 text-micro">perlu aksi</Badge>}
          {meta && <span className="ml-auto text-xs text-t3">{meta}</span>}
        </div>
        {children}
      </div>
    </section>
  )
}
