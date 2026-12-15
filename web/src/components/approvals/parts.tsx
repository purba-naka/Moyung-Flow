import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import { PageHeader } from '@/ui'
import { cn } from '@/utils'

export function Header({ kicker, kickerTone, title, meta }: { kicker: ReactNode; kickerTone: string; title: ReactNode; meta?: ReactNode }) {
  return (
    <PageHeader kicker={<span className={kickerTone}>{kicker}</span>} title={title}>
      {meta && <div className="mt-2 flex flex-wrap items-center gap-1.5">{meta}</div>}
    </PageHeader>
  )
}

export function Block({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn('px-6 py-4', className)}>
      <h2 className="mb-2.5 text-caption font-semibold tracking-wider text-t3 uppercase">{title}</h2>
      {children}
    </section>
  )
}

export function Callout({ tone, icon: Icon, children }: { tone: 'warning' | 'info' | 'neutral' | 'error'; icon: LucideIcon; children: ReactNode }) {
  const cls = {
    warning: 'border-warning/35 bg-warning/[0.06] [&>svg]:text-warning',
    info: 'border-link/30 bg-link/[0.06] [&>svg]:text-link',
    neutral: 'border-border bg-raised/50 [&>svg]:text-t3',
    error: 'border-error/35 bg-error/[0.06] [&>svg]:text-error',
  }[tone]
  return (
    <div className={cn('flex gap-3 rounded-lg border p-3 text-body', cls)}>
      <Icon className="mt-0.5 size-4 flex-none" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

export function ActionBar({ children }: { children: ReactNode }) {
  return <footer className="sticky bottom-0 mt-auto flex flex-wrap items-center gap-2 border-t bg-canvas px-4 py-3 sm:px-6">{children}</footer>
}
