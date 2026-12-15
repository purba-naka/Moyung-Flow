import { FileOutput, Workflow } from 'lucide-react'
import { api } from '@/api'
import { fmtDur, fmtNum, fmtTime, useAsync } from '@/lib'
import { go, type JobCtx } from '@/route'
import { Empty, ErrorBox, Loading } from '@/ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

/** Outputs the last run actually wrote (from its report), plus the ones it skipped. Nothing is inferred. */
export function OutputsPanel({ job }: JobCtx) {
  const last = useAsync(() => api.lastRun(job.id), [job.id, job.runs.length])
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
  const blocked = Object.entries(r.blocked ?? {})
  const run = job.runs.at(-1)
  return (
    <div className="min-w-0 flex-1 overflow-auto px-6 py-5">
      <p className="m-0 mb-3 text-caption text-t2">
        Dari eksekusi <span className="font-mono">{r.ref}</span>{run ? ` · ${fmtTime(run.at)}` : ''} · {fmtDur(r.seconds)}.
        Output ditulis ke folder proyek; aplikasi tidak memuatnya ke warehouse.
      </p>
      <div className="overflow-x-auto rounded-panel border bg-surface">
        <Table>
          <TableHeader><TableRow>
            <TableHead>OUTPUT</TableHead><TableHead>FORMAT</TableHead><TableHead className="text-right">BARIS</TableHead>
            <TableHead className="text-right">KOLOM</TableHead><TableHead>LOKASI</TableHead><TableHead>STATUS</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {r.outputs.map((o) => (
              <TableRow key={o.name}>
                <TableCell className="font-mono text-xs text-t1">{o.name}</TableCell>
                <TableCell><Badge variant="neutral" className="font-mono">{o.format}</Badge></TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">{fmtNum(o.rows)}</TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">{o.columns}</TableCell>
                <TableCell className="max-w-[360px] truncate font-mono text-xs text-t2" title={o.path}>{o.path}</TableCell>
                <TableCell><Badge variant="success" dot>Ditulis</Badge></TableCell>
              </TableRow>
            ))}
            {blocked.map(([name, why]) => (
              <TableRow key={name}>
                <TableCell className="font-mono text-xs text-t1">{name}</TableCell>
                <TableCell colSpan={4} className="text-caption text-t2">Ditahan oleh pemeriksaan: <span className="font-mono">{why.join(', ')}</span></TableCell>
                <TableCell><Badge variant="error" dot>Dilewati</Badge></TableCell>
              </TableRow>
            ))}
            {!r.outputs.length && !blocked.length && (
              <TableRow><TableCell colSpan={6} className="text-center text-body text-t2">Eksekusi ini tidak menulis output.</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
