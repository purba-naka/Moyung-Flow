import { FileSpreadsheet, Layers, Table2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { NativeSelect } from '@/ui'
import { api, type FileRef, type Job } from '../../api'
import { fmtNum, useAction, useAsync } from '../../lib'

type Add = (name: string, source: Record<string, unknown>) => void
const ROW = 'flex w-full cursor-pointer items-center gap-3 rounded-control border-0 bg-transparent px-2 py-1.5 text-left text-body hover:bg-raised disabled:cursor-default disabled:opacity-60 max-md:min-h-11'

/** Picks an uploaded file, or one table of a workbook, as a table the pipeline starts from. */
export function SourcePicker({ job, onAdd, children }: { job: Job; onAdd: Add; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [book, setBook] = useState<{ file: FileRef; role: string } | null>(null)
  const files = Object.entries(job.roles ?? {}).flatMap(([role, id]) => { const file = job.files.find((f) => f.id === id); return file ? [{ role, file }] : [] })
  const add: Add = (name, source) => { setOpen(false); onAdd(name, source) }
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); setBook(null) }}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} aria-label="Tambah sumber" className="max-h-[min(26.25rem,var(--radix-popover-content-available-height))] w-[min(21.25rem,calc(100vw-24px))] overflow-auto p-1.5">
        {book ? <Tables jobId={job.id} {...book} onAdd={add} /> : files.length ? (
          <>
            <div className="px-2 pt-1.5 pb-1 text-caption font-medium text-t3">Mulai dari file</div>
            {files.map(({ role, file }) => (
              <button key={role} type="button" className={ROW} onClick={() => ((file.kind ?? 'excel') === 'excel' ? setBook({ file, role }) : add(role, { kind: file.kind, file_role: role }))}>
                <FileSpreadsheet className="size-4 flex-none text-t2" aria-hidden />
                <span className="min-w-0"><span className="block truncate font-medium text-t1">{role}</span><span className="block truncate text-caption text-t3">{file.filename}</span></span>
              </button>
            ))}
          </>
        ) : <p className="m-0 p-2 text-body text-t2">Belum ada file. Unggah dulu di Eksplorasi.</p>}
      </PopoverContent>
    </Popover>
  )
}

function Tables({ jobId, file, role, onAdd }: { jobId: string; file: FileRef; role: string; onAdd: Add }) {
  const [sheet, setSheet] = useState('')
  const [busy, act] = useAction()
  const res = useAsync(() => api.fileTables(jobId, file.id, sheet), [jobId, file.id, sheet])
  const sheets = res.data?.sheets ?? []
  const current = res.loading || res.error ? undefined : res.data
  const name = sheets.find((s) => s.id === current?.sheet)?.name
  const first = current?.tables[0]?.ref
  const options = useAsync(() => first && sheets.length > 1 ? api.sourceForRegion(jobId, first, role) : Promise.resolve(null), [jobId, first, role])
  const ready = options.loading || options.error ? null : options.data
  const combined = ready?.combined
  const pick = (ref: string) => act(async () => {
    const got = ref === first && ready ? ready : await api.sourceForRegion(jobId, ref, role)
    if (got.error || !got.text) throw new Error(got.error ?? 'Tabel ini tidak bisa dibaca')
    const source = JSON.parse(got.text)
    if (!name || source.sheet?.name !== name) throw new Error('Lembar berubah. Pilih ulang tabelnya.')
    onAdd(sheets.length > 1 ? name.toLowerCase() : role, source)
  })
  return (
    <>
      <div className="truncate px-2 pt-1.5 pb-1.5 text-body font-medium text-t1">{file.filename}</div>
      {sheets.length > 1 && (
        <div className="px-2 pb-1.5">
          <NativeSelect aria-label="Lembar" disabled={busy} value={sheet || res.data?.sheet || ''} onChange={(e) => setSheet(e.target.value)}>{sheets.map((s) => <option key={s.id} value={s.id}>{s.name}{s.hidden ? ' (tersembunyi)' : ''}</option>)}</NativeSelect>
        </div>
      )}
      {res.error ? <p className="m-0 p-2 text-body text-error">{(res.error as Error).message}</p>
        : !current ? <p className="m-0 p-2 text-body text-t2" role="status">Mencari tabel di lembar ini…</p>
          : current.tables.map((t) => (
            <button key={t.ref} type="button" className={ROW} disabled={busy} onClick={() => pick(t.ref)}>
              <Table2 className="size-4 flex-none text-t2" aria-hidden />
              <span className="min-w-0"><span className="block font-medium text-t1">{t.range}</span><span className="block text-caption text-t3">{fmtNum(t.rows)} baris, {t.columns} kolom</span></span>
            </button>
          ))}
      {combined && current && (
        <button type="button" className={ROW} disabled={busy} onClick={() => onAdd(role, combined.source)}>
          <Layers className="size-4 flex-none text-t2" aria-hidden />
          <span className="min-w-0"><span className="block font-medium text-t1">Gabungkan {fmtNum(combined.sheets.length)} lembar</span>
            <span className="block text-caption break-words text-t3">{combined.sheets.map((n) => sheets.some((s) => s.name === n && s.hidden) ? `${n} (tersembunyi)` : n).join(', ')}</span>
          </span>
        </button>
      )}
      {current && !current.tables.length && <p className="m-0 p-2 text-body text-t2">Tidak ada tabel di lembar ini.</p>}
    </>
  )
}
