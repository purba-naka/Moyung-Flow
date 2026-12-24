import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/utils'

/** The free part of the panel's tab line. Null on phones, where there is none. */
export const DockBarSlot = createContext<HTMLElement | null>(null)

/**
 * What a tab says about itself, on the tab line instead of a line of its own. When it gets tight the last
 * things drop out of sight, so the most important come first. `end` always stays.
 */
export function DockBar({ children, end, label }: { children: ReactNode; end?: ReactNode; label?: string }) {
  const slot = useContext(DockBarSlot)
  const bar = (
    <>
      <div role={label ? 'group' : undefined} aria-label={label}
        className={cn('flex min-w-0 flex-1 flex-wrap items-center gap-x-4 text-body', slot && 'h-7 content-start overflow-hidden *:h-7 *:items-center')}>{children}</div>
      {end}
    </>
  )
  return slot ? createPortal(bar, slot) : <div className="flex items-center gap-2 px-4 pb-1.5">{bar}</div>
}
