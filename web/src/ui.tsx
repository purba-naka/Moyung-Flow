import { CircleAlert, RotateCw, X, type LucideIcon } from 'lucide-react'
import { Tip } from '@/components/tip'
import { Component, useEffect, useState, type ReactNode } from 'react'
import { setToastSink, type ToastMsg } from './lib'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs as TabsRoot, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { cn } from '@/utils'
import { OVERLINE, SIDE_WIDTH } from './uiStyle'
import { AnimatedValue } from '@/components/fx'

/* Shared app building blocks (Tailwind + shadcn). Pages should compose these instead of legacy CSS classes. */

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown }
  static getDerivedStateFromError(error: unknown) { return { error } }
  render() {
    return this.state.error
      ? <ErrorBox error={this.state.error} onRetry={() => this.setState({ error: null })} />
      : this.props.children
  }
}

const STATUS_TONE: Record<string, string> = {
  ok: 'text-success', partial: 'text-warning', waiting: 'text-warning', failed: 'text-error', blocked: 'text-error',
  running: 'text-link', idle: 'text-t3', agent: 'text-agent',
}
const STATUS_LABEL: Record<string, string> = { idle: 'belum dijalankan', blocked: 'ditahan', waiting: 'menunggu' }

/** Coloured dot + label. Colour is never the only signal: the label always says the state. */
export function Status({ s, children, className }: { s: string; children?: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap', STATUS_TONE[s] ?? 'text-t2', className)}>
      <span className="size-2 flex-none rounded-full bg-current" aria-hidden />
      {children ?? STATUS_LABEL[s] ?? s}
    </span>
  )
}

export function Meta({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-xs text-t3">{k}</dt>
          <dd className="m-0 font-mono text-xs break-words text-t1">{v}</dd>
        </div>
      ))}
    </dl>
  )
}

export function Empty({ title, children, action, icon: Icon, center }: { title: string; children?: ReactNode; action?: ReactNode; icon?: LucideIcon; center?: boolean }) {
  return (
    <div className={cn('flex max-w-md flex-col gap-1.5 px-6 py-10 duration-500 animate-in fade-in slide-in-from-bottom-2', center && 'mx-auto items-center text-center')}>
      {Icon && (
        <span className="relative mb-3 grid size-14 place-items-center">
          <span className="absolute inset-0 rounded-2xl bg-gradient-to-br from-[var(--glow-1)]/30 via-[var(--glow-2)]/20 to-[var(--glow-3)]/30 blur-md" aria-hidden />
          <span className="empty-float relative grid size-12 place-items-center rounded-2xl border bg-surface text-t2 shadow-[var(--shadow-card)]"><Icon className="size-5" /></span>
        </span>
      )}
      <div className="text-title font-semibold text-t1">{title}</div>
      {children && <p className="m-0 mb-2 text-body text-t2">{children}</p>}
      {action}
    </div>
  )
}

export function Loading({ lines = 3 }: { lines?: number }) {
  return (
    <div className="min-w-0 flex-1 px-6 py-4" role="status" aria-busy="true">
      <span className="sr-only">Memuat…</span>
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} className="shimmer my-3 h-3 rounded-full bg-raised" style={{ width: `${70 - i * 12}%` }} />)}
    </div>
  )
}

export function ErrorBox({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="px-6 py-4">
      <Callout tone="error" icon={CircleAlert} role="alert">
        <div className="font-semibold text-error">Gagal memuat</div>
        <pre className="m-0 mt-1.5 font-mono text-xs whitespace-pre-wrap text-t1">{String((error as Error)?.message ?? error)}</pre>
        {onRetry && <Button variant="outline" size="md" className="mt-3" onClick={onRetry}><RotateCw />Coba lagi</Button>}
      </Callout>
    </div>
  )
}

/** Underline tabs (Radix: arrow keys, Home/End, roving focus). Content is rendered by the caller. */
/** `page` aligns the tab row with a PageHeader above it (same inset, no gap). */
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

export function Toaster() {
  const [msg, setMsg] = useState<ToastMsg | null>(null)
  useEffect(() => { setToastSink(setMsg); return () => setToastSink(null) }, [])
  // Live regions stay mounted so screen readers announce text inserted into them; the region
  // itself is the positioned box, so it is visible (non-zero) exactly when it holds a message.
  const region = 'fixed bottom-4 left-1/2 z-50 w-max max-w-[min(720px,90vw)] -translate-x-1/2'
  return (
    <>
      <div role="alert" aria-atomic="true" className={region}>
        {msg?.error && (
          <div className="flex max-h-[40vh] items-start gap-3 overflow-auto rounded-xl border border-error/60 bg-surface p-3 shadow-[var(--shadow-pop)] duration-300 animate-in fade-in slide-in-from-bottom-3">
            <CircleAlert className="mt-0.5 size-4 text-error" />
            <pre className="m-0 flex-1 font-mono text-xs whitespace-pre-wrap text-error">{msg.text}</pre>
            <Button variant="ghost" size="icon-xs" className="text-t2" onClick={() => setMsg(null)} aria-label="Tutup pesan"><X /></Button>
          </div>
        )}
      </div>
      <div role="status" aria-atomic="true" className={region}>
        {msg && !msg.error && (
          <div className="rounded-full bg-t1 px-4 py-2 text-xs font-medium text-canvas shadow-[var(--shadow-pop)] duration-300 animate-in fade-in slide-in-from-bottom-3 zoom-in-95">{msg.text}</div>
        )}
      </div>
    </>
  )
}

export function Metric({ v, l, warn, err, mono }: { v: string; l: string; warn?: boolean; err?: boolean; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <div className={cn('text-base leading-tight font-semibold text-t1', warn && 'text-warning', err && 'text-error', mono && 'font-mono text-sm')}>{v}</div>
      <div className="mt-0.5 text-xs text-t3">{l}</div>
    </div>
  )
}

/** Horizontal row of Metric tiles under a page header. */
export function Metrics({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-wrap gap-x-10 gap-y-3 border-b px-6 py-4', className)}>{children}</div>
}

export function PageHeader({ title, kicker, description, actions, children, className }: {
  title: ReactNode; kicker?: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string
}) {
  return (
    <header className={cn('page-glow relative flex items-start gap-4 border-b px-6 pt-6 pb-5', className)}>
      <div className="min-w-0 flex-1 duration-400 animate-in fade-in slide-in-from-bottom-1">
        {kicker && <div className="mb-1.5 font-mono text-xs text-t3">{kicker}</div>}
        <h1 className="m-0 text-xl leading-tight font-semibold tracking-tight text-t1">{title}</h1>
        {description && <p className="m-0 mt-1 text-body text-t3">{description}</p>}
        {children}
      </div>
      {actions && <div className="flex flex-none items-center gap-2">{actions}</div>}
    </header>
  )
}

/** Titled block inside a page or side panel. */
export function Section({ title, actions, children, className, bordered = true }: {
  title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bordered?: boolean
}) {
  return (
    <section className={cn('px-4 py-4', bordered && 'border-b', className)}>
      {(title || actions) && (
        <div className="mb-2.5 flex items-center gap-2">
          {title && <h2 className={OVERLINE}>{title}</h2>}
          {actions && <div className="ml-auto flex items-center gap-1.5">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

/** Title row of a side panel: same height, type and count style everywhere. */
export function PanelHeader({ title, subtitle, count, actions, className }: {
  title: ReactNode; subtitle?: ReactNode; count?: ReactNode; actions?: ReactNode; className?: string
}) {
  return (
    <div className={cn('flex min-h-12 flex-none items-center gap-2 border-b px-4 py-2.5', className)}>
      <div className="min-w-0 flex-1">
        <h2 className="m-0 truncate text-sm font-semibold text-t1">{title}</h2>
        {subtitle && <div className="truncate font-mono text-caption text-t3">{subtitle}</div>}
      </div>
      {count != null && <span className="font-mono text-xs text-t3 tabular-nums">{count}</span>}
      {actions}
    </div>
  )
}

/** Fixed-width side column. `side="right"` puts the border on the left. */
export function SidePanel({ width = 'md', side = 'left', className, children, ...rest }: {
  width?: 'sm' | 'md' | 'lg'; side?: 'left' | 'right'; className?: string; children: ReactNode
} & React.HTMLAttributes<HTMLElement>) {
  const w = SIDE_WIDTH[width]
  return (
    <aside className={cn('flex flex-none flex-col overflow-auto bg-surface', w, side === 'left' ? 'border-r' : 'border-l', className)} {...rest}>
      {children}
    </aside>
  )
}

export function Field({ label, hint, error, children, className, htmlFor }: {
  label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string; htmlFor?: string
}) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-xs font-medium text-t2">{label}</label>
      {children}
      {error ? <span className="text-xs text-error" role="alert">{error}</span> : hint ? <span className="text-xs text-t3">{hint}</span> : null}
    </div>
  )
}

export function Callout({ tone = 'neutral', icon: Icon, children, className, ...rest }: {
  tone?: 'neutral' | 'info' | 'success' | 'warning' | 'error' | 'agent'; icon?: LucideIcon; children: ReactNode; className?: string
} & React.HTMLAttributes<HTMLDivElement>) {
  const cls = {
    neutral: 'border-border bg-raised/50 [&>svg]:text-t3',
    info: 'border-link/30 bg-link/[0.06] [&>svg]:text-link',
    success: 'border-success/35 bg-success/[0.06] [&>svg]:text-success',
    warning: 'border-warning/35 bg-warning/[0.06] [&>svg]:text-warning',
    error: 'border-error/35 bg-error/[0.06] [&>svg]:text-error',
    agent: 'border-agent/35 bg-agent/[0.07] [&>svg]:text-agent',
  }[tone]
  return (
    <div className={cn('flex gap-3 rounded-lg border p-3 text-body', cls, className)} {...rest}>
      {Icon && <Icon className="mt-0.5 size-4 flex-none" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/** Native select styled like shadcn Input (native keeps keyboard/a11y and works in dense forms). */
export function NativeSelect({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        'h-8 w-full rounded-control border border-input bg-canvas px-2 text-body text-t1 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40',
        className,
      )}
      {...props}
    />
  )
}

/* ---------- KPI strip (Eksekusi, Otomasi) ---------- */

type Tone = 'neutral' | 'success' | 'warning' | 'error'
const TONE_TEXT: Record<Tone, string> = { neutral: 'text-t1', success: 'text-success', warning: 'text-warning', error: 'text-error' }
const TONE_BG: Record<Tone, string> = { neutral: 'bg-raised', success: 'bg-success/12', warning: 'bg-warning/12', error: 'bg-error/12' }
const TONE_ICON: Record<Tone, string> = { neutral: 'text-t3', success: 'text-success/80', warning: 'text-warning', error: 'text-error' }

export function Kpi({ icon: Icon, value, label, tone = 'neutral', hint, mono = true, onClick, expanded }: {
  icon: LucideIcon; value: string; label: string; tone?: Tone; hint?: string; mono?: boolean
  /** Makes the cell a button (the cell opens detail somewhere else on the page). */
  onClick?: () => void; expanded?: boolean
}) {
  const inner = (
    <>
      <span className={cn('grid size-9 flex-none place-items-center rounded-lg', TONE_BG[tone])}><Icon className={cn('size-4', TONE_ICON[tone])} /></span>
      <div className="min-w-0">
        <AnimatedValue value={value} className={cn('block text-xl leading-tight font-semibold tracking-tight tabular-nums', mono && 'font-mono', TONE_TEXT[tone])} />
        <div className="mt-0.5 text-xs leading-snug text-t3">{label}</div>
      </div>
    </>
  )
  const body = onClick ? (
    <button type="button" onClick={onClick} aria-expanded={expanded} className="spotlight relative flex h-full w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl border bg-surface px-4 py-3.5 text-left shadow-[var(--shadow-card)] transition-all hover:-translate-y-px hover:border-border-strong aria-expanded:border-link/50 aria-expanded:ring-2 aria-expanded:ring-link/15">
      {inner}
    </button>
  ) : (
    <div className="flex h-full min-w-0 items-center gap-3 rounded-xl border bg-surface px-4 py-3.5 shadow-[var(--shadow-card)]" tabIndex={hint ? 0 : undefined}>{inner}</div>
  )
  return hint ? <Tip content={hint}>{body}</Tip> : body
}

/** One bordered strip of KPI cells split by thin dividers. `cols` = number of Kpi children. */
export function KpiStrip({ children, cols = 5, className }: { children: ReactNode; cols?: 3 | 4 | 5; className?: string }) {
  void cols
  // Auto-fit: as many columns as fit at >=168px each, so labels never collapse at narrow panel widths.
  return <div className={cn('mx-4 mt-5 grid grid-cols-[repeat(auto-fit,minmax(168px,1fr))] gap-3 sm:mx-6', className)}>{children}</div>
}
