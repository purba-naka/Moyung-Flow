import { Check, ChevronDown, FileUp, Info, Plus } from 'lucide-react'
import { Suspense, lazy, useState } from 'react'
import { api, type FileRef } from '../api'
import { fmtNum, useAsync, useStoredFlag } from '../lib'
import type { JobCtx } from '../route'
import { Empty, ErrorBox, Loading, NativeSelect } from '../ui'
import { FileItem, UploadDialog } from '@/components/discovery/Files'
import { RepairNotice } from '@/components/explore/RepairNotice'
import { ExplorerPanel, ExplorerTable, ExplorerVerdict, useExplorer } from '@/components/explore/TableExplorer'
import { Button } from '@/components/ui/button'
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

function FileTable({ tableRef, picker, ...p }: FileProps & { tableRef: string; picker?: React.ReactNode }) {
  const { job, file, f } = p
  const [dismissed, setDismissed] = useStoredFlag(`repair:${f.sha256}`)
  const [saved, setSaved] = useState<number | null | undefined>(undefined)
  const deps = [job.id, f.sha256, tableRef]
  const repair = useAsync(async () => (f.kind === 'csv' ? (await api.fileRepair(job.id, file)).found : null), [...deps, job.spec_version])
  const found = dismissed || saved !== undefined ? null : repair.data
  const ex = useExplorer({
    deps, quiet: !!found,
    rows: (q) => api.fileRows(job.id, file, { ref: tableRef, ...q }),
    profile: () => api.profile(job.id, file, tableRef),
  })
  return (
    <>
      <section className="flex min-w-0 flex-1 flex-col">
        <FileHeader {...p} picker={picker} facts={ex.facts} verdict={repair.loading ? null : <ExplorerVerdict ex={ex} />} />
        {found && <RepairNotice job={job.id} file={file} found={found} onDismiss={() => setDismissed(true)} onSaved={(v) => { setSaved(v); p.reload() }} />}
        {saved !== undefined && (
          <p role="status" className="m-0 mx-4 mb-3 flex flex-wrap items-center gap-x-2 border border-l-[3px] border-border-strong border-l-success bg-surface px-4 py-2.5 text-body text-t1 sm:mx-6">
            <Check className="size-4 text-success" aria-hidden />Pipeline {saved ? `v${saved}` : 'baru'} membaca file ini dengan benar. Di bawah tetap isi asli file.
            <a className="tap inline-flex items-center font-medium" href={`#/${encodeURIComponent(job.id)}/approvals`}>Tinjau dan setujui</a>
          </p>
        )}
        <ExplorerTable ex={ex} label={`Isi ${f.filename}`} />
      </section>
      <ExplorerPanel ex={ex} id="explore-column" />
    </>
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
