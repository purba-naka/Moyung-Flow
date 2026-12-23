import { Check, ChevronDown, Columns3, FileUp, Info, Plus, Search, TableProperties, TriangleAlert, X } from 'lucide-react'
import { Suspense, lazy, useMemo, useState } from 'react'
import { api, type FileRef } from '../api'
import { tableIssues, totalRow, type Issue, type RowQuery } from '../columnFacts'
import { fmtNum, useAsync, useNarrow, useStoredFlag } from '../lib'
import type { JobCtx } from '../route'
import { Empty, ErrorBox, Loading, NativeSelect } from '../ui'
import { SideBar } from '@/components/SideBar'
import { FileItem, UploadDialog } from '@/components/discovery/Files'
import { ColumnPanel } from '@/components/explore/ColumnPanel'
import { RepairNotice } from '@/components/explore/RepairNotice'
import { NEW_VIEW, SourceGrid, type GridColumn, type GridView } from '@/components/explore/SourceGrid'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const FileDetails = lazy(() => import('@/components/explore/FileDetails'))
const WORKBOOK = new Set(['xlsx', 'xlsm', 'excel'])
const isWorkbook = (f: FileRef) => f.kind == null || WORKBOOK.has(f.kind)

/** Is this file read correctly, and what is in it? The answer first, the data right under it. */
export function DiscoveryPage({ job, reload }: JobCtx) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  // A file that was just added is the one to look at.
  const [seen, setSeen] = useState(job.files.length)
  if (job.files.length !== seen) { setSeen(job.files.length); if (job.files.length > seen) setChosen(`F${job.files.length}`) }
  const file = chosen ?? (job.files.length ? 'F1' : '')
  const picked = job.files[Number(file.slice(1)) - 1]
  const upload = <UploadDialog open={uploading} onOpenChange={setUploading} jobId={job.id} onDone={() => { setUploading(false); reload() }} />
  if (!picked) {
    return (
      <section className="flex min-w-0 flex-1 flex-col">
        <Empty center icon={FileUp} title="Unggah file dulu" action={<Button size="md" onClick={() => setUploading(true)}><Plus />Unggah file</Button>}>
          Excel, CSV, Parquet, atau JSON. Setelah diunggah, isinya langsung tampil di sini beserta hal yang perlu dicek.
        </Empty>
        {upload}
      </section>
    )
  }
  return (
    <>
      <Workspace key={`${file}:${picked.sha256}`} job={job} reload={reload} file={file} f={picked} onPick={setChosen} onUpload={() => setUploading(true)} />
      {upload}
    </>
  )
}

type FileProps = { job: JobCtx['job']; reload: () => void; file: string; f: FileRef; onPick: (file: string) => void; onUpload: () => void }

/** A workbook needs one of its tables chosen first; the first one is chosen until the person picks another. */
function Workspace(p: FileProps) {
  const workbook = isWorkbook(p.f)
  const [sheet, setSheet] = useState('')
  const [region, setRegion] = useState('')
  const book = useAsync(async () => (workbook ? api.fileTables(p.job.id, p.file, sheet) : null), [p.job.id, p.f.sha256, sheet])
  if (!workbook) return <FileTable {...p} tableRef={p.file} />
  const tables = book.data?.tables ?? []
  const at = tables.find((t) => t.ref === region) ?? tables[0]
  const picker = book.data && (
    <>
      {book.data.sheets.length > 1 && (
        <label className="flex min-w-0 items-center gap-2 text-body text-t2">Lembar
          <NativeSelect className="h-[var(--control-h)] w-auto max-w-56 bg-surface" value={book.data.sheet ?? ''} onChange={(e) => { setSheet(e.target.value); setRegion('') }}>
            {book.data.sheets.map((s) => <option key={s.id} value={s.id}>{s.name}{s.hidden ? ' (tersembunyi)' : ''}</option>)}
          </NativeSelect>
        </label>
      )}
      {tables.length > 1 && (
        <label className="flex min-w-0 items-center gap-2 text-body text-t2">Tabel
          <NativeSelect className="h-[var(--control-h)] w-auto max-w-56 bg-surface" value={at?.ref} onChange={(e) => setRegion(e.target.value)}>
            {tables.map((t) => <option key={t.ref} value={t.ref}>{t.range}, {fmtNum(t.rows)} baris</option>)}
          </NativeSelect>
        </label>
      )}
    </>
  )
  if (at) return <FileTable key={at.ref} {...p} tableRef={at.ref} picker={picker} />
  return (
    <section className="flex min-w-0 flex-1 flex-col">
      <FileHeader {...p} picker={picker} />
      {book.error ? <ErrorBox error={book.error} onRetry={book.reload} /> : !book.data ? <Loading />
        : <Empty title="Tidak ada tabel di lembar ini">Pilih lembar lain. Tabel dikenali dari baris judul kolom dengan data di bawahnya.</Empty>}
    </section>
  )
}

const CHOICES: [RowQuery['strategy'], string][] = [
  ['head_tail', 'Awal dan akhir'], ['head', 'Dari awal'], ['tail', 'Dari akhir'], ['random', 'Acak'], ['duplicates', 'Baris ganda'], ['where', 'Dengan syarat'],
]
const SIZES = [20, 50, 100, 200]
const START: RowQuery = { strategy: 'head_tail' }

function FileTable({ tableRef, picker, ...p }: FileProps & { tableRef: string; picker?: React.ReactNode }) {
  const { job, file, f } = p
  const [query, setQuery] = useState<RowQuery>(START)
  const [n, setN] = useState(50)
  const [find, setFind] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [view, setView] = useState<GridView>(NEW_VIEW)
  const [dismissed, setDismissed] = useStoredFlag(`repair:${f.sha256}`)
  const [saved, setSaved] = useState<number | null | undefined>(undefined)
  const deps = [job.id, f.sha256, tableRef]

  const waiting = query.strategy === 'where' && !query.where
  const res = useAsync(async () => (waiting ? null : api.fileRows(job.id, file, { ref: tableRef, strategy: query.strategy, n, column: query.column, where: query.where })), [...deps, waiting ? 'wait' : query, n])
  const tail = useAsync(() => api.fileRows(job.id, file, { ref: tableRef, strategy: 'tail', n: 5 }), deps)
  const profile = useAsync(() => api.profile(job.id, file, tableRef), deps)
  const repair = useAsync(async () => (f.kind === 'csv' ? (await api.fileRepair(job.id, file)).found : null), [...deps, job.spec_version])

  const p0 = profile.data
  const found = dismissed || saved !== undefined ? null : repair.data
  // While the headings are wrong, notes about single columns only distract from that.
  const issues = useMemo(() => (found || !p0 ? [] : [...tableIssues(p0), ...totalRow(tail.data)]), [found, p0, tail.data])
  const heads = res.data?.columns ?? p0?.columns
  const columns = useMemo<GridColumn[]>(() => {
    const prof = new Map((p0?.columns ?? []).map((c) => [c.name, { ...c, rows: p0!.rows }]))
    return (heads ?? []).map((c, i) => ({ id: `c${i}`, name: c.name, type: c.type, profile: prof.get(c.name), issues: issues.filter((x) => x.column === c.name).map((x) => x.text) }))
  }, [heads, p0, issues])
  const rows = useMemo(() => {
    const t = find.trim().toLowerCase()
    return (res.data?.rows ?? []).map((cells, i) => ({ n: res.data!.positions[i] ?? i + 1, cells })).filter((r) => !t || r.cells.some((v) => String(v ?? '').toLowerCase().includes(t)))
  }, [res.data, find])

  const narrow = useNarrow()
  const show = (q: RowQuery) => { setQuery(q); setFind(''); setView((v) => ({ ...v, sorting: [] })) }
  const open = (i: Issue) => { const id = columns.find((c) => c.name === i.column)?.id; if (id && !(narrow && i.query)) setSelected(id); if (i.query) show(i.query) }
  const current = columns.find((c) => c.id === selected)
  const hidden = columns.filter((c) => view.columnVisibility[c.id] === false)
  const setVisible = (id: string, on: boolean) => { setView((v) => ({ ...v, columnVisibility: { ...v.columnVisibility, [id]: on } })); if (!on && id === selected) setSelected(null) }
  const pinned = !!current && (view.columnPinning.start ?? []).includes(current.id)
  const pin = (id: string) => setView((v) => { const now = v.columnPinning.start ?? []; return { ...v, columnPinning: { ...v.columnPinning, start: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] } } })

  const total = res.data?.total ?? p0?.rows
  const error = res.error ?? profile.error
  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col">
        <FileHeader {...p} picker={picker}
          facts={total != null && columns.length > 0 ? `${fmtNum(total)} baris, ${columns.length} kolom` : undefined}
          verdict={profile.error && res.data ? <span className="text-warning">Ringkasan kolom gagal dihitung. <Button variant="link" size="sm" className="h-auto p-0 text-body" onClick={profile.reload}>Coba lagi</Button></span>
            : !p0 || repair.loading ? null : <Verdict issues={issues} misread={!!found} onOpen={open} />} />
        {found && <RepairNotice job={job.id} file={file} found={found} onDismiss={() => setDismissed(true)} onSaved={(v) => { setSaved(v); p.reload() }} />}
        {saved !== undefined && (
          <p role="status" className="m-0 mx-4 mb-3 flex flex-wrap items-center gap-x-2 border border-l-[3px] border-border-strong border-l-success bg-surface px-4 py-2.5 text-body text-t1 sm:mx-6">
            <Check className="size-4 text-success" aria-hidden />Pipeline {saved ? `v${saved}` : 'baru'} membaca file ini dengan benar. Di bawah tetap isi asli file.
            <a className="tap inline-flex items-center font-medium" href={`#/${encodeURIComponent(job.id)}/approvals`}>Tinjau dan setujui</a>
          </p>
        )}

        {error && !res.data ? <ErrorBox error={error} onRetry={() => { res.reload(); profile.reload() }} /> : (
          <>
            <div role="group" aria-label="Baris yang ditampilkan" className="flex flex-wrap items-center gap-2 px-4 pb-2.5 sm:px-6">
              {query.label ? (
                <span className="inline-flex h-[var(--control-h)] min-w-0 items-center gap-1 border border-t1 bg-surface pl-2.5 text-body text-t1 max-md:h-11">
                  <span className="truncate">Hanya {query.label}</span>
                  <Button variant="ghost" size="icon-sm" aria-label="Tampilkan semua baris lagi" onClick={() => show(START)}><X /></Button>
                </span>
              ) : (
                <NativeSelect aria-label="Baris mana" className="h-[var(--control-h)] w-auto bg-surface max-md:h-11" value={query.strategy} onChange={(e) => show({ strategy: e.target.value as RowQuery['strategy'] })}>
                  {CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </NativeSelect>
              )}
              {query.strategy === 'where' && !query.label && <Condition onApply={(where) => setQuery({ strategy: 'where', where })} />}
              <NativeSelect aria-label="Berapa baris" className="h-[var(--control-h)] w-auto bg-surface max-md:h-11" value={n} onChange={(e) => setN(Number(e.target.value))}>
                {SIZES.map((k) => <option key={k} value={k}>{k} baris</option>)}
              </NativeSelect>
              <span className="text-body text-t2" role="status">{res.data ? scope(res.data.matched, res.data.rows.length, res.data.total, rows.length, !!find.trim(), query) : ''}</span>
              <span className="ml-auto flex items-center gap-2 max-md:ml-0 max-md:w-full">
                <span className="relative w-52 max-md:flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-t3" aria-hidden />
                  <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Cari di baris ini" aria-label="Cari di baris yang tampil" className="h-[var(--control-h)] bg-surface pl-8 text-body max-md:h-11" />
                </span>
                <Popover>
                  <PopoverTrigger asChild><Button variant="outline" size="md"><Columns3 />Kolom{hidden.length > 0 && ` (${hidden.length} disembunyikan)`}</Button></PopoverTrigger>
                  <PopoverContent align="end" className="max-h-96 w-64 overflow-auto rounded-control p-2">
                    <fieldset className="m-0 border-0 p-0"><legend className="sr-only">Kolom yang tampil</legend>
                      {columns.map((c) => (
                        <label key={c.id} className="flex min-h-8 cursor-pointer items-center gap-2 px-2 text-body text-t1 hover:bg-raised max-md:min-h-11">
                          <Checkbox checked={view.columnVisibility[c.id] !== false} onCheckedChange={(v) => setVisible(c.id, v === true)} /><span className="min-w-0 truncate">{c.name}</span>
                        </label>
                      ))}
                    </fieldset>
                    {hidden.length > 0 && <Button variant="ghost" size="md" className="mt-1 w-full" onClick={() => setView((v) => ({ ...v, columnVisibility: {} }))}>Tampilkan semua</Button>}
                  </PopoverContent>
                </Popover>
              </span>
            </div>
            {res.error ? <ErrorBox error={res.error} onRetry={res.reload} />
              : waiting ? <p className="m-0 border-t px-4 py-6 text-body text-t2 sm:px-6">Tulis syarat seperti <code className="font-mono">"Qty" &lt; 0</code>, lalu tekan Terapkan.</p>
              : !res.data ? <Loading />
              : <SourceGrid columns={columns} rows={rows} selected={selected} onSelect={(id) => setSelected((s) => (s === id ? null : id))} view={view} onView={setView} label={`Isi ${f.filename}`} />}
          </>
        )}
      </section>
      <SideBar id="explore-column" label="ringkasan kolom" ariaLabel="Ringkasan kolom" side="right" icon={TableProperties} defaultWidth="md" open={!!current?.profile} onOpenChange={(o) => { if (!o) setSelected(null) }}>
        {current?.profile && <ColumnPanel key={current.id} c={current.profile} rows={p0!.rows} pinned={pinned} onPin={() => pin(current.id)} onHide={() => setVisible(current.id, false)} onShow={(q) => { show(q); if (narrow) setSelected(null) }} onClose={() => setSelected(null)} />}
      </SideBar>
    </>
  )
}

function scope(matched: number, shown: number, total: number, visible: number, searching: boolean, q: RowQuery) {
  if (searching) return `${fmtNum(visible)} dari ${fmtNum(shown)} baris yang tampil`
  if (['duplicates', 'nulls', 'where'].includes(q.strategy)) return shown < matched ? `${fmtNum(shown)} dari ${fmtNum(matched)} baris yang cocok` : `${fmtNum(matched)} dari ${fmtNum(total)} baris cocok`
  return shown < total ? `dari ${fmtNum(total)} baris` : 'semua baris'
}

/** The answer to "is this file fine?", with each problem one click from its rows. */
function Verdict({ issues, misread, onOpen }: { issues: Issue[]; misread: boolean; onOpen: (i: Issue) => void }) {
  const [all, setAll] = useState(false)
  if (misread) return null
  if (!issues.length) return <span className="inline-flex items-center gap-1.5 text-success"><Check className="size-4" aria-hidden />Tidak ada yang perlu dicek</span>
  const shown = all ? issues : issues.slice(0, 3)
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="inline-flex items-center gap-1.5 font-medium text-warning"><TriangleAlert className="size-4" aria-hidden />{issues.length} hal perlu dicek:</span>
      {shown.map((i) => (
        <button key={`${i.column}:${i.text}`} type="button" onClick={() => onOpen(i)} className="tap cursor-pointer border-0 bg-transparent p-0 text-left text-body text-link underline-offset-4 hover:underline">
          {i.column ? `${i.column}: ${i.text}` : i.text}
        </button>
      ))}
      {issues.length > 3 && <button type="button" onClick={() => setAll(!all)} className="tap cursor-pointer border-0 bg-transparent p-0 text-body text-t2 hover:text-t1">{all ? 'Ringkas' : `${issues.length - 3} lagi`}</button>}
    </span>
  )
}

function FileHeader({ job, file, f, onPick, onUpload, picker, facts, verdict }: FileProps & { picker?: React.ReactNode; facts?: string; verdict?: React.ReactNode }) {
  const [details, setDetails] = useState(false)
  const [list, setList] = useState(false)
  const [q, setQ] = useState('')
  const many = job.files.length > 1
  const count = new Map<string, number>()
  for (const x of job.files) count.set(x.filename, (count.get(x.filename) ?? 0) + 1)
  return (
    <header className="flex flex-none flex-wrap items-start gap-x-4 gap-y-2 px-4 pt-4 pb-3 sm:px-6">
      <div className="min-w-0 flex-1 basis-72">
        <h1 className="m-0 text-xl leading-tight font-bold tracking-tight wrap-anywhere text-t1">
          {many ? (
            <Popover open={list} onOpenChange={setList}>
              <PopoverTrigger asChild>
                <button type="button" title="Ganti file" className="-ml-2 inline-flex max-w-full cursor-pointer items-center gap-1.5 border-0 bg-transparent px-2 py-0.5 text-left hover:bg-raised">
                  <span className="min-w-0 wrap-anywhere">{f.filename}</span><ChevronDown className="size-4 flex-none text-t2" aria-hidden />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" aria-label="Ganti file" className="max-h-[70vh] w-80 overflow-auto rounded-control p-2">
                {job.files.length > 6 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari file" aria-label="Cari file" className="mb-2 h-8 text-body" />}
                {job.files.map((x, i) => x.filename.toLowerCase().includes(q.toLowerCase()) && (
                  <FileItem key={x.id} jobId={job.id} f={x} index={i} on={file === `F${i + 1}`} duplicate={(count.get(x.filename) ?? 0) > 1} onSelect={() => { setList(false); onPick(`F${i + 1}`) }} />
                ))}
              </PopoverContent>
            </Popover>
          ) : f.filename}
        </h1>
        <p className="m-0 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-t2">
          {facts && <span>{facts}</span>}
          {verdict}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {picker}
        <Button variant="ghost" size="md" className="text-t2" onClick={() => setDetails(true)}><Info />Rincian</Button>
        <Button variant="outline" size="md" onClick={onUpload}><Plus />Unggah</Button>
      </div>
      {details && <Suspense fallback={null}><FileDetails job={job.id} file={file} name={f.filename} sha={f.sha256} workbook={isWorkbook(f)} onClose={() => setDetails(false)} /></Suspense>}
    </header>
  )
}

/** Sent on Enter or Terapkan, not on every keystroke: each one is a query. */
function Condition({ onApply }: { onApply: (v: string) => void }) {
  const [draft, setDraft] = useState('')
  return (
    <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onApply(draft.trim()) }}>
      <Input aria-label="Syarat" className="h-[var(--control-h)] w-56 bg-surface font-mono text-body max-md:h-11" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={'"Qty" < 0'} autoFocus />
      <Button type="submit" variant="outline" size="md" disabled={!draft.trim()}>Terapkan</Button>
    </form>
  )
}
