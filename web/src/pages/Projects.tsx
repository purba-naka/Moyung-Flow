import { prefetchFlow } from '../prefetch'
import { useMemo, useState, type FormEvent } from 'react'
import { api, type JobListItem } from '../api'
import { go } from '../route'
import { AlertTriangle, ArrowRight, FolderOpen, Plus } from 'lucide-react'
import { motion } from 'motion/react'
import { BlurText, Stagger, staggerItem } from '@/components/fx'
import { AttentionFeed, DashHeader, Rail, RunActivity, StatusRings, SummaryPanel } from '@/components/projects/Dashboard'
import { GlassCard, Pill, glassCls } from '@/components/projects/glass'
import { jobTone, scrollToId, toneText } from '@/components/projects/model'
import { MapBackdrop, WorkspaceMap } from '@/components/projects/WorkspaceMap'
import { cn } from '@/utils'
import { Empty, ErrorBox, Field, Loading, Status } from '../ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Table, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtDur, fmtTime, toast, useAction, useAsync } from '../lib'
import { summaryLevel } from '../runModel'
import { RunStatusBadge } from '@/components/runs/RunStatus'

export function ProjectsPage({ user, model }: { user?: string; model?: string } = {}) {
  const list = useAsync(() => api.jobs(), [])
  const [days, setDays] = useState(14)
  const ov = useAsync(() => api.overview(days).catch(() => undefined), [days])
  const [creating, setCreating] = useState(false)
  const [feedTab, setFeedTab] = useState('perhatian')
  const jobs = useMemo(() => list.data ?? [], [list.data])
  const running = useMemo(() => new Set(ov.data?.running ?? []), [ov.data])
  const pending = jobs.reduce((s, j) => s + (j.decisions ?? 0), 0)
  const stats = [
    { label: 'File sumber', value: jobs.reduce((s, j) => s + (j.files?.length ?? 0), 0) },
    { label: 'Spec', value: jobs.filter((j) => j.spec_version).length },
    { label: 'Run', value: (ov.data?.days ?? []).reduce((s, d) => s + d.ok + d.partial + d.failed, 0) },
    { label: 'Keputusan', value: pending, tone: pending ? 'warning' as const : undefined },
  ]
  const runTarget = jobs.find((j) => j.spec_version && !j.error) ?? jobs.find((j) => !j.error)
  const onRun = () => (runTarget ? go(runTarget.id, 'flow') : setCreating(true))
  const attention = () => { setFeedTab('perhatian'); scrollToId('butuh-perhatian') }

  return (
    <TooltipProvider delayDuration={300}>
    <div className="flex min-h-0 flex-1 flex-col overflow-auto bg-[var(--dash-bg)] pb-24 text-[var(--dash-text)] md:pb-0">
      <div className="relative m-2 flex-none rounded-[var(--radius-frame)] border border-[var(--dash-border)] bg-[var(--dash-bg)] md:m-4">
        <div className="relative xl:h-[clamp(760px,calc(100vh-34px),940px)]">
          <div className="relative h-[280px] overflow-hidden rounded-t-[var(--radius-frame)] md:h-[480px] xl:absolute xl:inset-0 xl:h-auto xl:rounded-[var(--radius-frame)]">
            <MapBackdrop />
            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-b from-transparent to-[var(--dash-bg)] xl:h-[320px]" />
            <WorkspaceMap jobs={jobs} running={running} stats={stats} className="inset-x-6 top-[72px] bottom-6 md:top-[150px] md:right-8 md:left-28 xl:top-[110px] xl:right-[450px] xl:bottom-[300px] xl:left-32" />
          </div>
          <DashHeader user={user} model={model} pending={pending} onNew={() => setCreating(true)} onBell={attention} />
          <Rail onTarget={(id) => (id === 'butuh-perhatian' ? attention() : scrollToId(id))} />
          <div className="relative z-10 px-4 pt-4 md:absolute md:top-[80px] md:left-28 md:p-0">
            <div className="text-caption font-medium tracking-wide text-[var(--dash-muted)] uppercase">Workspace</div>
            <h1 className="m-0 text-[28px] leading-tight font-semibold tracking-tight"><BlurText text="Proyek" /></h1>
            <p className="m-0 mt-0.5 text-body text-[var(--dash-muted)]">{list.data ? `${list.data.length} proyek di workspace` : '\u00a0'}</p>
          </div>
          {creating && (
            <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2, ease: 'easeOut' }}
              className={cn(glassCls, 'z-40 mx-4 mt-4 bg-[var(--dash-glass-strong)] md:absolute md:top-[72px] md:left-1/2 md:mx-0 md:mt-0 md:-translate-x-1/2')}>
              <NewProject onDone={(id) => { setCreating(false); if (id) go(id) }} />
            </motion.div>
          )}
          <div className="grid gap-4 p-4 md:grid-cols-2 md:p-5 xl:contents">
            <div className="contents xl:absolute xl:top-[76px] xl:right-5 xl:bottom-5 xl:z-20 xl:flex xl:w-[410px] xl:flex-col xl:gap-3">
              <SummaryPanel jobs={jobs} overview={ov.data} days={days} onDays={setDays} user={user} className="order-1 xl:flex-none" />
              <AttentionFeed jobs={jobs} running={running} overview={ov.data} tab={feedTab} onTab={setFeedTab} className="order-4 min-h-[260px] xl:min-h-0 xl:flex-1" />
            </div>
            <StatusRings jobs={jobs} running={running} className="order-2 xl:absolute xl:bottom-5 xl:left-5 xl:z-20 xl:h-[260px] xl:w-[380px]" />
            <RunActivity days={ov.data?.days} period={days} onPeriod={setDays} onRun={onRun} latestJob={ov.data?.recent[0]?.job_id}
              className="order-3 min-h-[260px] xl:absolute xl:right-[443px] xl:bottom-5 xl:left-[413px] xl:z-20 xl:h-[260px]" />
          </div>
        </div>
        <div className="p-4 pt-0 md:p-5 md:pt-2">
          <GlassCard id="semua-proyek" tabIndex={-1} title="Semua proyek" sub="Klik baris untuk membuka alur proyek" index={4} className="p-0 outline-none [&>header]:px-5 [&>header]:pt-5" bodyClassName="overflow-x-auto">
            {list.loading && !list.data ? <Loading /> : list.error ? <div className="p-4"><ErrorBox error={list.error} onRetry={list.reload} /></div>
              : !list.data?.length ? (
                <Empty title="Belum ada proyek" icon={FolderOpen} center action={<Button size="md" onClick={() => setCreating(true)}><Plus className="size-4" />Proyek baru</Button>}>
                  Satu proyek = satu job moyung: file sumber, spec pipeline, run, dan approval.
                </Empty>
              ) : <ProjectTable jobs={list.data} running={running} />}
          </GlassCard>
        </div>
      </div>
    </div>
    </TooltipProvider>
  )
}

const th = 'h-9 text-micro font-medium tracking-wider text-[var(--dash-muted)] uppercase'

function ProjectTable({ jobs, running }: { jobs: JobListItem[]; running: Set<string> }) {
  return (
    <Table>
      <TableHeader className="[&_tr]:border-[var(--dash-border)]">
        <TableRow className="hover:bg-transparent"><TableHead className={cn(th, 'pl-5')}>Proyek</TableHead><TableHead className={th}>Status</TableHead><TableHead className={th}>Run terakhir</TableHead><TableHead className={cn(th, 'text-right')}>Spec</TableHead><TableHead className={th}>Sumber</TableHead><TableHead className={th}>Output</TableHead><TableHead className={th}>Perlu keputusan</TableHead><TableHead className="w-8" /></TableRow>
      </TableHeader>
      <Stagger as="tbody" className="[&_tr:last-child]:border-0">{jobs.map((j) => <ProjectRow key={j.id} j={j} running={running.has(j.id)} />)}</Stagger>
    </Table>
  )
}

function ProjectRow({ j, running }: { j: JobListItem; running: boolean }) {
  const { id, title } = j
  const rowCls = 'group cursor-pointer border-b border-[var(--dash-border)] text-body transition-colors hover:bg-[var(--dash-tile)]'
  const head = (
    <TableCell className="py-3 pl-5 align-top">
      <div className="flex items-center gap-3">
        <span className="grid size-8 flex-none place-items-center rounded-full bg-[color-mix(in_oklab,var(--dash-accent)_18%,transparent)] text-xs font-semibold text-[var(--dash-text)] ring-1 ring-[var(--dash-border)]">{id.slice(0, 1).toUpperCase()}</span>
        <div className="min-w-0">
          <a className="font-mono text-xs font-medium text-t1 hover:underline" href={`#/${encodeURIComponent(id)}/flow`} onPointerEnter={prefetchFlow} onFocus={prefetchFlow} onClick={(e) => e.stopPropagation()}>{id}</a>
          <div className="text-xs text-t3">{title}</div>
        </div>
      </div>
    </TableCell>
  )
  if (j.error) {
    return (
      <motion.tr variants={staggerItem} className={rowCls} onClick={() => go(id)}>
        {head}
        <TableCell colSpan={7} className="p-0 whitespace-normal"><ErrorBox error={j.error} /></TableCell>
      </motion.tr>
    )
  }
  const last = j.last_run
  const files = j.files ?? []
  const n = j.decisions ?? 0
  return (
    <motion.tr variants={staggerItem} className={rowCls} onClick={() => go(id)}>
      {head}
      <TableCell className="py-3 align-top"><StatusPill j={j} running={running} /></TableCell>
      <TableCell className="py-3 align-top">
        {last ? <RunStatusBadge view={summaryLevel(last)} /> : <Status s="idle" />}
        <div className="font-mono text-xs text-t3 tabular-nums">{last ? `${fmtTime(last.at)}  ${fmtDur(last.seconds)}` : 'belum pernah'}</div>
      </TableCell>
      <TableCell className="py-3 text-right align-top">{j.spec_version ? <Badge variant="neutral" className="font-mono tabular-nums">v{j.spec_version}</Badge> : <span className="text-t3">-</span>}</TableCell>
      <TableCell className="py-3 align-top">
        {files.length ? (
          <div className="flex flex-wrap gap-1">
            {files.map((f, i) => <Badge key={f.id} variant="neutral" className="font-mono">F{i + 1} {f.filename}</Badge>)}
          </div>
        ) : <span className="text-t3">belum ada file</span>}
      </TableCell>
      <TableCell className="py-3 align-top text-xs text-t2">{last ? `${Object.keys(last.rows).length} ditulis${last.blocked.length ? `, ${last.blocked.length} dilewati` : ''}` : '-'}</TableCell>
      <TableCell className="py-3 align-top">{n ? <Badge variant="warning" dot>{n} menunggu</Badge> : <span className="text-t3">-</span>}</TableCell>
      <TableCell className="py-3 pr-4 align-middle"><ArrowRight className="size-4 -translate-x-1 text-t3 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" aria-hidden /></TableCell>
    </motion.tr>
  )
}

function StatusPill({ j, running }: { j: JobListItem; running: boolean }) {
  const tone = jobTone(j, running)
  return <Pill tone={tone} icon={tone === 'warning' || tone === 'error' ? <AlertTriangle className="size-3" /> : <span className="size-1.5 rounded-full bg-current" />}>{toneText(j, tone)}</Pill>
}

const ID_RE = /^[a-z0-9-]+$/

function NewProject({ onDone }: { onDone: (id?: string) => void }) {
  const [id, setId] = useState('')
  const [title, setTitle] = useState('')
  const [err, setErr] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, act] = useAction()
  const idErr = !id ? 'Wajib diisi' : !ID_RE.test(id) ? 'Hanya huruf kecil, angka, dan tanda hubung (-)' : ''
  const shownIdErr = (tried || id) && idErr ? idErr : err
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (idErr) return
    act(async () => {
      try {
        await api.createJob(id, title)
        toast(`proyek ${id} dibuat`)
        onDone(id)
      } catch (x) {
        setErr((x as Error).message)
      }
    })
  }
  return (
    <form noValidate aria-label="Proyek baru" className="flex flex-wrap items-start gap-4 px-5 py-4" onSubmit={submit}>
      <Field label="ID" htmlFor="np-id" className="w-60" error={shownIdErr || undefined} hint="huruf kecil, angka, -">
        <Input id="np-id" className="font-mono text-xs" autoFocus value={id} onChange={(e) => { setId(e.target.value.toLowerCase()); setErr('') }} placeholder="rkap-2026" required pattern="[a-z0-9-]+" aria-invalid={!!shownIdErr || undefined} />
      </Field>
      <Field label="Judul" htmlFor="np-title" className="w-80">
        <Input id="np-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="BALANSITAS 2026" />
      </Field>
      <Button size="md" type="submit" disabled={busy}>Buat</Button>
      <Button size="md" variant="ghost" type="button" onClick={() => onDone()}>Batal</Button>
    </form>
  )
}
