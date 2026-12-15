/*
 * Building blocks of the workspace dashboard: one glass card, KPI tile, pill, gauge and a
 * segmented progress bar. Colours come from the --dash-* tokens only.
 */
import { motion, useReducedMotion } from 'motion/react'
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/utils'
import type { Tone } from './model'
import { TONE_VAR } from './model'

export const glassCls = 'rounded-[var(--radius-card)] border border-[var(--dash-border)] bg-[var(--dash-glass)] text-[var(--dash-text)] shadow-[0_12px_40px_-16px_rgba(0,0,0,0.55)] backdrop-blur-[16px] backdrop-saturate-[1.4] transition-colors hover:border-[var(--dash-border-hover)]'

/** The one card surface of the dashboard. `title` names the region for screen readers. */
export function GlassCard({ title, sub, actions, index = 0, className, bodyClassName, children, ...rest }: {
  title?: string; sub?: ReactNode; actions?: ReactNode; index?: number; className?: string; bodyClassName?: string; children: ReactNode
} & Omit<HTMLAttributes<HTMLElement>, 'title'>) {
  const reduce = useReducedMotion()
  return (
    <motion.section aria-label={title} initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: 'easeOut', delay: index * 0.04 }} className={cn(glassCls, 'flex min-w-0 flex-col p-5', className)} {...(rest as object)}>
      {title && (
        <header className="mb-3.5 flex min-w-0 items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="m-0 truncate text-title font-semibold tracking-tight">{title}</h2>
            {sub && <p className="m-0 mt-0.5 truncate text-caption text-[var(--dash-muted)]">{sub}</p>}
          </div>
          {actions && <div className="flex flex-none items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={cn('flex min-h-0 flex-1 flex-col', bodyClassName)}>{children}</div>
    </motion.section>
  )
}

export function Pill({ tone, children, className, icon }: { tone?: Tone | 'neutral' | 'accent'; children: ReactNode; className?: string; icon?: ReactNode }) {
  const solid = tone === 'warning'
  const color = !tone || tone === 'neutral' || tone === 'idle' ? 'var(--dash-muted)' : tone === 'accent' ? 'var(--dash-accent)' : TONE_VAR[tone]
  return (
    <span className={cn('inline-flex h-5 max-w-full flex-none items-center gap-1 rounded-[var(--radius-pill)] px-2 text-micro font-medium whitespace-nowrap', className)}
      style={solid ? { background: 'var(--dash-warning)', color: 'var(--dash-on-warning)' }
        : { background: `color-mix(in oklab, ${color} 14%, transparent)`, color: tone && tone !== 'neutral' && tone !== 'idle' ? color : 'var(--dash-muted)', boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${color} 22%, transparent)` }}>
      {icon}{children}
    </span>
  )
}

/** Icon button in a card header (↗, toggles...). */
export function IconBtn({ label, onClick, children, pressed, disabled }: { label: string; onClick?: () => void; children: ReactNode; pressed?: boolean; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={pressed} onClick={onClick} disabled={disabled}
      className="grid size-7 place-items-center rounded-full border border-[var(--dash-border)] text-[var(--dash-muted)] transition-colors hover:border-[var(--dash-border-hover)] hover:text-[var(--dash-text)] focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] focus-visible:outline-none disabled:opacity-40 aria-pressed:bg-[var(--dash-tile)] aria-pressed:text-[var(--dash-text)] [&_svg]:size-3.5">
      {children}
    </button>
  )
}

export function StatTile({ label, icon, value, pill, tone, children }: { label: string; icon: ReactNode; value?: ReactNode; pill?: ReactNode; tone?: 'warning'; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col rounded-2xl border border-[var(--dash-border)] bg-[var(--dash-tile)] p-3.5">
      <div className="flex items-center justify-between gap-2 text-caption text-[var(--dash-muted)]"><span className="truncate">{label}</span><span className="flex-none [&_svg]:size-3.5">{icon}</span></div>
      {value !== undefined && (
        <div className="mt-2 flex items-end justify-between gap-2">
          <span className="text-[30px] leading-none font-semibold tracking-tight tabular-nums" style={{ color: tone ? 'var(--dash-warning-text)' : undefined }}>{value}</span>
          {pill}
        </div>
      )}
      {children}
    </div>
  )
}

/** Half-circle gauge. `value` null = no data: grey track only. */
export function Gauge({ value, label }: { value: number | null; label: string }) {
  const reduce = useReducedMotion()
  const len = Math.PI * 40
  const v = value ?? 0
  return (
    <div className="relative mx-auto w-full max-w-[150px]">
      <svg viewBox="0 0 100 56" className="w-full" aria-hidden>
        {Array.from({ length: 21 }, (_, i) => {
          const a = Math.PI * (1 - i / 20)
          return <line key={i} x1={50 + Math.cos(a) * 46} y1={50 - Math.sin(a) * 46} x2={50 + Math.cos(a) * 49} y2={50 - Math.sin(a) * 49} stroke="var(--dash-border-hover)" strokeWidth="0.8" />
        })}
        <path d="M10 50 A40 40 0 0 1 90 50" fill="none" stroke="var(--dash-ghost)" strokeWidth="7" strokeLinecap="round" />
        {value !== null && v > 0 && (
          <motion.path d="M10 50 A40 40 0 0 1 90 50" fill="none" stroke="var(--dash-accent)" strokeWidth="7" strokeLinecap="round" strokeDasharray={len}
            initial={{ strokeDashoffset: reduce ? len * (1 - v) : len }} animate={{ strokeDashoffset: len * (1 - v) }} transition={{ duration: 1, ease: 'easeOut' }} />
        )}
      </svg>
      <div className="absolute inset-x-0 bottom-0 text-center">
        <div className="text-xl leading-none font-semibold tabular-nums">{value === null ? '—' : `${Math.round(v * 100)}%`}</div>
        <div className="mt-0.5 text-micro text-[var(--dash-muted)]">{label}</div>
      </div>
    </div>
  )
}

export function SegmentedProgress({ steps, tone = 'accent' }: { steps: { label: string; done: boolean }[]; tone?: 'accent' | 'warning' }) {
  const done = steps.filter((s) => s.done).length
  const color = tone === 'warning' ? 'var(--dash-warning)' : 'var(--dash-accent)'
  return (
    <div>
      <div className="flex gap-1" role="img" aria-label={`${done} dari ${steps.length} langkah selesai`}>
        {steps.map((s) => (
          <span key={s.label} title={`${s.label}: ${s.done ? 'selesai' : 'belum'}`} className="h-1.5 flex-1 rounded-full" style={{ background: s.done ? color : 'var(--dash-ghost)' }} />
        ))}
      </div>
      <div className="mt-1.5 flex justify-between gap-1 text-micro text-[var(--dash-muted)]">
        {steps.map((s) => <span key={s.label} className={cn('flex-1 truncate', s.done && 'text-[var(--dash-text)]')}>{s.label}</span>)}
      </div>
    </div>
  )
}
