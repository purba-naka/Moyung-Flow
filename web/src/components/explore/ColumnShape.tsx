import type { ColumnProfile } from '@/api'
import { fmtNum } from '@/lib'
import { cn } from '@/utils'

const pct = (n: number, of: number) => (of ? (n / of) * 100 : 0)
/** "0%" only when nothing is empty: one empty cell in a million still says "<1%". */
export const share = (n: number, of: number) => { const p = pct(n, of); return n > 0 && p < 1 ? '<1%' : p > 99 && n < of ? '>99%' : `${Math.round(p)}%` }

/** Small picture under a column name: bars for numbers and dates, the biggest groups for text, and how much is empty. */
export function ColumnShape({ profile: c }: { profile?: ColumnProfile & { rows?: number } }) {
  if (!c) return <span className="block h-[2.625rem]" aria-hidden />
  const rows = c.rows ?? 0
  const filled = rows - c.null
  const top = c.top ?? []
  return (
    <span className="block w-full" aria-hidden data-shape={c.bins ? 'bars' : 'groups'}>
      <span className="flex h-6 items-end gap-px">
        {c.bins ? c.bins.map((n, i) => <span key={i} className="flex-1 rounded-t-[2px] bg-t3/70" style={{ height: n ? `${Math.max(8, pct(n, Math.max(...c.bins!)))}%` : 1 }} />)
          : filled > 0 && top.length > 0 && !c.unique && top[0][1] > 1 ? (
            <span className="flex h-2 w-full self-center overflow-hidden rounded-full bg-raised">
              {top.map(([v, n], i) => <span key={v} className={['bg-t2', 'bg-t3', 'bg-border-strong'][i]} style={{ width: `${pct(n, filled)}%` }} />)}
            </span>
          ) : <span className="self-center text-caption font-normal text-t3">{filled > 0 && c.unique ? 'semua berbeda' : ''}</span>}
      </span>
      <span className={cn('mt-0.5 block truncate text-caption leading-4 font-normal', c.null && pct(c.null, rows) >= 50 ? 'text-warning' : 'text-t3')}>
        {c.null ? `${share(c.null, rows)} kosong` : c.bins ? 'terisi semua' : `${fmtNum(c.distinct)} nilai`}
      </span>
    </span>
  )
}
