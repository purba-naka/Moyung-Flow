import { CircleCheck, CircleX, TriangleAlert, type LucideIcon } from 'lucide-react'
import { cn } from '@/utils'
import type { RunLevel, RunLevelView } from '../../runModel'

const LOOK: Record<RunLevel, { icon: LucideIcon; text: string }> = {
  ok: { icon: CircleCheck, text: 'text-success' },
  warn: { icon: TriangleAlert, text: 'text-warning' },
  failed: { icon: CircleX, text: 'text-error' },
}

/** Run outcome in three levels. Icon and words carry the meaning too; colour is never the only signal. */
export function RunStatusBadge({ view, className, iconOnly }: { view: RunLevelView; className?: string; /** For a list that writes the words itself. */ iconOnly?: boolean }) {
  const { icon: Icon, text } = LOOK[view.level]
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', text, className)} data-level={view.level}>
      <Icon className="size-3.5 flex-none" aria-hidden />
      {!iconOnly && view.label}
    </span>
  )
}
