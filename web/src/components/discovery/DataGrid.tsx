import { ArrowDown, ArrowUp, ArrowUpDown, Copy, Search, X } from 'lucide-react'
import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/lib'
import { cn } from '@/utils'
import type { ParsedSample } from '@/discovery'

const NUMERIC = /^-?[\d.,]+(e[-+]?\d+)?$/i

type Sort = { col: number; dir: 'asc' | 'desc' } | null

/** Read-only grid over a bounded sample: sticky header, row numbers, sort/search within the sample, cell detail + copy, arrow keys.
 *  `dense` is for a low panel: no search box, edge to edge, and one line under it for the scope or the chosen cell. */
export function DataGrid({ sample, scope, dense }: { sample: ParsedSample; scope: string; dense?: boolean }) {
  const { heads, rows } = sample
  const numeric = useMemo(() => heads.map((_, c) => rows.some((r) => r[c]) && rows.every((r) => !r[c] || NUMERIC.test(r[c]))), [heads, rows])
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>(null)
  const [cell, setCell] = useState<{ r: number; c: number } | null>(null)
  const wrap = useRef<HTMLDivElement>(null)

  const view = useMemo(() => {
    let out = rows.map((r, i) => ({ r, n: i + 1 }))
    const t = q.trim().toLowerCase()
    if (t) out = out.filter(({ r }) => r.some((v) => v.toLowerCase().includes(t)))
    if (sort) {
      const { col, dir } = sort
      const k = dir === 'asc' ? 1 : -1
      out = [...out].sort((a, b) => {
        const x = a.r[col] ?? '', y = b.r[col] ?? ''
        if (!x || !y) return x === y ? 0 : x ? -1 : 1
        return (numeric[col] ? Number(x.replace(/,/g, '')) - Number(y.replace(/,/g, '')) : x.localeCompare(y, 'id')) * k
      })
    }
    return out
  }, [rows, q, sort, numeric])

  const toggleSort = (c: number) => setSort((s) => (!s || s.col !== c ? { col: c, dir: 'asc' } : s.dir === 'asc' ? { col: c, dir: 'desc' } : null))
  const active = cell && view[cell.r] ? { row: view[cell.r], c: cell.c } : null
  const value = active ? active.row.r[active.c] ?? '' : ''
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); toast('Nilai disalin') } catch { toast('Tidak bisa menyalin: izin clipboard ditolak browser') }
  }
  const onKey = (e: KeyboardEvent) => {
    if (!view.length) return
    const cur = cell ?? { r: 0, c: 0 }
    const move: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }
    const d = move[e.key]
    if (d) {
      e.preventDefault()
      const next = { r: Math.min(Math.max(cur.r + d[0], 0), view.length - 1), c: Math.min(Math.max(cur.c + d[1], 0), heads.length - 1) }
      setCell(next)
      wrap.current?.querySelector(`[data-cell="${next.r}:${next.c}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    } else if (e.key === 'Escape') setCell(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!dense && <div className="flex flex-wrap items-center gap-2 pb-2">
        <div className="relative w-56">
          <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-t3" aria-hidden />
          <Input value={q} onChange={(e) => { setQ(e.target.value); setCell(null) }} placeholder="Cari di contoh ini" aria-label="Cari di contoh data" className="h-[var(--control-h)] pr-7 pl-7 text-body" />
          {q && <button type="button" className="tap-inset absolute top-1/2 right-1.5 -translate-y-1/2 text-t3 hover:text-t1" aria-label="Hapus pencarian" onClick={() => setQ('')}><X className="size-3.5" /></button>}
        </div>
        <span className="text-caption text-t2" aria-live="polite">
          <span className=" tabular-nums">{view.length}</span>{q ? ` dari ${rows.length}` : ''} baris · {heads.length} kolom · <span className="text-t3">{scope}</span>
        </span>
      </div>}
      <div ref={wrap} tabIndex={0} onKeyDown={onKey} aria-label="Contoh data, gunakan tombol panah untuk berpindah sel"
        className={cn('min-h-0 overflow-auto bg-surface focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--link)]', dense ? 'flex-1' : 'rounded-panel border')}>
        <table className={cn('w-max border-separate border-spacing-0 text-body', !dense && 'min-w-full')}>
          <thead className="sticky top-0 z-10 bg-raised">
            <tr>
              <th scope="col" className="sticky left-0 z-20 w-10 border-r border-b bg-raised px-2 py-1.5 text-right tabular-nums text-caption font-normal text-t3">#</th>
              {heads.map((h, c) => {
                const s = sort?.col === c ? sort.dir : null
                const I = s === 'asc' ? ArrowUp : s === 'desc' ? ArrowDown : ArrowUpDown
                return (
                  <th key={c} scope="col" aria-sort={s === 'asc' ? 'ascending' : s === 'desc' ? 'descending' : undefined}
                    className={cn('border-b px-0 py-0 text-left font-semibold whitespace-nowrap text-t1', numeric[c] && 'text-right')}>
                    <button type="button" onClick={() => toggleSort(c)} title={`Urutkan contoh menurut ${h}`}
                      className={cn('inline-flex h-[var(--row-h)] w-full items-center gap-1.5 px-3 tabular-nums text-caption hover:bg-surface', numeric[c] && 'flex-row-reverse')}>
                      <span className={cn('rounded-sm px-1 text-micro font-medium', numeric[c] ? 'bg-link/10 text-link' : 'bg-t3/15 text-t2')} aria-hidden>{numeric[c] ? '123' : 'abc'}</span>
                      <span>{h}</span>
                      <I className={cn('size-3', s ? 'text-t1' : 'text-t3/60')} aria-hidden />
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {view.map(({ r, n }, ri) => (
              <tr key={n} className="hover:bg-raised/50">
                <th scope="row" className="sticky left-0 border-r border-b bg-surface px-2 text-right  text-caption font-normal text-t3 tabular-nums">{n}</th>
                {heads.map((_, c) => {
                  const v = r[c] ?? ''
                  const on = cell?.r === ri && cell.c === c
                  return (
                    <td key={c} data-cell={`${ri}:${c}`} onClick={() => setCell({ r: ri, c })} title={v.length > 40 ? v : undefined}
                      className={cn('h-[var(--row-h)] max-w-[320px] cursor-default truncate border-b px-3 tabular-nums text-caption',
                        numeric[c] && 'text-right tabular-nums', on && 'bg-link/10 outline-2 -outline-offset-2 outline-[var(--link)]')}>
                      {v === '' ? <span className="text-t3 italic">kosong</span> : v}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!view.length && <div className="px-3 py-6 text-center text-body text-t2">{rows.length ? `Tidak ada baris contoh yang memuat “${q}”.` : 'Tabel ini tidak punya baris untuk ditampilkan.'}</div>}
      </div>
      <div className={cn('flex min-h-[var(--control-h)] flex-none items-center gap-3 text-caption', dense ? 'border-t px-4' : 'mt-2')} aria-live="polite">
        {active ? (
          <>
            <span className="text-t3">Baris <span className="tabular-nums">{active.row.n}</span> · <span className="tabular-nums text-t2">{heads[active.c]}</span></span>
            <span className="min-w-0 flex-1 truncate tabular-nums text-t1" title={value}>{value === '' ? <span className="text-t3 italic">kosong (NULL atau teks kosong)</span> : value}</span>
            <Button variant="ghost" size="md" className="text-t2" onClick={copy}><Copy />Salin nilai</Button>
          </>
        ) : <span className="truncate text-t3">{dense ? scope : 'Pilih sel untuk melihat nilai lengkap. Panah untuk berpindah, Esc untuk batal.'}</span>}
      </div>
    </div>
  )
}
