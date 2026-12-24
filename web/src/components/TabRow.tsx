import { Tabs as TabsPrimitive } from 'radix-ui'
import type { ReactNode } from 'react'
import { cn } from '@/utils'

/** Tabs as a row of words; the chosen one sits on a soft tint (Radix: arrow keys, Home/End, roving focus).
 *  Content is rendered by the caller. `page` lines the first word up with the page's own inset. */
export function Tabs<T extends string>({ tabs, value, onChange, className, extra, page }: { extra?: ReactNode; tabs: [T, ReactNode][]; value: T; onChange: (t: T) => void; className?: string; page?: boolean }) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={(v) => onChange(v as T)} className={cn('flex-none', className)}>
      <TabsPrimitive.List data-slot="tabs-list" className={cn('scrollbar-none flex h-11 w-full items-center gap-1 overflow-x-auto overflow-y-hidden px-2', page && 'px-1 sm:px-5')}>
        {tabs.map(([k, label]) => (
          <TabsPrimitive.Trigger key={k} value={k}
            className="inline-flex h-8 flex-none cursor-pointer items-center gap-1.5 rounded-control border-0 bg-transparent px-3 text-body font-medium whitespace-nowrap text-t2 transition-colors duration-200 hover:text-t1 focus-visible:-outline-offset-2 data-[state=active]:bg-t1/[0.08] data-[state=active]:text-t1">{label}</TabsPrimitive.Trigger>
        ))}
        {extra}
      </TabsPrimitive.List>
    </TabsPrimitive.Root>
  )
}
