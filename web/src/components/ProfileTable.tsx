import { useMemo } from 'react'
import type { ColumnProfile, Profile } from '../api'
import { fmtNum } from '../lib'
import { Metric as Stat, Metrics } from '../ui'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/utils'
import { TERM } from '../labels'
import { useRowCap } from './discovery/cap'

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function Bar({ pct, warn }: { pct: number; warn?: boolean }) {
  return (
    <span className="relative inline-block h-1.5 w-16 flex-none overflow-hidden rounded-full bg-raised">
      <span className={cn('absolute inset-y-0 left-0 rounded-full', warn ? 'bg-warning' : 'bg-link/70')} style={{ width: `${pct * 100}%` }} />
    </span>
  )
}

function BoxPlot({ c }: { c: ColumnProfile }) {
  const lo = num(c.min), hi = num(c.max), q1 = num(c.q25), q3 = num(c.q75), md = num(c.median)
  if (lo == null || hi == null || q1 == null || q3 == null || md == null) return null
  const span = hi - lo || 1
  const x = (v: number) => `${((v - lo) / span) * 100}%`
  return (
    <div className="relative h-4 w-full max-w-[200px]" role="img" aria-label={`min ${lo}, kuartil ${q1} sampai ${q3}, median ${md}, max ${hi}`}
      title={`min ${lo}  q25 ${q1}  median ${md}  q75 ${q3}  max ${hi}`}>
      <span className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-t3" />
      <span className="absolute inset-y-0.5 rounded-sm border border-link/70 bg-link/20" style={{ left: x(q1), width: `calc(${x(q3)} - ${x(q1)})` }} />
      <span className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-t1" style={{ left: x(md) }} />
    </div>
  )
}

function TopValues({ c, rows }: { c: ColumnProfile; rows: number }) {
  if (!c.top?.length) return null
  return (
    <div className="flex flex-col gap-[3px]">
      {c.top.slice(0, 3).map(([v, n]) => (
        <div key={`${v}:${n}`} className="flex items-center gap-2" title={`${v}: ${n} baris`}>
          <Bar pct={n / (rows || 1)} />
          <span className="max-w-[140px] truncate font-mono text-caption text-t2">{v}</span>
          <span className="font-mono text-caption text-t3 tabular-nums">{n}</span>
        </div>
      ))}
    </div>
  )
}

function notes(c: ColumnProfile, rows: number): [string, 'warn' | 'muted'][] {
  const out: [string, 'warn' | 'muted'][] = []
  const nullPct = rows ? c.null / rows : 0
  if (rows && c.null === rows) out.push(['semua kosong', 'warn'])
  else if (nullPct >= 0.5) out.push(['sebagian besar kosong', 'warn'])
  if (c.outliers) out.push([`${TERM.outlier} ${c.outliers} (IQR 1.5)`, 'warn'])
  if (c.non_finite) out.push([`nan/inf ${c.non_finite}`, 'warn'])
  if (c.distinct_folded != null && c.distinct_folded < c.distinct) out.push([`${c.distinct - c.distinct_folded} beda hanya karena spasi/huruf`, 'warn'])
  if (c.unique) out.push([TERM.keyCandidate, 'muted'])
  if (rows > 1 && c.distinct === 1) out.push(['satu nilai', 'muted'])
  return out
}

/** One row per column of moyung's full profile. Only numbers moyung computes are drawn. */
export function ProfileTable({ p }: { p: Profile }) {
  const cols = useMemo(() => p.columns.map((c) => ({ c, pct: p.rows ? c.null / p.rows : 0, isNum: num(c.q25) != null, notes: notes(c, p.rows) })), [p])
  const { visible, more } = useRowCap(cols)
  return (
    <>
      <Metrics className="px-0 pt-1 pb-4">
        <Stat v={fmtNum(p.rows)} l="baris data" />
        <Stat v={String(p.columns.length)} l="kolom" />
        <Stat v={fmtNum(p.duplicate_rows)} l="baris duplikat" warn={p.duplicate_rows > 0} />
        <Stat v={p.key_candidates.length ? p.key_candidates.slice(0, 2).map((k) => k.join('+')).join(', ') : 'tidak ada'} l={TERM.keyCandidate} mono />
      </Metrics>
      <div className="mt-2 mb-3 font-mono text-caption text-t3">{p.label}  |  basis semua baris  |  sha {p.sha256.slice(0, 12)}</div>
      <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
      <Table>
        <TableHeader><TableRow><TableHead>kolom</TableHead><TableHead>tipe</TableHead><TableHead>null</TableHead><TableHead className="text-right">{TERM.distinct}</TableHead><TableHead>distribusi</TableHead><TableHead>rentang</TableHead><TableHead>catatan</TableHead></TableRow></TableHeader>
        <TableBody>
          {visible.map(({ c, pct, isNum, notes: ns }) => {
            const warn = pct >= 0.2
            return (
              <TableRow key={c.name}>
                <TableCell className="font-mono text-xs">{c.name}</TableCell>
                <TableCell><Badge variant="neutral" className="font-mono">{c.type}</Badge></TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    <Bar pct={pct} warn={warn} />
                    <span className={cn('font-mono text-caption tabular-nums', warn ? 'text-warning' : 'text-t3')}>{Math.round(pct * 100)}%</span>
                  </div>
                </TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">{fmtNum(c.distinct)}</TableCell>
                <TableCell className="w-[220px]">{isNum ? <BoxPlot c={c} /> : <TopValues c={c} rows={p.rows} />}</TableCell>
                <TableCell className="font-mono text-caption text-t2 tabular-nums">
                  {isNum ? `${c.min} .. ${c.max}` : c.min != null ? `${c.min} .. ${c.max}` : c.len_min != null ? `len ${c.len_min}..${c.len_max}` : ''}
                  {isNum && c.mean != null && <div>mean {Number(c.mean.toFixed(4))}</div>}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    {ns.map(([t, k]) => <Badge key={t} variant={k === 'warn' ? 'warning' : 'neutral'} className="h-[18px] px-1.5 text-micro">{t}</Badge>)}
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {more}
      </div>
      <p className="m-0 mt-2.5 text-xs text-t3">
        Distribusi angka: garis = min..max, kotak = kuartil 25 sampai 75, garis tegak = median. Teks: tiga nilai teratas dan porsinya.
      </p>
    </>
  )
}
