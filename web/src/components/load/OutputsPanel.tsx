import { ChevronRight, FileOutput, Workflow } from 'lucide-react'
import { useState } from 'react'
import { api } from '@/api'
import { fmtDur, fmtNum, fmtTime, useAsync } from '@/lib'
import { go, type JobCtx } from '@/route'
import { Empty, ErrorBox, Loading } from '@/ui'
import { KindLabel } from '@/components/FlowNode/KindMark'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { OutputView } from './OutputView'

/** Outputs the last run actually wrote (from its report), plus the ones it skipped. Nothing is inferred. */
export function OutputsPanel({ job }: JobCtx) {
  const last = useAsync(() => api.lastRun(job.id), [job.id, job.runs.length])
  const [open, setOpen] = useState<string | null>(null)
  if (last.loading && !last.data) return <Loading />
  if (last.error) return <ErrorBox error={last.error} onRetry={last.reload} />
  const r = last.data?.report
  if (!r) {
    return (
      <Empty center icon={FileOutput} title="Belum ada hasil data" action={<Button size="md" variant="outline" onClick={() => go(job.id, 'flow')}><Workflow />Buka Alur</Button>}>
        Hasil muncul di sini setelah pipeline dijalankan dari Alur.
      </Empty>
    )
  }
  // A run that rewrote the outputs closes a viewer whose output is gone.
  if (open && r.outputs.some((o) => o.name === open)) return <OutputView jobId={job.id} name={open} report={r} onBack={() => setOpen(null)} />
  const blocked = Object.entries(r.blocked ?? {})
  const run = job.runs.at(-1)
  return (
    <div className="min-w-0 flex-1 overflow-auto px-4 py-5 sm:px-6">
      <p className="m-0 mb-3 text-caption text-t2">
        Dari eksekusi <span className="font-mono">{r.ref}</span>{run ? ` · ${fmtTime(run.at)}` : ''} · {fmtDur(r.seconds)}.
        Output ditulis ke folder proyek; aplikasi tidak memuatnya ke warehouse. Pilih output untuk melihat isi, profil, dan rekonsiliasinya.
      </p>
      <div className="overflow-x-auto rounded-panel border bg-surface">
        <Table>
          <TableHeader><TableRow>
            <TableHead>OUTPUT</TableHead><TableHead>FORMAT</TableHead><TableHead className="text-right">BARIS</TableHead>
            <TableHead className="text-right">KOLOM</TableHead><TableHead>LOKASI</TableHead><TableHead>STATUS</TableHead>
            <TableHead className="w-0"><span className="sr-only">Aksi</span></TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {r.outputs.map((o) => (
              <TableRow key={o.name} className="group cursor-pointer hover:bg-raised/60" onClick={() => setOpen(o.name)}>
                <TableCell className="font-mono text-xs text-t1">{o.name}</TableCell>
                <TableCell><KindLabel category="output" kind={o.format} /></TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">{fmtNum(o.rows)}</TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">{o.columns}</TableCell>
                <TableCell className="max-w-[360px] truncate font-mono text-xs text-t2" title={o.path}>{o.path}</TableCell>
                <TableCell><Badge variant="success" dot>Ditulis</Badge></TableCell>
                <TableCell className="pr-3 text-right">
                  <Button variant="outline" size="md" onClick={(e) => { e.stopPropagation(); setOpen(o.name) }} aria-label={`Lihat data ${o.name}`}>
                    Lihat data<ChevronRight />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
            {blocked.map(([name, why]) => (
              <TableRow key={name}>
                <TableCell className="font-mono text-xs text-t1">{name}</TableCell>
                <TableCell colSpan={4} className="text-caption text-t2">Ditahan oleh pemeriksaan: <span className="font-mono">{why.join(', ')}</span></TableCell>
                <TableCell><Badge variant="error" dot>Dilewati</Badge></TableCell>
                <TableCell className="pr-3 text-right text-caption text-t3">tidak ada file</TableCell>
              </TableRow>
            ))}
            {!r.outputs.length && !blocked.length && (
              <TableRow><TableCell colSpan={7} className="text-center text-body text-t2">Eksekusi ini tidak menulis output.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
