import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/utils'
import type { CheckResult } from '../../api'
import { CHECK_RESULT } from '../../labels'
import { fmtNum } from '../../lib'

const NUM = 'text-right font-mono tabular-nums'

export type CheckFacts = { rule?: string; actual?: number }

/**
 * Checks of the run with the rule each one enforces and, for row counts, the value it saw
 * (`row_count ≥ 100 → 1.747 ✓`). Rule and value come from the spec the run used; without it
 * those cells stay empty rather than guess.
 */
export function ChecksTable({ checks, facts }: { checks: CheckResult[]; facts: (name: string) => CheckFacts }) {
  if (!checks.length) return <p className="m-0 text-xs text-t3">Spec ini tidak punya pemeriksaan.</p>
  const showMessage = checks.some((c) => c.message)
  return (
    <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>NAMA</TableHead><TableHead>JENIS</TableHead><TableHead>ATURAN</TableHead>
            <TableHead className="text-right">NILAI</TableHead><TableHead>HASIL</TableHead><TableHead className="text-right">BARIS GAGAL</TableHead>
            {showMessage && <TableHead>PESAN</TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {checks.map((c) => {
            const f = facts(c.name)
            return (
              <TableRow key={c.name}>
                <TableCell className={cn('font-mono text-xs', c.passed ? 'text-t1' : 'text-error')}>{c.name}</TableCell>
                <TableCell><Badge variant="success" className="font-mono text-micro opacity-80">{c.kind}</Badge></TableCell>
                <TableCell className="font-mono text-xs whitespace-normal text-t2">{f.rule ?? <span className="text-t3">—</span>}</TableCell>
                <TableCell className={NUM}>
                  {f.actual == null ? <span className="text-t3">—</span> : <>{fmtNum(f.actual)} <span className={c.passed ? 'text-success' : 'text-error'} aria-hidden>{c.passed ? '✓' : '✗'}</span></>}
                </TableCell>
                <TableCell>
                  <Badge variant={c.passed ? 'success' : c.severity === 'warn' ? 'warning' : 'error'} dot>
                    {c.passed ? CHECK_RESULT.passed : c.severity === 'warn' ? CHECK_RESULT.warned : CHECK_RESULT.failed}
                  </Badge>
                </TableCell>
                <TableCell className={NUM}>{fmtNum(c.bad_rows)}</TableCell>
                {showMessage && <TableCell className={cn('whitespace-normal', c.passed ? 'text-t3' : 'text-error')}>{c.message || <span className="text-t3">—</span>}</TableCell>}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}
