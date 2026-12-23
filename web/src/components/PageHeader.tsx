import type { ReactNode } from 'react'
import { cn } from '@/utils'

export function PageHeader({ title, kicker, description, actions, children, className }: {
  title: ReactNode; kicker?: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string
}) {
  return (
    <header className={cn('relative flex items-start gap-4 border-b max-md:flex-col max-md:items-stretch max-md:gap-3 px-6 pt-6 pb-5', className)}>
      <div className="min-w-0 flex-1 duration-400 animate-in fade-in slide-in-from-bottom-1">
        {kicker && <div className="mb-1.5 tabular-nums text-xs text-t3">{kicker}</div>}
        <h1 className="m-0 text-xl leading-tight font-semibold tracking-tight text-t1">{title}</h1>
        {description && <p className="m-0 mt-1 text-body text-t3">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-none items-center gap-2 max-md:flex-wrap">{actions}</div>}
    </header>
  )
}
