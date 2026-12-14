import { SelHighlight } from '@/components/fx'
import { CircleAlert, FileJson, FileSpreadsheet, FileText, Upload as UploadIcon, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type FileRef } from '@/api'
import { fileStats, TABULAR_KINDS } from '@/discovery'
import { fmtNum, toast } from '@/lib'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Tip } from '@/components/tip'
import { Callout, Field } from '@/ui'
import { cn } from '@/utils'

const KIND_ICON: Record<string, LucideIcon> = {
  csv: FileText, tsv: FileText, parquet: FileSpreadsheet, json: FileJson, jsonl: FileJson, xlsx: FileSpreadsheet, xlsm: FileSpreadsheet, excel: FileSpreadsheet,
}
const KIND_TONE: Record<string, string> = {
  csv: 'text-link bg-link/10', tsv: 'text-link bg-link/10', parquet: 'text-teal bg-teal/10', json: 'text-agent bg-agent/10',
  jsonl: 'text-agent bg-agent/10', xlsx: 'text-success bg-success/10', xlsm: 'text-success bg-success/10', excel: 'text-success bg-success/10',
}

function useStats(jobId: string, f: FileRef, ref: string) {
  const kind = f.kind ?? 'xlsx'
  const [stats, setStats] = useState<{ rows: number; columns: number } | null>(null)
  useEffect(() => {
    if (!TABULAR_KINDS.has(kind)) return
    let live = true
    fileStats(f.sha256, () => api.tool(jobId, 'workbook_map', { file: ref }).then((r) => String(r.text ?? '')))
      .then((s) => { if (live) setStats(s) })
    return () => { live = false }
  }, [jobId, f.sha256, kind, ref])
  return stats
}

export function FileItem({ jobId, f, index, on, duplicate, onSelect }: {
  jobId: string; f: FileRef; index: number; on: boolean; duplicate: boolean; onSelect: () => void
}) {
  const ref = `F${index + 1}`
  const kind = f.kind ?? 'xlsx'
  const Icon = KIND_ICON[kind] ?? FileText
  const stats = useStats(jobId, f, ref)
  return (
    <Tip side="right" content={<span className="font-mono">{ref} · sha {f.sha256.slice(0, 16)}</span>}>
      <button
        aria-pressed={on}
        onClick={onSelect}
        className={cn(
          'relative isolate flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors',
          !on && 'hover:bg-raised/60',
        )}
      >
        {on && <SelHighlight id="file-sel" />}
        <span className={cn('grid size-8 flex-none place-items-center rounded-md', KIND_TONE[kind] ?? 'bg-raised text-t3')}><Icon className="size-4" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-body font-medium text-t1">{f.filename}</span>
            {duplicate && <span className="flex-none font-mono text-micro text-t3">{ref}</span>}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 text-caption text-t3">
            <span className="font-mono uppercase">{kind}</span>
            {stats && <><span aria-hidden>·</span><span className="tabular-nums">{fmtNum(stats.rows)} baris</span><span aria-hidden>·</span><span className="tabular-nums">{stats.columns} kolom</span></>}
            {!stats && !duplicate && <><span aria-hidden>·</span><span className="font-mono">{ref}</span></>}
          </span>
        </span>
      </button>
    </Tip>
  )
}

export const ACCEPT = '.xlsx,.xlsm,.csv,.tsv,.parquet,.json,.jsonl'

export function UploadDialog({ open, onOpenChange, jobId, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; jobId: string; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [role, setRole] = useState('')
  const [busy, setBusy] = useState(false)
  const [drag, setDrag] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const send = async (dropped?: File) => {
    if (busy) return
    const f = dropped ?? input.current?.files?.[0]
    if (!f) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.upload(jobId, f, role || f.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_'))
      toast(String(r.text ?? 'terunggah').split('\n')[0])
      setRole('')
      onDone()
    } catch (e) { setError(String((e as Error)?.message ?? e)) } finally {
      setBusy(false)
      if (input.current) input.current.value = ''
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!busy) { if (!o) setError(null); onOpenChange(o) } }}>
      <DialogContent className="border-input bg-surface sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-title">Unggah file sumber</DialogTitle>
          <DialogDescription className="text-body text-t2">State job menyimpan hash file, bukan isinya.</DialogDescription>
        </DialogHeader>
        <Field label="Role" htmlFor="upload-role" hint="Kosongkan untuk memakai nama file. Role yang sama menggantikan file lama (rebind).">
          <Input id="upload-role" className="font-mono" value={role} onChange={(e) => setRole(e.target.value)} placeholder="dari nama file" />
        </Field>
        <label
          className={cn(
            'flex cursor-pointer flex-col items-center gap-2 rounded-lg border border-dashed border-input bg-canvas px-4 py-8 text-center text-body text-t2 transition-colors hover:border-link/60 hover:bg-raised/40 has-[:focus-visible]:border-ring has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/40',
            drag && 'border-link bg-link/[0.06]',
            busy && 'cursor-progress opacity-70',
          )}
          onDragOver={(e) => { e.preventDefault(); setDrag(true) }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files[0]; if (f) send(f) }}
        >
          <input ref={input} type="file" accept={ACCEPT} onChange={() => send()} disabled={busy} className="sr-only" />
          <span className="grid size-11 place-items-center rounded-full bg-link/10 text-link"><UploadIcon className="size-5" /></span>
          <span className="font-medium text-t1">{busy ? 'Mengunggah...' : 'Tarik file ke sini atau klik untuk memilih'}</span>
          <span className="flex flex-wrap justify-center gap-1">
            {ACCEPT.split(',').map((x) => <Badge key={x} variant="neutral" className="font-mono text-micro">{x}</Badge>)}
          </span>
        </label>
        {error && (
          <Callout tone="error" icon={CircleAlert} role="alert">
            <span className="text-body">{error}</span>
          </Callout>
        )}
      </DialogContent>
    </Dialog>
  )
}
