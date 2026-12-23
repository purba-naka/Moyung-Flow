import { Plus, X } from 'lucide-react'
import { useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'

/** Reads like text, edits like a form: the frame appears on hover and focus. */
export const FIELD = 'field-sizing-content w-full min-w-0 resize-none rounded-control border border-transparent bg-transparent px-2 py-1.5 text-body leading-normal text-t1 outline-none placeholder:text-t3 placeholder-shown:border-input hover:border-input focus:border-ring focus:bg-canvas focus:ring-[3px] focus:ring-ring/30 max-md:min-h-11 max-md:border-input'

let nextId = 0
/** `saved` is the row as it was last saved: what stands while the row on the page is incomplete or wrong. */
type Row = { id: number; cells: string[]; saved?: string[] }
const rowsOf = (value: string[][]): Row[] => value.map((cells) => ({ id: nextId++, cells, saved: cells }))
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * A list that saves itself: a row is handed over when the focus leaves it and it is complete. A row that is
 * half filled stays on the page and says what is missing; an emptied row is a removed one.
 */
export function Rows({ value, width = 1, onCommit, noun, addLabel, problem, onPending, children, className }: {
  value: string[][]
  /** Fields per row. */
  width?: number
  onCommit: (next: string[][], what: string) => void
  /** Lowercase word for one row: "istilah". */
  noun: string
  addLabel: string
  /** What is missing or wrong in a row that is not empty; null when it can be saved. */
  problem: (cells: string[], others: string[][]) => string | null
  /** Tells the page there is text that is not saved yet. */
  onPending: (pending: boolean) => void
  children: (row: { cells: string[]; n: number; set: (i: number, v: string) => void }) => ReactNode
  className?: string
}) {
  const [rows, setRows] = useState<Row[]>(() => rowsOf(value))
  const [touched, setTouched] = useState<ReadonlySet<number>>(new Set())
  const [focusOn, setFocusOn] = useState<number | null>(null)
  const list = useRef<HTMLUListElement>(null)
  const add = useRef<HTMLButtonElement>(null)

  const empty = (r: Row) => r.cells.every((c) => !c.trim())
  const clean = (r: Row) => r.cells.map((c) => c.trim())
  const issue = (r: Row, all: Row[]) => (empty(r) || same(clean(r), r.saved) ? null : problem(r.cells, all.filter((x) => x.id !== r.id && !empty(x)).map((x) => x.cells)))
  /** What to save: never loses an entry because its row, or another one, is being changed into something invalid. */
  const complete = (all: Row[]) => all.flatMap((r) => (empty(r) ? [] : !issue(r, all) ? [clean(r)] : r.saved ? [r.saved] : []))

  // A value from outside (undo, an answered question) replaces the rows; our own save comes back equal.
  const [seen, setSeen] = useState(value)
  if (seen !== value) {
    setSeen(value)
    if (!same(value, complete(rows))) setRows([...rowsOf(value), ...rows.filter((r) => !empty(r) && issue(r, rows))])
  }
  const pending = !same(complete(rows), value) || rows.some((r) => !empty(r) && issue(r, rows))
  useEffect(() => { onPending(pending) }, [pending, onPending])
  useEffect(() => {
    if (focusOn == null) return
    list.current?.querySelector<HTMLElement>(`[data-row="${focusOn}"] textarea, [data-row="${focusOn}"] input`)?.focus()
    setFocusOn(null)
  }, [focusOn])

  const gone = `${noun.charAt(0).toUpperCase()}${noun.slice(1)} dihapus`
  const commit = (all: Row[], what: string) => {
    const next = complete(all)
    if (same(next, value)) return
    setRows(all.map((r) => (issue(r, all) ? r : { ...r, saved: clean(r) })))
    onCommit(next, what)
  }
  const leave = (r: Row, e: FocusEvent<HTMLElement>) => {
    // The row's own delete button is not part of writing: Tab onto it saves what was typed.
    if (e.currentTarget.contains(e.relatedTarget) && (e.relatedTarget as HTMLElement).tagName !== 'BUTTON') return
    if ((e.target as HTMLElement).tagName === 'BUTTON') return
    setTouched((t) => new Set(t).add(r.id))
    const kept = empty(r) ? rows.filter((x) => x.id !== r.id) : rows
    if (kept.length !== rows.length) setRows(kept)
    commit(kept, empty(r) ? gone : 'Tersimpan')
  }
  const remove = (r: Row) => { const kept = rows.filter((x) => x.id !== r.id); setRows(kept); commit(kept, gone); add.current?.focus() }
  const append = () => { const id = nextId++; setRows((x) => [...x.filter((r) => !empty(r)), { id, cells: Array<string>(width).fill('') }]); setFocusOn(id) }
  const onKey = (r: Row, e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || (e.target as HTMLElement).tagName === 'BUTTON' || (e.target as HTMLElement).tagName === 'SELECT') return
    e.preventDefault()
    const fields = [...e.currentTarget.querySelectorAll<HTMLElement>('textarea, input, select')]
    const next = fields[fields.indexOf(e.target as HTMLElement) + 1]
    if (next) next.focus()
    else if (!empty(r) && !issue(r, rows)) append()
    else (e.target as HTMLElement).blur()
  }
  return (
    <>
      <ul ref={list} className="m-0 list-none p-0">
        {rows.map((r, i) => {
          const wrong = touched.has(r.id) ? issue(r, rows) : null
          return (
            <li key={r.id} data-row={r.id} onBlur={(e) => leave(r, e)} onKeyDown={(e) => onKey(r, e)} className="border-t first:border-t-0">
              <div className="flex items-start gap-1 py-1">
                <div className={cn('grid min-w-0 flex-1 items-start gap-x-2', className)}>
                  {children({ cells: r.cells, n: i + 1, set: (c, v) => setRows((x) => x.map((y) => (y.id === r.id ? { ...y, cells: y.cells.map((o, k) => (k === c ? v : o)) } : y))) })}
                </div>
                <Button variant="ghost" size="icon-md" className="text-t3 hover:text-error" aria-label={`Hapus ${noun} ${r.cells[0] || i + 1}`} onMouseDown={(e) => e.preventDefault()} onClick={() => remove(r)}><X /></Button>
              </div>
              {wrong && <p role="alert" className="m-0 px-2 pb-1.5 text-caption text-warning">{wrong} Belum disimpan.</p>}
            </li>
          )
        })}
      </ul>
      <Button ref={add} variant="ghost" size="md" className={cn('-ml-1 text-t2', rows.length > 0 && 'mt-1')} onClick={append}><Plus />{addLabel}</Button>
    </>
  )
}
