import {
  AlertTriangle, ArrowUpRight, Bell, Boxes, CheckCircle2, FileSpreadsheet, Gauge as GaugeIcon, History, LayoutGrid, Play, Plus, Settings, ShieldCheck, type LucideIcon,
} from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useState, type ReactNode } from 'react'
import type { JobListItem, Overview, OverviewDay } from '@/api'
import { ProjectSwitcher, ThemeToggle } from '@/components/nav'
import { Tip } from '@/components/tip'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { fmtDur, fmtRel, useNow } from '@/lib'
import { go } from '@/route'
import { cn } from '@/utils'
import { Gauge, GlassCard, IconBtn, Pill, SegmentedProgress, StatTile, glassCls } from './glass'
import { jobTone, lifecycle, PERIODS, scrollToId, TONE_LABEL, TONE_VAR, TONES } from './model'


function PeriodSelect({ days, onDays, label }: { days: number; onDays: (d: number) => void; label: string }) {
  return (
    <select aria-label={label} value={days} onChange={(e) => onDays(Number(e.target.value))}
      className="h-7 cursor-pointer rounded-full border border-[var(--dash-border)] bg-transparent px-2.5 text-caption text-[var(--dash-muted)] outline-none hover:border-[var(--dash-border-hover)] focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] [&>option]:bg-[var(--dash-bg)] [&>option]:text-[var(--dash-text)]">
      {PERIODS.map((d) => <option key={d} value={d}>{d} hari</option>)}
    </select>
  )
}

/* ---------------- header + rail ---------------- */

export function DashHeader({ user, model, pending, onNew, onBell }: { user?: string; model?: string; pending: number; onNew: () => void; onBell: () => void }) {
  return (
    <header className="absolute inset-x-0 top-0 z-30 flex h-16 items-center gap-3 px-4 md:px-5">
      <a href="#" className="flex flex-none items-center gap-2.5 text-[var(--dash-text)] no-underline hover:no-underline" aria-label="Moyung Flow, ke daftar proyek">
        <span className="grid size-9 place-items-center rounded-xl bg-[var(--dash-accent)] text-body font-bold text-[var(--dash-on-accent)] shadow-[0_0_24px_-6px_var(--dash-accent)]">M</span>
        <span className="hidden text-title font-semibold tracking-tight lg:inline">Moyung Flow</span>
      </a>
      <div className="ml-2 hidden w-full max-w-[380px] md:block"><ProjectSwitcher current="" search /></div>
      <div className="ml-auto flex flex-none items-center gap-1.5">
        <button type="button" onClick={onNew} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--dash-accent)] px-2.5 sm:px-3.5 text-body font-medium text-[var(--dash-on-accent)] transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--dash-bg)] focus-visible:outline-none">
          <Plus className="size-4" /><span className="max-sm:sr-only">Proyek baru</span>
        </button>
        <Tip content={pending ? `${pending} keputusan menunggu` : 'Tidak ada notifikasi'}>
          <button type="button" onClick={onBell} aria-label={pending ? `Notifikasi: ${pending} keputusan menunggu` : 'Notifikasi'} className={cn(glassCls, 'relative grid size-9 place-items-center rounded-full text-[var(--dash-muted)] hover:text-[var(--dash-text)]')}>
            <Bell className="size-4" />
            {pending > 0 && <span className="absolute top-2 right-2 size-2 rounded-full bg-[var(--dash-warning)] ring-2 ring-[var(--dash-bg)]" />}
          </button>
        </Tip>
        <ThemeToggle className={cn(glassCls, 'size-9 rounded-full text-[var(--dash-muted)]')} />
        {user && (
          <div className={cn(glassCls, 'ml-1 flex h-9 items-center gap-2 rounded-full py-1 pr-1 pl-1 lg:pr-3.5')}>
            <Tip content={`Masuk sebagai ${user}`}>
              <span tabIndex={0} role="img" aria-label={`Masuk sebagai ${user}`} className="grid size-7 place-items-center rounded-full bg-[color-mix(in_oklab,var(--dash-accent)_28%,transparent)] text-caption font-semibold text-[var(--dash-text)]">{user.slice(0, 1).toUpperCase()}</span>
            </Tip>
            <span className="hidden min-w-0 leading-tight lg:block">
              <span className="block max-w-32 truncate text-caption font-medium">{user}</span>
              <span className="block max-w-32 truncate text-micro text-[var(--dash-muted)]">{model ?? 'Workspace'}</span>
            </span>
          </div>
        )}
      </div>
    </header>
  )
}

type RailItem = { icon: LucideIcon; label: string; href?: string; target?: string; current?: boolean }

const RAIL: RailItem[] = [
  { icon: LayoutGrid, label: 'Overview', href: '#', current: true },
  { icon: Boxes, label: 'Daftar proyek', target: 'semua-proyek' },
  { icon: FileSpreadsheet, label: 'File sumber', target: 'semua-proyek' },
  { icon: History, label: 'Aktivitas run', target: 'aktivitas-run' },
  { icon: ShieldCheck, label: 'Keputusan', target: 'butuh-perhatian' },
  { icon: Settings, label: 'Pengaturan', href: '#/settings' },
]

export function Rail({ onTarget }: { onTarget: (id: string) => void }) {
  const item = 'grid size-11 place-items-center rounded-2xl text-[var(--dash-muted)] no-underline transition-colors hover:bg-[var(--dash-tile)] hover:text-[var(--dash-text)] hover:no-underline focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] focus-visible:outline-none aria-[current=page]:bg-[var(--dash-accent)] aria-[current=page]:text-[var(--dash-on-accent)] aria-[current=page]:shadow-[0_0_20px_-4px_var(--dash-accent)] [&_svg]:size-[18px]'
  return (
    <nav aria-label="Navigasi workspace" className={cn(glassCls, 'fixed inset-x-3 bottom-3 z-40 flex justify-around p-1.5 md:absolute md:inset-x-auto md:top-[84px] md:bottom-auto md:left-4 md:w-16 md:flex-col md:items-center md:gap-1.5 md:p-2.5')}>
      {RAIL.map((r) => {
        const Icon = r.icon
        const body = r.href
          ? <a href={r.href} className={item} aria-label={r.label} aria-current={r.current ? 'page' : undefined}><Icon /></a>
          : <button type="button" className={item} aria-label={r.label} onClick={() => onTarget(r.target!)}><Icon /></button>
        return <Tip key={r.label} content={r.label} side="right">{body}</Tip>
      })}
    </nav>
  )
}

/* ---------------- Ringkasan ---------------- */

export function SummaryPanel({ jobs, overview, days, onDays, user, className }: { jobs: JobListItem[]; overview?: Overview; days: number; onDays: (d: number) => void; user?: string; className?: string }) {
  const files = jobs.reduce((s, j) => s + (j.files?.length ?? 0), 0)
  const withFiles = jobs.filter((j) => j.files?.length).length
  const pending = jobs.reduce((s, j) => s + (j.decisions ?? 0), 0)
  const pendingJobs = jobs.filter((j) => j.decisions).length
  const ran = jobs.filter((j) => j.last_run).length
  const t = (overview?.days ?? []).reduce((a, d) => ({ ok: a.ok + d.ok, all: a.all + d.ok + d.partial + d.failed }), { ok: 0, all: 0 })
  const health = t.all ? t.ok / t.all : null
  const next = [...jobs].filter((j) => j.decisions).sort((a, b) => (b.decisions ?? 0) - (a.decisions ?? 0))[0]
  return (
    <GlassCard title="Ringkasan" index={0} className={className}
      actions={<><PeriodSelect days={days} onDays={onDays} label="Periode ringkasan" /><IconBtn label="Lihat semua proyek" onClick={() => scrollToId('semua-proyek')}><ArrowUpRight /></IconBtn></>}>
      <div className="grid grid-cols-2 gap-2.5">
        <StatTile label="Proyek" icon={<Boxes />} value={jobs.length} pill={<Pill tone={ran ? 'accent' : 'neutral'}>{ran} pernah run</Pill>} />
        <StatTile label="File sumber" icon={<FileSpreadsheet />} value={files} pill={<Pill tone={withFiles === jobs.length && jobs.length ? 'accent' : 'neutral'}>{withFiles}/{jobs.length} proyek</Pill>} />
        <StatTile label="Perlu keputusan" icon={<ShieldCheck />} value={pending} tone={pending ? 'warning' : undefined}
          pill={pending ? <Pill tone="warning" icon={<AlertTriangle className="size-3" />}>{pendingJobs} proyek</Pill> : <Pill tone="accent" icon={<CheckCircle2 className="size-3" />}>Beres</Pill>} />
        <StatTile label="Kesehatan run" icon={<GaugeIcon />}>
          <div className="mt-1"><Gauge value={health} label={health === null ? 'Belum ada run' : `${t.ok}/${t.all} run sukses`} /></div>
        </StatTile>
      </div>
      <NextDecision job={next} user={user} />
    </GlassCard>
  )
}

function NextDecision({ job, user }: { job?: JobListItem; user?: string }) {
  if (!job) {
    return (
      <div className="mt-2.5 rounded-2xl border border-dashed border-[var(--dash-border-hover)] p-3.5">
        <div className="flex items-center gap-2 text-caption text-[var(--dash-muted)]"><CheckCircle2 className="size-3.5 text-[var(--dash-accent)]" />Keputusan berikutnya</div>
        <div className="mt-1 text-body font-medium">Tidak ada yang menunggu</div>
        <div className="mt-2.5"><SegmentedProgress steps={lifecycle({ id: '', title: '' }).map((s) => ({ ...s, done: false }))} /></div>
      </div>
    )
  }
  const steps = lifecycle(job)
  const done = steps.filter((s) => s.done).length
  return (
    <button type="button" onClick={() => go(job.id, 'approvals')} className="mt-2.5 block w-full rounded-2xl border border-[var(--dash-border)] bg-[var(--dash-tile)] p-3.5 text-left transition-colors hover:border-[var(--dash-border-hover)] focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] focus-visible:outline-none">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-caption text-[var(--dash-muted)]">Keputusan berikutnya</div>
          <div className="mt-0.5 truncate text-body font-semibold"><span className="font-mono">{job.id}</span> · {job.decisions} keputusan menunggu</div>
        </div>
        {user && <span className="flex flex-none items-center gap-1.5 text-caption text-[var(--dash-muted)]"><span aria-hidden className="grid size-6 place-items-center rounded-full bg-[color-mix(in_oklab,var(--dash-accent)_28%,transparent)] text-micro font-semibold text-[var(--dash-text)]">{user.slice(0, 1).toUpperCase()}</span><span className="hidden xl:inline">{user}</span></span>}
      </div>
      <div className="mt-3 flex items-center gap-3">
        <div className="min-w-0 flex-1"><SegmentedProgress steps={steps} tone="warning" /></div>
        <span className="self-start text-caption font-semibold tabular-nums">{Math.round((done / steps.length) * 100)}%</span>
      </div>
    </button>
  )
}

/* ---------------- Komposisi status ---------------- */

export function StatusRings({ jobs, running, className }: { jobs: JobListItem[]; running: Set<string>; className?: string }) {
  const reduce = useReducedMotion()
  const counts = TONES.map((tone) => ({ tone, n: jobs.filter((j) => jobTone(j, running.has(j.id)) === tone).length }))
  const total = jobs.length
  return (
    <GlassCard title="Komposisi status" sub="Kondisi tiap proyek sekarang" index={1} className={className}>
      <div className="flex flex-1 items-center gap-4">
        <div className="relative size-[156px] flex-none">
          <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden>
            {counts.map((c, i) => {
              const r = 56 - i * 7
              const C = 2 * Math.PI * r
              const frac = total ? c.n / total : 0
              return (
                <g key={c.tone}>
                  <circle cx="60" cy="60" r={r} fill="none" stroke="var(--dash-ghost)" strokeWidth="4.5" />
                  {frac > 0 && <motion.circle cx="60" cy="60" r={r} fill="none" stroke={TONE_VAR[c.tone]} strokeOpacity={c.tone === 'running' ? 0.6 : 1} strokeWidth="4.5" strokeLinecap="round" strokeDasharray={C}
                    initial={{ strokeDashoffset: reduce ? C * (1 - frac) : C }} animate={{ strokeDashoffset: C * (1 - frac) }} transition={{ duration: 0.9, delay: i * 0.06, ease: 'easeOut' }} />}
                </g>
              )
            })}
          </svg>
          <div className="absolute inset-0 grid place-content-center text-center">
            <div className="text-xl leading-none font-semibold tabular-nums">{total}</div>
            <div className="mt-0.5 text-micro text-[var(--dash-muted)]">proyek</div>
          </div>
        </div>
        <ul className="m-0 flex min-w-0 flex-1 list-none flex-col gap-1 p-0">
          {counts.map((c) => (
            <li key={c.tone} className={cn('flex items-center gap-2 text-caption', !c.n && 'opacity-45')}>
              <span className="size-2 flex-none rounded-full" style={{ background: TONE_VAR[c.tone], opacity: c.tone === 'running' ? 0.6 : 1 }} />
              <span className="min-w-0 flex-1 truncate text-[var(--dash-muted)]">{TONE_LABEL[c.tone]}</span>
              <span className="text-body font-semibold tabular-nums">{total ? Math.round((c.n / total) * 100) : 0}%</span>
            </li>
          ))}
        </ul>
      </div>
    </GlassCard>
  )
}

/* ---------------- Aktivitas run ---------------- */

const dayNum = (d: string) => Number(d.slice(8, 10))
const dayLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' })

export function RunActivity({ days: list, period, onPeriod, onRun, latestJob, className }: {
  days?: OverviewDay[]; period: number; onPeriod: (d: number) => void; onRun: () => void; latestJob?: string; className?: string
}) {
  const reduce = useReducedMotion()
  const [total, setTotal] = useState(false)
  const rows = list ?? []
  const max = Math.max(1, ...rows.map((d) => d.ok + d.partial + d.failed))
  const sum = rows.reduce((s, d) => s + d.ok + d.partial + d.failed, 0)
  const step = rows.length > 16 ? 3 : 1
  return (
    <GlassCard id="aktivitas-run" tabIndex={-1} title="Aktivitas run" sub={`${sum} run dalam ${rows.length || period} hari terakhir`} index={2} className={cn('outline-none', className)}
      actions={<>
        <PeriodSelect days={period} onDays={onPeriod} label="Periode aktivitas" />
        <IconBtn label="Tampilkan total saja" pressed={total} onClick={() => setTotal((v) => !v)}><History /></IconBtn>
        <IconBtn label="Buka run terbaru" disabled={!latestJob} onClick={() => latestJob && go(latestJob, 'runs')}><ArrowUpRight /></IconBtn>
      </>}>
      <div className="relative flex min-h-[120px] flex-1 items-stretch gap-1">
        {rows.map((d, i) => {
          const n = d.ok + d.partial + d.failed
          const today = i === rows.length - 1
          return (
            <div key={d.date} className="flex min-w-0 flex-1 flex-col items-center gap-1.5" title={`${dayLabel(d.date)}: ${d.ok} sukses, ${d.partial} sebagian, ${d.failed} gagal`}>
              <div className={cn('relative w-full max-w-6 flex-1 overflow-hidden rounded-lg bg-[var(--dash-ghost)]', today && 'ring-1 ring-[color-mix(in_oklab,var(--dash-accent)_55%,transparent)]')}>
                {n > 0 && (
                  <motion.div className="absolute inset-x-0 bottom-0 flex flex-col-reverse overflow-hidden rounded-lg" initial={reduce ? false : { height: 0 }} animate={{ height: `${(n / max) * 100}%` }} transition={{ delay: i * 0.025, duration: 0.5, ease: 'easeOut' }}>
                    {total ? <div className="flex-1 bg-[var(--dash-accent)]" />
                      : (['ok', 'partial', 'failed'] as const).map((k) => d[k] ? <div key={k} style={{ flex: d[k], background: k === 'ok' ? 'var(--dash-accent)' : k === 'partial' ? 'var(--dash-warning)' : 'var(--dash-danger)' }} /> : null)}
                  </motion.div>
                )}
              </div>
              <span className={cn('text-micro tabular-nums text-[var(--dash-muted)]', (i % step || (i % 2 && rows.length > 10)) && !today && 'max-md:invisible', i % step && !today && 'invisible', today && 'font-semibold text-[var(--dash-text)]')}>{dayNum(d.date)}</span>
            </div>
          )
        })}
        {!sum && (
          <div className="absolute inset-x-0 top-1/2 flex -translate-y-[60%] flex-col items-center gap-2 text-center">
            <span className="rounded-[var(--radius-pill)] bg-[var(--dash-glass-strong)] px-3 py-1 text-caption text-[var(--dash-muted)] backdrop-blur">Belum ada run dalam {rows.length || period} hari</span>
            <button type="button" onClick={onRun} className="inline-flex h-7 items-center gap-1.5 rounded-full bg-[var(--dash-accent)] px-3 text-caption font-medium text-[var(--dash-on-accent)] hover:opacity-90 focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--dash-bg)] focus-visible:outline-none"><Play className="size-3" />Jalankan run</button>
          </div>
        )}
      </div>
      <div className="mt-2.5 flex gap-4 text-micro text-[var(--dash-muted)]">
        {([['var(--dash-accent)', 'Sukses'], ['var(--dash-warning)', 'Sebagian'], ['var(--dash-danger)', 'Gagal']] as const).map(([c, l]) => (
          <span key={l} className="flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: c }} />{l}</span>
        ))}
      </div>
    </GlassCard>
  )
}

/* ---------------- Butuh perhatian | Run terbaru ---------------- */

function FeedItem({ avatar, tone, name, line, when, onClick }: { avatar: string; tone: string; name: string; line: ReactNode; when?: string; onClick: () => void }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors hover:bg-[var(--dash-tile)] focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] focus-visible:outline-none">
        <span className="relative grid size-8 flex-none place-items-center rounded-full bg-[var(--dash-tile)] text-caption font-semibold ring-1 ring-[var(--dash-border)]">
          {avatar}<span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-[var(--dash-bg)]" style={{ background: tone }} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-caption font-semibold text-[var(--dash-text)]">{name}</span>
          <span className="block truncate text-caption text-[var(--dash-muted)]">{line}</span>
        </span>
        {when && <span className="flex-none text-micro text-[var(--dash-muted)] tabular-nums">{when}</span>}
      </button>
    </li>
  )
}

function FeedEmpty({ icon: Icon, title, action }: { icon: LucideIcon; title: string; action: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--dash-border-hover)] p-4 text-center">
      <span className="grid size-9 place-items-center rounded-full bg-[color-mix(in_oklab,var(--dash-accent)_16%,transparent)] text-[var(--dash-accent)]"><Icon className="size-4" /></span>
      <span className="text-caption text-[var(--dash-muted)]">{title}</span>
      {action}
    </div>
  )
}

const linkBtn = 'text-caption text-[var(--dash-accent)] hover:underline focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] focus-visible:outline-none rounded'

export function AttentionFeed({ jobs, running, overview, tab, onTab, className }: {
  jobs: JobListItem[]; running: Set<string>; overview?: Overview; tab: string; onTab: (t: string) => void; className?: string
}) {
  const now = useNow()
  const items = jobs.filter((j) => running.has(j.id) || j.decisions || j.error || j.last_run?.status === 'failed')
  const recent = overview?.recent ?? []
  const what = (j: JobListItem) => {
    const tone = jobTone(j, running.has(j.id))
    if (tone === 'running') return 'Run sedang berjalan'
    if (j.error) return 'Gagal dimuat'
    if (tone === 'error') return 'Run terakhir gagal'
    return `${j.decisions} keputusan menunggu persetujuan`
  }
  return (
    <GlassCard id="butuh-perhatian" tabIndex={-1} title="Butuh perhatian" sub={`${running.size} berjalan · ${items.length} perlu tindakan`} index={3} className={cn('outline-none', className)}
      actions={<button type="button" className={linkBtn} onClick={() => scrollToId('semua-proyek')}>Lihat semua</button>}>
      <Tabs value={tab} onValueChange={onTab} className="min-h-0 flex-1 gap-2">
        <TabsList className="h-8 w-full rounded-full bg-[var(--dash-tile)] p-0.5">
          <TabsTrigger value="perhatian" className="h-7 flex-1 rounded-full text-caption data-[state=active]:bg-[var(--dash-glass-strong)] data-[state=active]:text-[var(--dash-text)]">Perhatian{items.length ? ` (${items.length})` : ''}</TabsTrigger>
          <TabsTrigger value="run" className="h-7 flex-1 rounded-full text-caption data-[state=active]:bg-[var(--dash-glass-strong)] data-[state=active]:text-[var(--dash-text)]">Run terbaru</TabsTrigger>
        </TabsList>
        <TabsContent value="perhatian" className="flex min-h-0 flex-1 flex-col overflow-auto">
          {items.length ? (
            <ul className="m-0 flex list-none flex-col p-0">
              {items.slice(0, 5).map((j) => {
                const tone = jobTone(j, running.has(j.id))
                return <FeedItem key={j.id} avatar={j.id.slice(0, 1).toUpperCase()} tone={TONE_VAR[tone]} name={j.id} line={what(j)} when={fmtRel(j.last_run?.at, now)} onClick={() => go(j.id, tone === 'warning' ? 'approvals' : 'flow')} />
              })}
            </ul>
          ) : <FeedEmpty icon={CheckCircle2} title="Semua proyek tenang" action={<button type="button" className={linkBtn} onClick={() => onTab('run')}>Lihat run terbaru</button>} />}
        </TabsContent>
        <TabsContent value="run" className="flex min-h-0 flex-1 flex-col overflow-auto" aria-label="Run terbaru">
          {recent.length ? (
            <ul className="m-0 flex list-none flex-col p-0">
              {recent.slice(0, 5).map((r) => (
                <FeedItem key={`${r.job_id}-${r.at}`} avatar={r.job_id.slice(0, 1).toUpperCase()} name={r.job_id}
                  tone={r.status === 'ok' ? 'var(--dash-accent)' : r.status === 'partial' ? 'var(--dash-warning)' : 'var(--dash-danger)'}
                  line={`${r.status === 'ok' ? 'Sukses' : r.status === 'partial' ? 'Sebagian' : 'Gagal'} · ${fmtDur(r.seconds)} · ${r.title}`} when={fmtRel(r.at, now)} onClick={() => go(r.job_id, 'runs')} />
              ))}
            </ul>
          ) : <FeedEmpty icon={History} title="Belum ada run" action={<button type="button" className={linkBtn} onClick={() => scrollToId('semua-proyek')}>Buka proyek untuk menjalankan</button>} />}
        </TabsContent>
      </Tabs>
    </GlassCard>
  )
}

