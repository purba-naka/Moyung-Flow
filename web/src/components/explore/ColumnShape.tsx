import type { ColumnProfile } from '@/api'
import { fmtNum } from '@/lib'
import { cn } from '@/utils'

const pct = (n: number, of: number) => (of ? (n / of) * 100 : 0)
/** "0%" only when nothing is empty: one empty cell in a million still says "<1%". */
export const share = (n: number, of: number) => { const p = pct(n, of); return n > 0 && p < 1 ? '<1%' : p > 99 && n < of ? '>99%' : `${Math.round(p)}%` }

/** Small picture under a column name: bars for numbers and dates, the biggest groups for text, and how much is empty. */
export function ColumnShape({ profile: c, low }: { profile?: ColumnProfile & { rows?: number }; /** One low line; words only for what is missing. */ low?: boolean }) {
  if (!c) return <span className={low ? 'block h-3.5' : 'block h-[2.625rem]'} aria-hidden />
  const rows = c.rows ?? 0
  const filled = rows - c.null
  const top = c.top ?? []
  return (
    <span className={cn('w-full', low ? 'flex items-end gap-2' : 'block')} aria-hidden data-shape={c.bins ? 'bars' : 'groups'}>
      <span className={cn('flex items-end gap-px', low ? 'h-3.5 min-w-0 flex-1' : 'h-6')}>
        {c.bins ? c.bins.map((n, i) => <span key={i} className="flex-1 rounded-t-[2px] bg-t3/70" style={{ height: n ? `${Math.max(8, pct(n, Math.max(...c.bins!)))}%` : 1 }} />)
          : filled > 0 && top.length > 0 && !c.unique && top[0][1] > 1 ? (
            <span className={cn('flex w-full self-center overflow-hidden rounded-full bg-raised', low ? 'h-1.5' : 'h-2')}>
              {top.map(([v, n], i) => <span key={v} className={['bg-t2', 'bg-t3', 'bg-border-strong'][i]} style={{ width: `${pct(n, filled)}%` }} />)}
            </span>
          ) : <span className="self-center text-caption font-normal text-t3">{filled > 0 && c.unique && !low ? 'semua berbeda' : ''}</span>}
      </span>
      {(!low || c.null > 0) && <span className={cn('block truncate text-caption font-normal', low ? 'flex-none leading-3.5' : 'mt-0.5 leading-4', c.null && pct(c.null, rows) >= 50 ? 'text-warning' : 'text-t3')}>
        {c.null ? `${share(c.null, rows)} kosong` : c.bins ? 'terisi semua' : `${fmtNum(c.distinct)} nilai`}
      </span>}
    </span>
  )
}
