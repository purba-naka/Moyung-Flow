import type { ReactNode } from 'react'
import { Tabs as TabsRoot, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/utils'

/** Underline tabs (Radix: arrow keys, Home/End, roving focus). Content is rendered by the caller.
 *  `page` aligns the tab row with a PageHeader above it (same inset, no gap). */
export function Tabs<T extends string>({ tabs, value, onChange, className, extra, page }: { extra?: ReactNode; tabs: [T, ReactNode][]; value: T; onChange: (t: T) => void; className?: string; page?: boolean }) {
  return (
    <TabsRoot value={value} onValueChange={(v) => onChange(v as T)} className={cn('flex-none gap-0', className)}>
      <TabsList variant="line" className={cn('scrollbar-none h-10 w-full justify-start gap-4 overflow-x-auto overflow-y-hidden rounded-none border-b px-4 py-0', page && 'gap-5 px-4 sm:px-6')}>
        {tabs.map(([k, label]) => (
          <TabsTrigger key={k} value={k} className="h-full flex-none px-0.5 after:!bottom-0">{label}</TabsTrigger>
        ))}
        {extra}
      </TabsList>
    </TabsRoot>
  )
}
