import { CircleX, TriangleAlert } from 'lucide-react'
import { Tip } from '@/components/tip'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/utils'
import { fmtDur, fmtNum } from '../../lib'
import { ticks, waterfall, type ExecRow } from '../../runModel'

const NUM = 'text-right font-mono tabular-nums'
const TYPE_VARIANT: Record<ExecRow['type'], 'info' | 'agent' | 'success' | 'teal' | 'warning'> = {
  source: 'info', step: 'agent', check: 'success', output: 'teal', ml: 'warning',
}
const ID_TICK = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 })
const dash = <span className="text-t3">—</span>

/** The one place the time column is laid out, so header labels and body grid lines share the same width. */
const TIME_PAD = 'px-3'
const TIME_TRACK = 'relative mr-5'

export function ExecutionTable({ rows, total }: { rows: ExecRow[]; total: number }) {
  const w = waterfall(rows, total)
  const tk = ticks(w.span)
  const pos = (t: number) => `${(t / w.span) * 100}%`
  const grid = (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {tk.map((t) => <span key={t} className="absolute inset-y-0 w-px bg-border/60" style={{ left: pos(t) }} />)}
    </div>
  )
  const bar = (key: string, from: number, len: number, tone: string, label: string) => (
    <Tip content={label}>
      <div
        tabIndex={0}
        aria-label={label}
        className={cn('absolute top-1/2 h-2.5 -translate-y-1/2 rounded-sm', tone)}
        style={{ left: pos(from), width: `${Math.max((len / w.span) * 100, 0.6)}%` }}
        data-bar={key}
      />
    </Tip>
  )
  return (
    <div className="overflow-hidden rounded-panel border bg-surface">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>NODE</TableHead>
            <TableHead>JENIS</TableHead>
            <TableHead className="text-right">BARIS MASUK</TableHead>
            <TableHead className="text-right">BARIS KELUAR</TableHead>
            <TableHead>PERUBAHAN</TableHead>
            <TableHead className="text-right">DURASI</TableHead>
            <TableHead className={cn('h-auto w-[30%] py-1.5', TIME_PAD)}>
              <div>WAKTU</div>
              <div className={cn(TIME_TRACK, '@container mt-1 h-4')} aria-hidden>
                {tk.map((t, i) => (
                  <span key={t} className={cn('absolute top-0 -translate-x-1/2 font-mono text-micro font-normal tracking-normal text-t3 normal-case tabular-nums', i > 0 && i < tk.length - 1 && 'hidden @[260px]:inline')} style={{ left: pos(t) }}>
                    {ID_TICK.format(t)} s
                  </span>
                ))}
              </div>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => {
            const bad = r.state === 'failed' || r.state === 'blocked'
            return (
              <TableRow key={r.key} data-state={r.state}>
                <TableCell className={cn('font-mono text-xs', bad ? 'text-error' : r.state === 'warned' ? 'text-warning' : 'text-t1')}>
                  <span className="inline-flex items-center gap-1.5">
                    {r.state === 'failed' && <CircleX className="size-3.5" aria-label="gagal" />}
                    {r.state === 'blocked' && <CircleX className="size-3.5" aria-label="dilewati" />}
                    {r.state === 'warned' && <TriangleAlert className="size-3.5" aria-label="peringatan" />}
                    {r.name}
                  </span>
                </TableCell>
                <TableCell><Badge variant={TYPE_VARIANT[r.type]} className="font-mono text-micro">{r.detail}</Badge></TableCell>
                <TableCell className={NUM}>{r.rowsIn == null ? dash : fmtNum(r.rowsIn)}</TableCell>
                <TableCell className={NUM}>{r.rowsOut == null ? dash : fmtNum(r.rowsOut)}</TableCell>
                <TableCell className={cn('font-mono text-xs whitespace-normal', r.change === '—' ? 'text-t3' : 'text-t1')}>{r.change}</TableCell>
                <TableCell className={NUM}>{r.seconds == null ? dash : fmtDur(r.seconds)}</TableCell>
                <TableCell className={TIME_PAD}>
                  <div className={cn(TIME_TRACK, 'h-5')}>
                    {grid}
                    {r.seconds != null && bar(r.key, w.starts[i], r.seconds, bad ? 'bg-error' : 'bg-link/85 hover:bg-link', `${r.name}: mulai ${fmtDur(w.starts[i])}, durasi ${fmtDur(r.seconds)}`)}
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
          <TableRow data-row="overhead">
            <TableCell className="font-mono text-xs text-t2">overhead / IO</TableCell>
            <TableCell><Badge variant="neutral" className="font-mono text-micro">sisa</Badge></TableCell>
            <TableCell className={NUM}>{dash}</TableCell>
            <TableCell className={NUM}>{dash}</TableCell>
            <TableCell className="text-xs text-t3 whitespace-normal">
              {w.unmeasured ? 'termasuk waktu yang tidak diukur run ini' : 'waktu di luar node'}
            </TableCell>
            <TableCell className={NUM}>{fmtDur(w.overhead)}</TableCell>
            <TableCell className={TIME_PAD}>
              <div className={cn(TIME_TRACK, 'h-5')}>
                {grid}
                {w.overhead > 0 && bar('overhead', w.sum, w.overhead, 'bg-t3/40', `overhead / IO: ${fmtDur(w.overhead)} dari total ${fmtDur(total)}`)}
              </div>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  )
}
