import type { ReactNode } from 'react'
import { cn } from '@/utils'

/**
 * Label and value lines separated by a thin rule: the panel's one way to list facts, instead of
 * boxes inside boxes. Tone only colours the value; the words always say what it is.
 */
export function Facts({ children, label }: { children: ReactNode; label?: string }) {
  return <dl className="m-0 flex flex-col" aria-label={label}>{children}</dl>
}

const TONE = { error: 'text-error', warn: 'text-warning' }

/** `stack` puts a long value under its label, left-aligned, instead of wrapping it beside the label. */
export function Fact({ k, children, tone, mono, stack }: { k: string; children: ReactNode; tone?: keyof typeof TONE; mono?: boolean; stack?: boolean }) {
  return (
    <div className={cn('border-t border-border/60 py-1.5 text-body first:border-t-0 first:pt-0', stack ? 'flex flex-col gap-0.5' : 'flex items-baseline gap-3')}>
      <dt className="flex-none text-t2">{k}</dt>
      <dd className={cn('m-0 min-w-0 break-words text-t1 tabular-nums', stack ? 'text-left' : 'ml-auto text-right', mono && 'tabular-nums', tone && TONE[tone])}>{children}</dd>
    </div>
  )
}
