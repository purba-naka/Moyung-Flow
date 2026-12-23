import type { ReactNode } from 'react'
import { cn } from '@/utils'

/** A short fade when a page outside a project opens. CSS only; reduced motion turns it off (index.css). */
export function FadeIn({ children, className, k }: { children: ReactNode; className?: string; k?: string }) {
  return <div key={k} className={cn('duration-200 animate-in fade-in', className)}>{children}</div>
}

/** Background of the selected row in a list: raised paper with an ink bar. Parent must be `relative`. */
export function SelHighlight() {
  return <span className="absolute inset-0 -z-10 bg-raised shadow-[inset_3px_0_0_var(--t1)]" aria-hidden />
}
