import { AlertTriangle, Database } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { JobListItem } from '@/api'
import { Tip } from '@/components/tip'
import { fmtTime } from '@/lib'
import { prefetchFlow } from '@/prefetch'
import { go } from '@/route'
import { cn } from '@/utils'
import { contours, edgePath, jobTone, placePins, TONE_VAR, toneText } from './model'

const CONTOURS = contours()

/** Generative "aerial map" backdrop: contours, dot grid, hub glow, vignette and grain. */
export function MapBackdrop({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)}>
      <div className="absolute inset-0 [background:radial-gradient(120%_90%_at_42%_42%,var(--dash-canvas-1),var(--dash-bg)_70%)]" />
      <svg className="absolute inset-0 size-full" viewBox="0 0 1000 620" preserveAspectRatio="xMidYMid slice">
        {CONTOURS.map((d, i) => <path key={i} d={d} fill="none" stroke="var(--dash-contour)" strokeWidth={i % 3 ? 1 : 1.6} vectorEffect="non-scaling-stroke" />)}
      </svg>
      <div className="absolute inset-0 [background-image:radial-gradient(var(--dash-dot)_1px,transparent_1.2px)] [background-size:24px_24px] [mask-image:radial-gradient(70%_70%_at_42%_42%,black,transparent)]" />
      <div className="absolute inset-0 [background:radial-gradient(130%_100%_at_50%_40%,transparent_55%,var(--dash-bg)_100%)]" />
      <div className="dash-grain absolute inset-0" />
    </div>
  )
}

function useSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ w: 860, h: 480 })
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => {
      const { width, height } = e.contentRect
      if (width && height) setSize({ w: width, h: height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, size] as const
}

export type HubStat = { label: string; value: number; tone?: 'warning' }

/** The stage: hub in the centre, one pin per project, curved edges into the hub. */
export function WorkspaceMap({ jobs, running, stats, className, children }: { jobs: JobListItem[]; running: Set<string>; stats: HubStat[]; className?: string; children?: ReactNode }) {
  const [ref, { w, h }] = useSize<HTMLDivElement>()
  const reduce = useReducedMotion()
  const ids = useMemo(() => jobs.map((j) => j.id), [jobs])
  const pos = useMemo(() => placePins(ids, w, h), [ids, w, h])
  const cx = w / 2
  const cy = h / 2
  return (
    <section ref={ref} aria-label="Peta workspace" className={cn('absolute', className)}>
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${w} ${h}`}>
        <circle cx={cx} cy={cy} r={Math.min(w, h) * 0.24} fill="none" stroke="var(--dash-border)" strokeDasharray="2 6" />
        <circle cx={cx} cy={cy} r={Math.min(w, h) * 0.42} fill="none" stroke="var(--dash-border)" strokeDasharray="2 6" />
        {jobs.map((j, i) => {
          const tone = jobTone(j, running.has(j.id))
          const d = edgePath(pos[i].x, pos[i].y, cx, cy)
          const live = tone === 'running'
          return (
            <g key={j.id}>
              <path d={d} fill="none" stroke={TONE_VAR[tone]} strokeOpacity={tone === 'idle' ? 0.35 : 0.55} strokeWidth={1.25} strokeDasharray={live ? '4 5' : undefined}
                className={cn(live && !reduce && 'animate-[mf-dash_0.8s_linear_infinite]')} />
              {live && !reduce && [0, 0.6, 1.2].map((b) => (
                <circle key={b} r="2.4" fill="var(--dash-accent)">
                  <animateMotion dur="1.8s" begin={`${b}s`} repeatCount="indefinite" path={d} />
                </circle>
              ))}
            </g>
          )
        })}
      </svg>

      <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: cx, top: cy }}>
        <div aria-hidden className="absolute top-1/2 left-1/2 size-56 -translate-x-1/2 -translate-y-1/2 rounded-full [background:radial-gradient(circle,color-mix(in_oklab,var(--dash-accent)_30%,transparent),transparent_65%)]" />
        <div className="relative grid size-14 place-items-center rounded-full md:size-[88px] border border-[color-mix(in_oklab,var(--dash-accent)_45%,transparent)] bg-[var(--dash-glass-strong)] backdrop-blur-md">
          <div className="grid size-10 place-items-center rounded-full border md:size-[60px] border-[color-mix(in_oklab,var(--dash-accent)_35%,transparent)] bg-[color-mix(in_oklab,var(--dash-accent)_16%,transparent)] text-[var(--dash-accent)]">
            <Database className="size-4 md:size-6" />
          </div>
        </div>
        <div className="absolute top-full left-1/2 mt-2 hidden -translate-x-1/2 rounded-[var(--radius-pill)] md:block border border-[var(--dash-border)] bg-[var(--dash-glass-strong)] px-3 py-1 text-caption font-medium whitespace-nowrap text-[var(--dash-text)] backdrop-blur-md">
          Workspace · {jobs.length} proyek
        </div>
        <ul className="absolute top-1/2 left-full m-0 ml-7 hidden -translate-y-1/2 list-none flex-col gap-1.5 p-0 md:flex" aria-label="Isi workspace">
          {stats.map((s) => (
            <li key={s.label} className="flex items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--dash-border)] bg-[var(--dash-glass)] py-1 pr-3 pl-2 text-caption whitespace-nowrap text-[var(--dash-muted)] backdrop-blur-md">
              <span className="size-1.5 rounded-full" style={{ background: s.tone ? 'var(--dash-warning)' : 'var(--dash-accent)' }} />
              {s.label}<span className="font-semibold text-[var(--dash-text)] tabular-nums">{s.value}</span>
            </li>
          ))}
        </ul>
      </div>

      {jobs.map((j, i) => {
        const tone = jobTone(j, running.has(j.id))
        const alert = tone === 'warning' || tone === 'error'
        const p = pos[i]
        const last = j.last_run
        const tip = (
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-caption">
            <span className="text-muted-foreground">Spec</span><span>{j.spec_version ? `v${j.spec_version}` : '-'}</span>
            <span className="text-muted-foreground">Sumber</span><span>{j.files?.length ? j.files.map((f) => f.filename).join(', ') : 'belum ada file'}</span>
            <span className="text-muted-foreground">Run terakhir</span><span>{last ? fmtTime(last.at) : 'belum pernah'}</span>
          </div>
        )
        return (
          <Tip key={j.id} content={tip} side="top">
            <motion.button type="button" aria-label={`Buka peta ${j.id}`} onClick={() => go(j.id)} onPointerEnter={prefetchFlow} onFocus={prefetchFlow}
              initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.15 + 0.05 * i, duration: 0.3, ease: 'easeOut' }}
              className={cn('group absolute z-10 flex -translate-y-1/2 items-center gap-2 rounded-[var(--radius-pill)] outline-none', p.flip ? '-translate-x-[calc(100%-7px)] flex-row-reverse' : '-translate-x-[7px]')}
              style={{ left: p.x, top: p.y }}>
              <span className="relative grid size-3.5 flex-none place-items-center">
                {(alert || tone === 'running') && <span className="dash-pulse absolute inset-0 rounded-full" style={{ background: TONE_VAR[tone] }} />}
                <span className="relative size-2.5 rounded-full ring-2 ring-[var(--dash-bg)]" style={{ background: TONE_VAR[tone] }} />
              </span>
              <span className={cn('flex items-center gap-1.5 rounded-[var(--radius-pill)] border px-2.5 py-1 text-caption whitespace-nowrap shadow-[0_6px_20px_-8px_rgba(0,0,0,0.6)] backdrop-blur-md transition-colors group-focus-visible:ring-2 group-focus-visible:ring-[var(--dash-accent)]',
                tone === 'warning' ? 'border-transparent' : 'border-[var(--dash-border)] bg-[var(--dash-glass-strong)] text-[var(--dash-text)] group-hover:border-[var(--dash-border-hover)]')}
                style={tone === 'warning' ? { background: 'var(--dash-warning)', color: 'var(--dash-on-warning)' } : undefined}>
                {alert && <AlertTriangle className="size-3" style={tone === 'error' ? { color: 'var(--dash-danger)' } : undefined} />}
                <span className={cn('font-mono font-semibold', w < 560 && 'max-w-[88px] truncate')}>{j.id}</span>
                <span className={cn(tone === 'warning' ? 'opacity-80' : 'text-[var(--dash-muted)]', w < 560 && 'sr-only')}>· {toneText(j, tone)}</span>
              </span>
            </motion.button>
          </Tip>
        )
      })}

      <div aria-hidden className="absolute bottom-0 left-0 hidden items-center gap-2 text-micro text-[var(--dash-muted)] md:flex">
        <span className="flex h-2 w-14 items-end border-x border-b border-[var(--dash-muted)]" />{jobs.length} proyek
      </div>
      {children}
    </section>
  )
}
