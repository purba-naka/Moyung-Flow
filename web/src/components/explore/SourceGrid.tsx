import {
  columnPinningFeature, columnResizingFeature, columnSizingFeature, columnVisibilityFeature, createSortedRowModel, rowSortingFeature, tableFeatures, useTable,
  type ColumnDef, type ColumnPinningState, type ColumnSizingState, type ColumnVisibilityState, type SortingState,
} from '@tanstack/react-table'
import { ArrowDown, ArrowUp, ArrowUpDown, Copy, TriangleAlert } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import type { ColumnProfile } from '@/api'
import { typeMark } from '@/components/FlowNode/typeMark'
import { Button } from '@/components/ui/button'
import { fmtNum, toast } from '@/lib'
import { uiScale } from '@/uiStyle'
import { cn } from '@/utils'
import { ColumnShape } from './ColumnShape'

export type Cell = string | number | boolean | null
export type GridRow = { n: number; cells: Cell[] }
export type GridColumn = { id: string; name: string; type: string; profile?: ColumnProfile; issues: string[] }
/** Which columns are shown, kept in view, and sorted. The page owns it, so the column panel can change it too. */
export type GridView = { sorting: SortingState; columnVisibility: ColumnVisibilityState; columnPinning: ColumnPinningState }
export const NEW_VIEW: GridView = { sorting: [], columnVisibility: {}, columnPinning: { start: [], end: [] } }

const features = tableFeatures({
  rowSortingFeature, columnVisibilityFeature, columnPinningFeature, columnSizingFeature, columnResizingFeature, sortedRowModel: createSortedRowModel(),
})
type Def = ColumnDef<typeof features, GridRow>

/** Column widths on a laptop; they grow with the text on a wide screen. */
const INDEX_W = 52, MIN_W = 96, MAX_W = 340
const isNumber = (type: string) => typeMark(type) === '123'

/** Width that fits the name and the longest value shown, within limits. */
const natural = (c: GridColumn, rows: GridRow[], i: number) =>
  Math.round(uiScale() * Math.min(MAX_W, Math.max(MIN_W, c.name.length * 8.5 + 74, ...rows.slice(0, 30).map((r) => String(r.cells[i] ?? '').length * 7.6 + 26))))

/** The rows of a file. Each heading shows the shape of its column; clicking it opens the column. */
export function SourceGrid({ columns, rows, selected, onSelect, view, onView, label, flush }: {
  columns: GridColumn[]; rows: GridRow[]; selected: string | null; onSelect: (id: string) => void; view: GridView; onView: (v: GridView) => void; label: string
  /** Inside a panel that already is a sheet: edge to edge. */
  flush?: boolean
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const indexW = Math.round(INDEX_W * uiScale())
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = wrap.current!
    const measure = () => setRoom(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const [columnSizing, setSizing] = useState<ColumnSizingState>({})
  const [cell, setCell] = useState<{ r: number; id: string } | null>(null)

  const shown = columns.filter((c) => view.columnVisibility[c.id] !== false)
  const base = useMemo(() => new Map(columns.map((c, i) => [c.id, natural(c, rows, i)])), [columns, rows])
  // Few columns share a wide screen between them; many keep their own width and scroll.
  const spare = room - indexW - shown.reduce((n, c) => n + (columnSizing[c.id] ?? base.get(c.id)!), 0)
  const free = shown.filter((c) => columnSizing[c.id] == null).length
  const extra = spare > 0 && free > 0 ? Math.floor(spare / free) : 0
  const defs = useMemo<Def[]>(() => columns.map((c, i) => ({
    id: c.id, accessorFn: (r: GridRow) => r.cells[i] ?? undefined, size: base.get(c.id)! + extra, minSize: 72, maxSize: 1600, sortUndefined: 'last', sortDescFirst: false,
    sortFn: (a, b, id) => {
      const x = a.getValue(id) as Cell, y = b.getValue(id) as Cell
      return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'id', { numeric: true })
    },
  })), [columns, base, extra])
  const table = useTable({
    features, columns: defs, data: rows, columnResizeMode: 'onChange',
    state: { ...view, columnSizing },
    onSortingChange: (u) => onView({ ...view, sorting: typeof u === 'function' ? u(view.sorting) : u }),
    onColumnSizingChange: setSizing,
  })
  const byId = new Map(columns.map((c) => [c.id, c]))
  const body = table.getRowModel().rows
  const leaf = table.getVisibleLeafColumns()
  const order = [...leaf.filter((c) => c.getIsPinned()), ...leaf.filter((c) => !c.getIsPinned())]
  const headers = new Map((table.getHeaderGroups()[0]?.headers ?? []).map((h) => [h.column.id, h]))
  const stick = (c: (typeof leaf)[number]): CSSProperties | undefined => (c.getIsPinned() ? { position: 'sticky', left: indexW + c.getStart('start'), zIndex: 1 } : undefined)

  const active = cell ? body[cell.r] : undefined
  const value = active && cell ? active.getValue(cell.id) as Cell | undefined : undefined
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== wrap.current || !body.length || !order.length) return
    const move: Record<string, [number, number]> = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1] }
    const d = move[e.key]
    if (d) {
      e.preventDefault()
      const at = cell ? order.findIndex((c) => c.id === cell.id) : -1
      const r = cell ? Math.min(Math.max(cell.r + d[0], 0), body.length - 1) : 0
      const id = order[cell ? Math.min(Math.max(at + d[1], 0), order.length - 1) : 0].id
      setCell({ r, id })
      wrap.current?.querySelector(`[data-cell="${r}:${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    } else if (e.key === 'Escape') setCell(null)
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(value == null ? '' : String(value)); toast('Nilai disalin') } catch { toast('Tidak bisa menyalin: izin clipboard ditolak browser') }
  }

  return (
    <div className="page-in flex min-h-0 flex-1 flex-col">
      <div ref={wrap} tabIndex={0} role="group" aria-label={`${label}, gunakan tombol panah untuk berpindah sel`} onKeyDown={onKey}
        className={cn('min-h-0 flex-1 overflow-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--link)]', flush ? 'border-t' : 'paper mx-4 mb-3 sm:mx-8')}>
        <table aria-label={label} className="table-fixed border-separate border-spacing-0 text-body" style={{ width: indexW + table.getTotalSize() }}>
          <thead className="sticky top-0 z-10 bg-surface">
            <tr>
              <th scope="col" style={{ width: indexW }} className="sticky left-0 z-20 border-b bg-surface px-2 pb-1 text-right align-bottom text-caption font-normal text-t3">Baris</th>
              {order.map((col) => {
                const c = byId.get(col.id)!, h = headers.get(col.id)
                const sorted = col.getIsSorted()
                const Sort = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown
                const on = selected === c.id
                return (
                  <th key={c.id} scope="col" style={{ width: col.getSize(), ...stick(col) }} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                    className={cn('relative border-b bg-surface p-0 text-left align-top', col.getIsPinned() && 'border-r', on && 'bg-raised')}>
                    <button type="button" aria-pressed={on} onClick={() => onSelect(c.id)} aria-label={`Kolom ${c.name}${c.issues.length ? `, perlu dicek: ${c.issues.join(', ')}` : ''}`}
                      className={cn('flex w-full cursor-pointer flex-col border-0 bg-transparent px-2.5 text-left transition-colors hover:bg-raised', flush ? 'gap-0.5 pt-0.5 pb-1' : 'gap-1.5 pt-2 pb-2')}>
                      <span className="flex w-full items-center gap-1.5 pr-6">
                        <span className="flex-none text-caption font-normal text-t3" aria-hidden>{typeMark(c.type)}</span>
                        <span className="min-w-0 truncate font-bold text-t1" title={c.name}>{c.name}</span>
                        {c.issues.length > 0 && <TriangleAlert className="size-3.5 flex-none text-warning" aria-hidden />}
                      </span>
                      <ColumnShape profile={c.profile} low={flush} />
                    </button>
                    <button type="button" onClick={col.getToggleSortingHandler()} aria-label={`Urutkan menurut ${c.name}`}
                      className={cn('tap-inset absolute right-1.5 grid size-5 cursor-pointer place-items-center border-0 bg-transparent hover:text-t1', flush ? 'top-0.5' : 'top-[0.5625rem]', sorted ? 'text-t1' : 'text-t3')}><Sort className="size-3" aria-hidden /></button>
                    {h && <span aria-hidden onMouseDown={h.getResizeHandler()} onTouchStart={h.getResizeHandler()} onDoubleClick={() => col.resetSize()} data-resize={c.id}
                      className={cn('absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none hover:bg-link/40', col.getIsResizing() && 'bg-link/60')} />}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {body.map((row, r) => (
              <tr key={row.id} className="group">
                <th scope="row" className="sticky left-0 z-[2] border-b bg-surface px-2 text-right text-caption font-normal text-t3 tabular-nums">{fmtNum(row.original.n)}</th>
                {order.map((col) => {
                  const v = row.getValue(col.id) as Cell | undefined, c = byId.get(col.id)!
                  const on = cell?.r === r && cell.id === col.id
                  return (
                    <td key={col.id} data-cell={`${r}:${col.id}`} style={stick(col)} onClick={() => setCell({ r, id: col.id })} title={v != null && String(v).length > 24 ? String(v) : undefined}
                      className={cn('h-[var(--row-h)] cursor-default truncate border-b bg-surface px-2.5 text-t1 group-hover:bg-raised', col.getIsPinned() && 'border-r', isNumber(c.type) && 'text-right tabular-nums',
                        selected === col.id && 'bg-raised', on && 'outline-2 -outline-offset-2 outline-[var(--link)]')}>
                      {v == null ? <span className="text-t3">kosong</span> : String(v)}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {!body.length && <p className="m-0 px-4 py-6 text-body text-t2">Tidak ada baris yang cocok.</p>}
      </div>
      {active && cell && (
        <div className={cn('page-in flex min-h-9 flex-none items-center gap-3 px-4 text-body', flush ? 'border-t' : '-mt-1 mb-2 sm:px-8')} aria-live="polite">
          <span className="flex-none text-t3">Baris {fmtNum(active.original.n)}, {byId.get(cell.id)?.name}</span>
          <span className="min-w-0 flex-1 truncate text-t1" title={value == null ? undefined : String(value)}>{value == null ? <span className="text-t3">kosong</span> : String(value)}</span>
          <Button variant="ghost" size="md" className="text-t2" onClick={copy}><Copy />Salin nilai</Button>
        </div>
      )}
    </div>
  )
}
