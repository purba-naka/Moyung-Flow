import { prefetchFlow } from '../prefetch'
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { api, type JobListItem } from '../api'
import { go } from '../route'
import { ArrowRight, FolderPlus, Plus, Search, X } from 'lucide-react'
import { cn } from '@/utils'
import { ErrorBox, Field, Loading, NativeSelect, Status } from '../ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { fmtDur, fmtNum, fmtTime, suggestId, toast, useAction, useAsync, useNarrow } from '../lib'
import { summaryLevel } from '../runModel'
import { RunStatusBadge } from '@/components/runs/RunStatus'

type Filter = 'all' | 'decisions' | 'problems' | 'never'
type Sort = 'recent' | 'name' | 'id'
const FILTERS: [Filter, string][] = [['all', 'Semua'], ['decisions', 'Perlu keputusan'], ['problems', 'Gagal / sebagian'], ['never', 'Belum dijalankan']]

const hasProblem = (j: JobListItem) => j.last_run?.status === 'failed' || j.last_run?.status === 'partial'

export function ProjectsPage() {
  const list = useAsync(() => api.jobs(), [])
  const [creating, setCreating] = useState(false)
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('recent')
  const jobs = useMemo(() => list.data ?? [], [list.data])
  const pending = jobs.reduce((s, j) => s + (j.decisions ?? 0), 0)
  const files = jobs.reduce((s, j) => s + (j.files?.length ?? 0), 0)
  const ran = jobs.filter((j) => j.last_run).length
  const problems = jobs.filter(hasProblem).length

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase()
    let out = jobs.filter((j) => !t || [j.id, j.title, ...(j.files ?? []).map((f) => f.filename)].some((s) => (s ?? '').toLowerCase().includes(t)))
    if (filter === 'decisions') out = out.filter((j) => (j.decisions ?? 0) > 0)
    if (filter === 'problems') out = out.filter(hasProblem)
    if (filter === 'never') out = out.filter((j) => !j.last_run)
    const by: Record<Sort, (a: JobListItem, b: JobListItem) => number> = {
      recent: (a, b) => (b.last_run?.at ?? '').localeCompare(a.last_run?.at ?? '') || a.id.localeCompare(b.id),
      name: (a, b) => (a.title || a.id).localeCompare(b.title || b.id, 'id'),
      id: (a, b) => a.id.localeCompare(b.id),
    }
    return [...out].sort(by[sort])
  }, [jobs, q, filter, sort])
  const narrowed = !!q.trim() || filter !== 'all'
  const empty = !!list.data && jobs.length === 0

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <header className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b bg-surface px-4 py-4 sm:px-8">
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-xl leading-tight font-semibold tracking-tight text-t1">Proyek</h1>
          <p className="m-0 mt-0.5 text-body text-t2">{list.data ? `${list.data.length} proyek di workspace` : '\u00a0'}</p>
        </div>
        {!empty && !creating && <Button size="md" onClick={() => setCreating(true)}><Plus />Proyek baru</Button>}
      </header>
      {jobs.length > 0 && (
        <dl className="m-0 grid flex-none grid-cols-2 border-b bg-surface sm:grid-cols-3 lg:grid-cols-5" aria-label="Ringkasan workspace">
          <Metric label="Proyek" value={jobs.length} />
          <Metric label="Pernah dijalankan" value={ran} />
          <Metric label="File sumber" value={files} />
          <Metric label="Perlu keputusan" value={pending} tone={pending ? 'warning' : undefined} onClick={pending ? () => setFilter('decisions') : undefined} />
          <Metric label="Gagal / sebagian" value={problems} tone={problems ? 'error' : undefined} onClick={problems ? () => setFilter('problems') : undefined} />
        </dl>
      )}
      {creating && <NewProject onDone={(id) => { setCreating(false); if (id) go(id) }} />}
      <div className="flex-1 px-4 py-5 sm:px-8">
        {list.loading && !list.data ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} />
          : empty ? (!creating && <FirstProject onCreate={() => setCreating(true)} />)
          : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-72">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-t3" aria-hidden />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama, ID, atau file sumber" aria-label="Cari proyek" className="h-[var(--control-h)] pr-8 pl-8 text-body" />
                  {q && <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-t3 hover:text-t1" aria-label="Hapus pencarian" onClick={() => setQ('')}><X className="size-4" /></button>}
                </div>
                <div role="radiogroup" aria-label="Saring proyek" className="inline-flex flex-wrap rounded-control border border-border-strong bg-surface p-0.5">
                  {FILTERS.map(([k, l]) => (
                    <button key={k} type="button" role="radio" aria-checked={filter === k} onClick={() => setFilter(k)}
                      className={cn('h-7 rounded-sm px-2.5 text-body transition-colors', filter === k ? 'bg-raised font-medium text-t1' : 'text-t2 hover:text-t1')}>{l}</button>
                  ))}
                </div>
                <label className="ml-auto flex items-center gap-2 text-caption text-t2">
                  Urutkan
                  <NativeSelect aria-label="Urutkan proyek" className="h-[var(--control-h)] w-44" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                    <option value="recent">Eksekusi terbaru</option><option value="name">Nama</option><option value="id">ID</option>
                  </NativeSelect>
                </label>
              </div>
              {narrowed && <p className="m-0 mb-2 text-caption text-t3" aria-live="polite">{shown.length} dari {jobs.length} proyek</p>}
              {shown.length === 0 ? (
                <div className="rounded-panel border border-dashed px-4 py-8 text-center">
                  <p className="m-0 text-body text-t1">Tidak ada proyek yang cocok.</p>
                  <Button variant="outline" size="md" className="mt-3" onClick={() => { setQ(''); setFilter('all') }}>Hapus pencarian dan filter</Button>
                </div>
              ) : <ProjectTable jobs={shown} />}
            </>
          )}
      </div>
    </div>
  )
}

function Metric({ label, value, tone, onClick }: { label: string; value: number; tone?: 'warning' | 'error'; onClick?: () => void }) {
  const body = (
    <>
      <dt className="text-caption text-t2">{label}</dt>
      <dd className={cn('m-0 font-mono text-lg font-semibold text-t1 tabular-nums', tone === 'warning' && 'text-warning', tone === 'error' && 'text-error')}>{fmtNum(value)}</dd>
    </>
  )
  const cls = 'flex flex-col-reverse gap-0.5 border-r border-b px-4 py-2.5 text-left sm:px-8 lg:border-b-0'
  return onClick
    ? <button type="button" className={cn(cls, 'cursor-pointer hover:bg-raised')} onClick={onClick} title={`Saring: ${label}`}>{body}</button>
    : <div className={cls}>{body}</div>
}

function FirstProject({ onCreate }: { onCreate: () => void }) {
  return (
    <section className="mx-auto mt-10 max-w-[520px] text-center" aria-labelledby="first-project">
      <span className="mx-auto grid size-10 place-items-center rounded-panel border bg-surface text-t2"><FolderPlus className="size-5" aria-hidden /></span>
      <h2 id="first-project" className="m-0 mt-4 text-lg font-semibold text-t1">Mulai proyek data pertama Anda</h2>
      <p className="m-0 mt-1.5 text-body text-t2">Unggah data, susun pipeline, dan periksa hasilnya dalam satu tempat.</p>
      <Button size="md" className="mt-5" onClick={onCreate}><Plus />Buat proyek</Button>
    </section>
  )
}

function Files({ j }: { j: JobListItem }) {
  const files = j.files ?? []
  if (!files.length) return <span className="text-t3">belum ada file</span>
  return (
    <div className="flex flex-wrap gap-1" title={files.map((f) => f.filename).join(', ')}>
      {files.slice(0, 2).map((f, i) => <Badge key={f.id} variant="neutral" className="max-w-[180px] truncate font-mono">F{i + 1} {f.filename}</Badge>)}
      {files.length > 2 && <Badge variant="neutral">+{files.length - 2}</Badge>}
    </div>
  )
}

function LastRun({ j }: { j: JobListItem }) {
  const last = j.last_run
  return (
    <>
      {last ? <RunStatusBadge view={summaryLevel(last)} /> : <Status s="idle" />}
      {last && <div className="font-mono text-caption text-t3 tabular-nums">{fmtTime(last.at)}  {fmtDur(last.seconds)}</div>}
    </>
  )
}

function outputsText(j: JobListItem) {
  const last = j.last_run
  return last ? `${Object.keys(last.rows).length} ditulis${last.blocked.length ? `, ${last.blocked.length} dilewati` : ''}` : '-'
}

function Name({ j }: { j: JobListItem }) {
  return (
    <div className="min-w-0">
      <a className="block truncate text-body font-semibold text-t1 no-underline hover:underline" href={`#/${encodeURIComponent(j.id)}/flow`}
        onPointerEnter={prefetchFlow} onFocus={prefetchFlow} onClick={(e) => e.stopPropagation()}>{j.title || j.id}</a>
      {j.title && j.title !== j.id && <div className="truncate font-mono text-caption text-t3">{j.id}</div>}
    </div>
  )
}

function ProjectTable({ jobs }: { jobs: JobListItem[] }) {
  const narrow = useNarrow()
  if (!narrow) return (
      <div className="overflow-x-auto rounded-panel border bg-surface">
        <Table>
          <TableHeader className="bg-raised/50">
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">Proyek</TableHead><TableHead>Eksekusi terakhir</TableHead><TableHead className="text-right">Spec</TableHead>
              <TableHead>Sumber</TableHead><TableHead>Output</TableHead><TableHead>Perlu keputusan</TableHead><TableHead className="w-8"><span className="sr-only">Buka</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>{jobs.map((j) => <ProjectRow key={j.id} j={j} />)}</TableBody>
        </Table>
      </div>
  )
  return (
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Daftar proyek">
        {jobs.map((j) => (
          <li key={j.id} className="rounded-panel border bg-surface px-3 py-2.5" onClick={() => go(j.id)}>
            <div className="flex items-start gap-2">
              <Name j={j} />
              {(j.decisions ?? 0) > 0 && <Badge variant="warning" dot className="ml-auto flex-none">{j.decisions} menunggu</Badge>}
            </div>
            {j.error ? <ErrorBox error={j.error} /> : (
              <div className="mt-2 grid grid-cols-2 gap-2 text-caption">
                <div><LastRun j={j} /></div>
                <div className="text-t2">Spec {j.spec_version ? `v${j.spec_version}` : '-'} · {j.files?.length ?? 0} file · {outputsText(j)}</div>
              </div>
            )}
          </li>
        ))}
      </ul>
  )
}

function ProjectRow({ j }: { j: JobListItem }) {
  const rowCls = 'group cursor-pointer border-b text-body transition-colors hover:bg-raised/60 focus-within:bg-raised/60'
  const cell = (c: ReactNode, cls = '') => <TableCell className={cn('py-2.5 align-top', cls)}>{c}</TableCell>
  if (j.error) {
    return (
      <TableRow className={rowCls} onClick={() => go(j.id)}>
        {cell(<Name j={j} />, 'pl-4')}
        <TableCell colSpan={6} className="p-0 whitespace-normal"><ErrorBox error={j.error} /></TableCell>
      </TableRow>
    )
  }
  const n = j.decisions ?? 0
  return (
    <TableRow className={rowCls} onClick={() => go(j.id)}>
      {cell(<Name j={j} />, 'max-w-[280px] pl-4')}
      {cell(<LastRun j={j} />)}
      {cell(j.spec_version ? <Badge variant="neutral" className="font-mono tabular-nums">v{j.spec_version}</Badge> : <span className="text-t3">-</span>, 'text-right')}
      {cell(<Files j={j} />)}
      {cell(outputsText(j), 'text-xs text-t2')}
      {cell(n ? <Badge variant="warning" dot>{n} menunggu</Badge> : <span className="text-t3">-</span>)}
      <TableCell className="py-2.5 pr-4 align-middle"><ArrowRight className="size-4 text-t3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100" aria-hidden /></TableCell>
    </TableRow>
  )
}

const ID_RE = /^[a-z0-9-]+$/
function NewProject({ onDone }: { onDone: (id?: string) => void }) {
  const [id, setId] = useState('')
  const [title, setTitle] = useState('')
  const idTouched = useRef(false)
  const [err, setErr] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, act] = useAction()
  const idErr = !id ? 'Wajib diisi' : !ID_RE.test(id) ? 'Hanya huruf kecil, angka, dan tanda hubung (-)' : ''
  const shownIdErr = (tried || id) && idErr ? idErr : err
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (idErr || busy) return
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
    <form noValidate className="flex flex-none flex-wrap items-start gap-4 border-b bg-surface px-4 py-4 sm:px-8" onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onDone() }} aria-label="Proyek baru">
      <Field label="Judul" htmlFor="np-title" className="w-full sm:w-80" hint="Nama yang tampil di daftar proyek">
        <Input id="np-title" autoFocus value={title} placeholder="Penjualan bulanan 2026"
          onChange={(e) => { setTitle(e.target.value); if (!idTouched.current) { setId(suggestId(e.target.value)); setErr('') } }} />
      </Field>
      <Field label="ID" htmlFor="np-id" className="w-full sm:w-60" error={shownIdErr || undefined} hint="huruf kecil, angka, -; dipakai di alamat dan folder">
        <Input id="np-id" className="font-mono text-xs" value={id} placeholder="penjualan-2026" required pattern="[a-z0-9-]+" aria-invalid={!!shownIdErr || undefined}
          onChange={(e) => { idTouched.current = true; setId(e.target.value.toLowerCase()); setErr('') }} />
      </Field>
      <div className="flex gap-2 sm:pt-[22px]">
        <Button size="md" type="submit" disabled={busy}>{busy ? 'Membuat...' : 'Buat proyek'}</Button>
        <Button size="md" variant="ghost" type="button" onClick={() => onDone()} disabled={busy}>Batal</Button>
      </div>
    </form>
  )
}
