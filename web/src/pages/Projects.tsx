import { useState, type FormEvent } from 'react'
import { api } from '../api'
import { countDecisions, go } from '../route'
import { FolderOpen, Plus } from 'lucide-react'
import { Empty, ErrorBox, Field, Loading, PageHeader, Status } from '../ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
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

function ProjectTable({ jobs }: { jobs: { id: string; title: string }[] }) {
  return (
    <Table>
      <TableHeader>
        <TableRow><TableHead>Proyek</TableHead><TableHead>Run terakhir</TableHead><TableHead className="text-right">Spec</TableHead><TableHead>Sumber</TableHead><TableHead>Output</TableHead><TableHead>Perlu keputusan</TableHead></TableRow>
      </TableHeader>
      <TableBody>{jobs.map((j) => <ProjectRow key={j.id} id={j.id} title={j.title} />)}</TableBody>
    </Table>
  )
}

/** Each row loads its own detail, so one slow job does not hold back the table. */
function ProjectRow({ id, title }: { id: string; title: string }) {
  const d = useAsync(async () => {
    const [job, g] = await Promise.all([api.job(id), api.gates(id)])
    return { ...job, gates: g.gates }
  }, [id])
  const j = d.data
  const rowCls = 'cursor-pointer text-[13px] hover:bg-raised/60'
  const head = (
    <TableCell className="align-top">
      <a className="font-mono text-xs font-medium text-t1 hover:underline" href={`#/${encodeURIComponent(id)}/flow`} onClick={(e) => e.stopPropagation()}>{id}</a>
      <div className="text-xs text-t3">{title}</div>
    </TableCell>
  )
  if (!j) {
    return (
      <TableRow className={rowCls} onClick={() => go(id)}>
        {head}
        <TableCell colSpan={5}>{d.error ? <span className="text-xs text-error">gagal memuat: {String((d.error as Error).message)}</span> : <Skeleton className="h-4" style={{ width: '40%' }} aria-busy="true" />}</TableCell>
      </TableRow>
    )
  }
  const last = j.runs.at(-1)
  const n = countDecisions(j, j.gates)
  return (
    <TableRow className={rowCls} onClick={() => go(id)}>
      {head}
      <TableCell className="align-top">
        {last ? <RunStatusBadge view={summaryLevel(last)} /> : <Status s="idle" />}
        <div className="font-mono text-xs text-t3 tabular-nums">{last ? `${fmtTime(last.at)}  ${fmtDur(last.seconds)}` : 'belum pernah'}</div>
      </TableCell>
      <TableCell className="text-right align-top">{j.spec_version ? <Badge variant="neutral" className="font-mono tabular-nums">v{j.spec_version}</Badge> : <span className="text-t3">-</span>}</TableCell>
      <TableCell className="align-top">
        {j.files.length ? (
          <div className="flex flex-wrap gap-1">
            {j.files.map((f, i) => <Badge key={f.id} variant="neutral" className="font-mono">F{i + 1} {f.filename}</Badge>)}
          </div>
        ) : <span className="text-t3">belum ada file</span>}
      </TableCell>
      <TableCell className="align-top text-xs text-t2">{last ? `${Object.keys(last.rows).length} ditulis${last.blocked.length ? `, ${last.blocked.length} dilewati` : ''}` : '-'}</TableCell>
      <TableCell className="align-top">{n ? <Badge variant="warning" dot>{n} menunggu</Badge> : <span className="text-t3">-</span>}</TableCell>
    </TableRow>
  )
}

function NewProject({ onDone }: { onDone: (id?: string) => void }) {
  const [id, setId] = useState('')
  const [title, setTitle] = useState('')
  const [err, setErr] = useState('')
  const [busy, act] = useAction()
  const submit = (e: FormEvent) => {
    e.preventDefault()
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
    <form className="flex flex-wrap items-end gap-4 border-b bg-surface px-6 py-4" onSubmit={submit}>
      <Field label="ID" htmlFor="np-id" className="w-60">
        <Input id="np-id" className="font-mono text-xs" autoFocus value={id} onChange={(e) => setId(e.target.value.toLowerCase())} placeholder="rkap-2026" required />
      </Field>
      <Field label="Judul" htmlFor="np-title" className="w-80">
        <Input id="np-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="BALANSITAS 2026" />
      </Field>
      <Button size="md" type="submit" disabled={busy}>Buat</Button>
      <Button size="md" variant="ghost" type="button" onClick={() => onDone()}>Batal</Button>
      {err && <span className="text-xs text-error" role="alert">{err}</span>}
    </form>
  )
}
