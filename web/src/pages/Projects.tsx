import { prefetchFlow } from '../prefetch'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import { api, type JobListItem } from '../api'
import { go } from '../route'
import { ArrowRight, CircleX, Clock, Plus, Search, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { cn } from '@/utils'
import { ErrorBox, Field, Loading, NativeSelect } from '../ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fmtNum, fmtTime, suggestId, toast, useAction, useAsync } from '../lib'
import { summaryLevel } from '../runModel'
import { RunStatusBadge } from '@/components/runs/RunStatus'

type Sort = 'recent' | 'name' | 'id'

/** What a project needs from a person, each with the page where it is dealt with. */
type Need = { key: string; icon: LucideIcon; tone: 'text-error' | 'text-warning'; text: string; tab: 'approvals' | 'runs'; action: string }

function needsOf(j: JobListItem): Need[] {
  const out: Need[] = []
  const last = j.last_run
  if (last?.status === 'failed') out.push({ key: 'run', icon: CircleX, tone: 'text-error', text: 'Eksekusi terakhir gagal', tab: 'runs', action: 'Lihat sebabnya' })
  else if (last && (last.blocked.length || last.checks_failed.length)) {
    const parts = [
      last.checks_failed.length > 0 && `pemeriksaan ${last.checks_failed.join(', ')} gagal`,
      last.blocked.length > 0 && `${last.blocked.join(', ')} tidak ditulis`,
    ].filter(Boolean).join('; ')
    out.push({ key: 'run', icon: TriangleAlert, tone: 'text-warning', text: parts.charAt(0).toUpperCase() + parts.slice(1), tab: 'runs', action: 'Lihat sebabnya' })
  }
  if (j.decisions) out.push({ key: 'decide', icon: Clock, tone: 'text-warning', text: `${j.decisions} keputusan menunggu`, tab: 'approvals', action: 'Putuskan' })
  return out
}

type GroupKey = 'needs' | 'done' | 'never'
const GROUPS: [GroupKey, string][] = [['needs', 'Perlu Anda'], ['done', 'Beres'], ['never', 'Belum dijalankan']]
const groupOf = (j: JobListItem): GroupKey => (j.error || needsOf(j).length ? 'needs' : j.last_run ? 'done' : 'never')

const BY: Record<Sort, (a: JobListItem, b: JobListItem) => number> = {
  recent: (a, b) => (b.last_run?.at ?? '').localeCompare(a.last_run?.at ?? '') || a.id.localeCompare(b.id),
  name: (a, b) => (a.title || a.id).localeCompare(b.title || b.id, 'id'),
  id: (a, b) => a.id.localeCompare(b.id),
}

/** The index of the workspace: every project once, under what it needs from you. */
export function ProjectsPage() {
  const list = useAsync(() => api.jobs(), [])
  const [creating, setCreating] = useState(false)
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>('recent')
  const jobs = useMemo(() => list.data ?? [], [list.data])
  const groups = useMemo(() => {
    const t = q.trim().toLowerCase()
    const hit = jobs.filter((j) => !t || [j.id, j.title, ...(j.files ?? []).map((f) => f.filename), ...Object.keys(j.last_run?.rows ?? {})].some((s) => (s ?? '').toLowerCase().includes(t)))
    return GROUPS.map(([key, title]) => ({ key, title, jobs: hit.filter((j) => groupOf(j) === key).sort(BY[sort]) })).filter((g) => g.jobs.length)
  }, [jobs, q, sort])
  const shown = groups.reduce((n, g) => n + g.jobs.length, 0)
  const empty = !!list.data && jobs.length === 0

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <header className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-6 pb-4 sm:px-8">
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-2xl leading-tight font-bold tracking-tight text-t1">Proyek</h1>
          <p className="m-0 mt-0.5 text-body text-t2">{list.data ? `${list.data.length} proyek di workspace` : '\u00a0'}</p>
        </div>
        {!empty && !creating && <Button size="md" onClick={() => setCreating(true)}><Plus />Proyek baru</Button>}
      </header>
      {creating && <NewProject onDone={(id) => { setCreating(false); if (id) go(id) }} />}
      <div className="flex-1 px-4 pb-8 sm:px-8">
        {list.loading && !list.data ? <Loading /> : list.error ? <ErrorBox error={list.error} onRetry={list.reload} />
          : empty ? (!creating && <FirstProject onCreate={() => setCreating(true)} />)
          : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-80">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-t3" aria-hidden />
                  <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari proyek, file sumber, atau output" aria-label="Cari proyek" className="h-[var(--control-h)] bg-surface pr-8 pl-8 text-body" />
                  {q && <button type="button" className="tap-inset absolute top-1/2 right-2 -translate-y-1/2 text-t3 hover:text-t1" aria-label="Hapus pencarian" onClick={() => setQ('')}><X className="size-4" /></button>}
                </div>
                {q.trim() && <span className="text-caption text-t3" aria-live="polite">{shown} dari {jobs.length} proyek</span>}
                <label className="ml-auto flex items-center gap-2 text-caption text-t2">
                  Urutkan
                  <NativeSelect aria-label="Urutkan proyek" className="h-[var(--control-h)] w-44 bg-surface" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                    <option value="recent">Eksekusi terbaru</option><option value="name">Nama</option><option value="id">ID</option>
                  </NativeSelect>
                </label>
              </div>
              {shown === 0 ? (
                <div className="border border-border-strong bg-surface px-4 py-6">
                  <p className="m-0 text-body text-t1">Tidak ada proyek yang cocok dengan “{q.trim()}”.</p>
                  <Button variant="outline" size="md" className="mt-3" onClick={() => setQ('')}>Tampilkan semua proyek</Button>
                </div>
              ) : <Index groups={groups} />}
            </>
          )}
      </div>
    </div>
  )
}

function FirstProject({ onCreate }: { onCreate: () => void }) {
  return (
    <section className="max-w-[560px] border border-border-strong bg-surface p-6" aria-labelledby="first-project">
      <h2 id="first-project" className="m-0 text-title font-bold text-t1">Mulai proyek data pertama Anda</h2>
      <p className="m-0 mt-1.5 text-body text-t2">Unggah file Excel atau CSV, susun langkahnya, dan periksa hasilnya dalam satu tempat.</p>
      <Button size="md" className="mt-5" onClick={onCreate}><Plus />Buat proyek</Button>
    </section>
  )
}

const WIDE = '@max-3xl:hidden'
const CELL = 'px-3 py-2.5 align-top'

function Index({ groups }: { groups: { key: GroupKey; title: string; jobs: JobListItem[] }[] }) {
  return (
    <div className="@container border border-border-strong bg-surface">
      <table aria-label="Daftar proyek" className="w-full table-fixed border-collapse text-body @max-3xl:table-auto">
        <thead>
          <tr className="text-left text-caption text-t2 [&>th]:h-9 [&>th]:px-3 [&>th]:font-medium">
            <th scope="col" className="w-[28%] @max-3xl:w-auto">Proyek</th>
            <th scope="col" className={cn('w-[22%]', WIDE)}>Sumber</th>
            <th scope="col" className={WIDE}>Hasil</th>
            <th scope="col" className="w-[22%] @max-3xl:w-px @max-3xl:whitespace-nowrap">Eksekusi terakhir</th>
          </tr>
        </thead>
        {groups.map((g) => [
          <tbody key={g.key}>
            <tr className="border-t border-border-strong"><th scope="rowgroup" colSpan={4} className="px-3 pt-4 pb-1.5 text-left font-bold text-t1">{g.title} <span className="ml-1 font-normal text-t3 tabular-nums">{g.jobs.length}</span></th></tr>
          </tbody>,
          ...g.jobs.map((j) => <Entry key={j.id} j={j} />),
        ])}
      </table>
    </div>
  )
}

function Entry({ j }: { j: JobListItem }) {
  const last = j.last_run
  const files = j.files ?? []
  const rows = Object.entries(last?.rows ?? {})
  const behind = last?.ref && j.spec_version && last.ref !== `v${j.spec_version}`
  const needs = j.error ? [] : needsOf(j)
  return (
    <tbody aria-label={j.title || j.id} className="cursor-pointer border-t hover:bg-raised/60" onClick={() => go(j.id)}>
      <tr>
        <td className={CELL}>
          <a className="block font-bold break-words text-t1 no-underline underline-offset-4 hover:underline" href={`#/${encodeURIComponent(j.id)}/flow`}
            onPointerEnter={prefetchFlow} onFocus={prefetchFlow} onClick={(e) => e.stopPropagation()}>{j.title || j.id}</a>
          {j.title && j.title !== j.id && <span className="block truncate text-caption text-t3">{j.id}</span>}
        </td>
        {j.error ? <td colSpan={3} className="p-0"><ErrorBox error={j.error} /></td> : (
          <>
            <td className={cn(CELL, 'text-t2', WIDE)} title={files.map((f) => f.filename).join(', ') || undefined}>
              {files.length ? files.slice(0, 2).map((f) => <span key={f.id} className="block truncate">{f.filename}</span>) : <span className="text-t3">belum ada file</span>}
              {files.length > 2 && <span className="text-caption text-t3">dan {files.length - 2} lagi</span>}
            </td>
            <td className={cn(CELL, WIDE)}>
              {rows.length ? (
                <ul aria-label="Output" className="m-0 list-none p-0">
                  {rows.slice(0, 2).map(([name, n]) => (
                    <li key={name} className="flex items-baseline gap-2">
                      <ArrowRight className="size-3.5 flex-none translate-y-0.5 text-t3" aria-hidden />
                      <span className="min-w-0 truncate text-t1" title={name}>{name}</span>
                      <span className="ml-auto flex-none text-t2 tabular-nums">{fmtNum(n)} baris</span>
                    </li>
                  ))}
                  {rows.length > 2 && <li className="pl-5.5 text-caption text-t3">dan {rows.length - 2} lagi</li>}
                </ul>
              ) : <span className="text-t3">{last ? 'tidak ada yang ditulis' : 'belum ada'}</span>}
            </td>
            <td className={CELL}>
              {last ? (
                <>
                  <RunStatusBadge view={summaryLevel(last)} className="text-body" />
                  <span className="block text-caption whitespace-nowrap text-t3 tabular-nums">{last.ref ? `${last.ref} · ` : ''}{fmtTime(last.at)}</span>
                  {behind && <span className="block text-caption text-t2">spec v{j.spec_version} belum dijalankan</span>}
                </>
              ) : <span className="text-t2">{j.spec_version ? `spec v${j.spec_version} siap` : 'belum ada pipeline'}</span>}
            </td>
          </>
        )}
      </tr>
      {needs.map((n) => (
        <tr key={n.key}>
          <td colSpan={4} className="px-3 pb-2.5">
            <span className="flex items-baseline gap-2">
              <n.icon className={cn('size-3.5 flex-none translate-y-0.5', n.tone)} aria-hidden />
              <span className="min-w-0 text-t1">{n.text}{' '}
              <a href={`#/${encodeURIComponent(j.id)}/${n.tab}`} onClick={(e) => e.stopPropagation()} className="tap ml-1 inline-flex items-center font-medium" aria-label={`${n.action}: ${j.title || j.id}`}>{n.action}</a></span>
            </span>
          </td>
        </tr>
      ))}
    </tbody>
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
    <form noValidate className="mx-4 mb-5 flex flex-none flex-wrap items-start gap-4 border border-border-strong bg-surface p-4 sm:mx-8" onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onDone() }} aria-label="Proyek baru">
      <Field label="Judul" htmlFor="np-title" className="w-full sm:w-80" hint="Nama yang tampil di daftar proyek">
        <Input id="np-title" autoFocus value={title} placeholder="Penjualan bulanan 2026"
          onChange={(e) => { setTitle(e.target.value); if (!idTouched.current) { setId(suggestId(e.target.value)); setErr('') } }} />
      </Field>
      <Field label="ID" htmlFor="np-id" className="w-full sm:w-60" error={shownIdErr || undefined} hint="huruf kecil, angka, -; dipakai di alamat dan folder">
        <Input id="np-id" value={id} placeholder="penjualan-2026" required pattern="[a-z0-9-]+" aria-invalid={!!shownIdErr || undefined}
          onChange={(e) => { idTouched.current = true; setId(e.target.value.toLowerCase()); setErr('') }} />
      </Field>
      <div className="flex gap-2 sm:pt-[22px]">
        <Button size="md" type="submit" disabled={busy}>{busy ? 'Membuat...' : 'Buat proyek'}</Button>
        <Button size="md" variant="ghost" type="button" onClick={() => onDone()} disabled={busy}>Batal</Button>
      </div>
    </form>
  )
}
