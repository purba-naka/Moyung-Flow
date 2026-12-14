import { prefetchFlow } from '../prefetch'
import { useState, type FormEvent } from 'react'
import { api, type JobListItem } from '../api'
import { go } from '../route'
import { ArrowRight, Boxes, FileSpreadsheet, FolderOpen, PlayCircle, Plus, ShieldCheck, Sparkles, type LucideIcon } from 'lucide-react'
import { motion } from 'motion/react'
import { Aurora, BlurText, CountUp, SpotlightCard, Stagger, staggerItem } from '@/components/fx'
import { cn } from '@/utils'
import { Empty, ErrorBox, Field, Loading, Status } from '../ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtDur, fmtTime, toast, useAction, useAsync } from '../lib'
import { summaryLevel } from '../runModel'
import { RunStatusBadge } from '@/components/runs/RunStatus'

export function ProjectsPage() {
  const list = useAsync(() => api.jobs(), [])
  const [creating, setCreating] = useState(false)
  const jobs = list.data ?? []
  const pending = jobs.reduce((s, j) => s + (j.decisions ?? 0), 0)
  const files = jobs.reduce((s, j) => s + (j.files?.length ?? 0), 0)
  const ran = jobs.filter((j) => j.last_run).length

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <header className="relative isolate flex-none overflow-hidden border-b">
        <Aurora />
        <div className="relative flex items-end gap-4 px-8 pt-10 pb-6">
          <div className="min-w-0 flex-1">
            <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border bg-surface/70 px-2.5 py-0.5 text-caption font-medium text-t2 backdrop-blur"><Sparkles className="size-3 text-agent" />Workspace</div>
            <h1 className="m-0 text-xl leading-tight font-semibold tracking-tight text-t1"><BlurText text="Proyek" /></h1>
            <p className="m-0 mt-1.5 text-body text-t2">{list.data ? `${list.data.length} proyek di workspace` : '\u00a0'}</p>
          </div>
          <Button size="md" className="shadow-[0_4px_16px_-4px_var(--primary)] transition-transform hover:-translate-y-px" onClick={() => setCreating(true)}><Plus className="size-4" />Proyek baru</Button>
        </div>
        {list.data && list.data.length > 0 && (
          <div className="relative grid grid-cols-2 gap-3 px-8 pb-6 md:grid-cols-4">
            <Stat icon={Boxes} label="Proyek" value={jobs.length} />
            <Stat icon={PlayCircle} label="Sudah pernah run" value={ran} />
            <Stat icon={FileSpreadsheet} label="File sumber" value={files} />
            <Stat icon={ShieldCheck} label="Perlu keputusan" value={pending} tone={pending ? 'warning' : undefined} />
          </div>
        )}
      </header>
      {creating && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} transition={{ duration: 0.22, ease: 'easeOut' }} className="flex-none overflow-hidden">
            <NewProject onDone={(id) => { setCreating(false); if (id) go(id) }} />
          </motion.div>
        )}
      <div className="flex-1 px-8 py-6">
        {list.loading && !list.data ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} />
          : !list.data?.length ? (
            <Empty title="Belum ada proyek" icon={FolderOpen} center action={<Button size="md" onClick={() => setCreating(true)}><Plus className="size-4" />Proyek baru</Button>}>
              Satu proyek = satu job moyung: file sumber, spec pipeline, run, dan approval.
            </Empty>
          ) : <ProjectTable jobs={list.data} />}
      </div>
    </div>
  )
}

function Stat({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: number; tone?: 'warning' }) {
  return (
    <SpotlightCard className="flex items-center gap-3 bg-surface/80 px-4 py-3 backdrop-blur">
      <span className={cn('grid size-9 flex-none place-items-center rounded-lg bg-raised text-t2', tone && 'bg-warning/15 text-warning')}><Icon className="size-4" /></span>
      <div className="min-w-0">
        <div className={cn('text-xl leading-none font-semibold text-t1', tone && 'text-warning')}><CountUp to={value} /></div>
        <div className="mt-1 truncate text-xs text-t3">{label}</div>
      </div>
    </SpotlightCard>
  )
}

function ProjectTable({ jobs }: { jobs: JobListItem[] }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
      <Table>
        <TableHeader className="bg-raised/50">
          <TableRow className="hover:bg-transparent"><TableHead className="pl-5">Proyek</TableHead><TableHead>Run terakhir</TableHead><TableHead className="text-right">Spec</TableHead><TableHead>Sumber</TableHead><TableHead>Output</TableHead><TableHead>Perlu keputusan</TableHead><TableHead className="w-8" /></TableRow>
        </TableHeader>
        <Stagger as="tbody" className="[&_tr:last-child]:border-0">{jobs.map((j) => <ProjectRow key={j.id} j={j} />)}</Stagger>
      </Table>
    </div>
  )
}

function ProjectRow({ j }: { j: JobListItem }) {
  const { id, title } = j
  const rowCls = 'group cursor-pointer border-b text-body transition-colors hover:bg-raised/60'
  const head = (
    <TableCell className="py-3 pl-5 align-top">
      <div className="flex items-center gap-3">
        <span className="grid size-8 flex-none place-items-center rounded-lg bg-gradient-to-br from-[var(--glow-1)]/25 to-[var(--glow-2)]/25 text-xs font-semibold text-t1 ring-1 ring-border">{id.slice(0, 1).toUpperCase()}</span>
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
        <TableCell colSpan={6} className="p-0 whitespace-normal"><ErrorBox error={j.error} /></TableCell>
      </motion.tr>
    )
  }
  const last = j.last_run
  const files = j.files ?? []
  const n = j.decisions ?? 0
  return (
    <motion.tr variants={staggerItem} className={rowCls} onClick={() => go(id)}>
      {head}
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
    <form noValidate className="flex flex-wrap items-start gap-4 border-b bg-surface px-6 py-4" onSubmit={submit}>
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
