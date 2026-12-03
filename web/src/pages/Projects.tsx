import { prefetchFlow } from '../prefetch'
import { useState, type FormEvent } from 'react'
import { api, type JobListItem } from '../api'
import { go } from '../route'
import { FolderOpen, Plus } from 'lucide-react'
import { Empty, ErrorBox, Field, Loading, PageHeader, Status } from '../ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtDur, fmtTime, toast, useAction, useAsync } from '../lib'
import { summaryLevel } from '../runModel'
import { RunStatusBadge } from '@/components/runs/RunStatus'

export function ProjectsPage() {
  const list = useAsync(() => api.jobs(), [])
  const [creating, setCreating] = useState(false)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title="Proyek"
        description={list.data ? `${list.data.length} proyek di workspace` : '\u00a0'}
        actions={<Button size="md" onClick={() => setCreating(true)}><Plus className="size-4" />Proyek baru</Button>}
      />
      {creating && <NewProject onDone={(id) => { setCreating(false); if (id) go(id) }} />}
      <div className="min-h-0 flex-1 overflow-auto p-6">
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

function ProjectTable({ jobs }: { jobs: JobListItem[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow><TableHead>Proyek</TableHead><TableHead>Run terakhir</TableHead><TableHead className="text-right">Spec</TableHead><TableHead>Sumber</TableHead><TableHead>Output</TableHead><TableHead>Perlu keputusan</TableHead></TableRow>
      </TableHeader>
      <TableBody>{jobs.map((j) => <ProjectRow key={j.id} j={j} />)}</TableBody>
    </Table>
  )
}

function ProjectRow({ j }: { j: JobListItem }) {
  const { id, title } = j
  const rowCls = 'cursor-pointer text-body hover:bg-raised/60'
  const head = (
    <TableCell className="align-top">
      <a className="font-mono text-xs font-medium text-t1 hover:underline" href={`#/${encodeURIComponent(id)}/flow`} onPointerEnter={prefetchFlow} onFocus={prefetchFlow} onClick={(e) => e.stopPropagation()}>{id}</a>
      <div className="text-xs text-t3">{title}</div>
    </TableCell>
  )
  if (j.error) {
    return (
      <TableRow className={rowCls} onClick={() => go(id)}>
        {head}
        <TableCell colSpan={5} className="p-0 whitespace-normal"><ErrorBox error={j.error} /></TableCell>
      </TableRow>
    )
  }
  const last = j.last_run
  const files = j.files ?? []
  const n = j.decisions ?? 0
  return (
    <TableRow className={rowCls} onClick={() => go(id)}>
      {head}
      <TableCell className="align-top">
        {last ? <RunStatusBadge view={summaryLevel(last)} /> : <Status s="idle" />}
        <div className="font-mono text-xs text-t3 tabular-nums">{last ? `${fmtTime(last.at)}  ${fmtDur(last.seconds)}` : 'belum pernah'}</div>
      </TableCell>
      <TableCell className="text-right align-top">{j.spec_version ? <Badge variant="neutral" className="font-mono tabular-nums">v{j.spec_version}</Badge> : <span className="text-t3">-</span>}</TableCell>
      <TableCell className="align-top">
        {files.length ? (
          <div className="flex flex-wrap gap-1">
            {files.map((f, i) => <Badge key={f.id} variant="neutral" className="font-mono">F{i + 1} {f.filename}</Badge>)}
          </div>
        ) : <span className="text-t3">belum ada file</span>}
      </TableCell>
      <TableCell className="align-top text-xs text-t2">{last ? `${Object.keys(last.rows).length} ditulis${last.blocked.length ? `, ${last.blocked.length} dilewati` : ''}` : '-'}</TableCell>
      <TableCell className="align-top">{n ? <Badge variant="warning" dot>{n} menunggu</Badge> : <span className="text-t3">-</span>}</TableCell>
    </TableRow>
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
