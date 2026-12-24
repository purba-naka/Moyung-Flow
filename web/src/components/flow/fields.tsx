import { ArrowDown, ArrowUp, Plus, Search, X } from 'lucide-react'
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/utils'
import { NativeSelect } from '@/ui'
import { OP_LABEL, fromSql, needsValue, opsFor, quoteName, toSql, type Op, type Part, type Rule } from '../../condition'
import type { Column } from '../../draft'
import { typeMark } from '../FlowNode/typeMark'
import { AGG_FN, TYPES } from './stepFields'

/* Controls for the settings of a step. Columns are picked from what the table really has. */

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v != null && typeof v === 'object' && !Array.isArray(v)
export const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])

/** Every row of a list setting: its controls and a way to take it out. */
function Row({ onRemove, what, children }: { onRemove?: () => void; what: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-1">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">{children}</div>
      {onRemove && <Button variant="ghost" size="icon-md" className="-mr-1.5 w-6 text-t3" aria-label={`Hapus ${what}`} onClick={onRemove}><X /></Button>}
    </div>
  )
}
const AddRow = ({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) =>
  <Button variant="ghost" size="md" className="-ml-2.5 self-start text-t2" onClick={onClick} disabled={disabled}><Plus />{children}</Button>

/** One column. A column the table no longer has stays visible, so it can be seen and replaced. */
export function ColumnSelect({ id, value, columns, onChange, label, empty = 'Pilih kolom', only, className }: {
  id?: string; value: string; columns: Column[]; onChange: (v: string) => void; label?: string; empty?: string; only?: (c: Column) => boolean; className?: string
}) {
  const shown = only ? columns.filter((c) => only(c) || c.name === value) : columns
  const gone = value && !columns.some((c) => c.name === value)
  return (
    <NativeSelect id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!gone && columns.length > 0} className={cn(gone && columns.length > 0 && 'border-warning', className)}>
      <option value="">{empty}</option>
      {gone && <option value={value}>{value}{columns.length > 0 ? ' (tidak ada lagi)' : ''}</option>}
      {shown.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
    </NativeSelect>
  )
}

/** Several columns, in the order they were picked. With `sort` each one also has a direction. */
export function ColumnsField({ id, label, value, columns, onChange, sort, empty }: { id: string; label: string; value: string[]; columns: Column[]; onChange: (v: string[]) => void; sort?: boolean; empty?: string }) {
  const [q, setQ] = useState('')
  const nameOf = (v: string) => (sort ? v.replace(/^-/, '') : v)
  const picked = value.map(nameOf)
  const has = new Set(columns.map((c) => c.name))
  const shown = columns.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()))
  const toggle = (name: string) => onChange(picked.includes(name) ? value.filter((v) => nameOf(v) !== name) : [...value, name])
  return (
    <div className="flex min-h-[var(--control-h)] flex-wrap items-center gap-1">
      {value.length > 0 && (
        <ul className="m-0 contents list-none p-0" aria-label="Kolom terpilih">
          {value.map((v) => {
            const name = nameOf(v), down = sort && v.startsWith('-')
            return (
              <li key={v} title={columns.length && !has.has(name) ? 'Kolom ini tidak ada lagi di tabel' : undefined}
                className={cn('inline-flex max-w-full items-center gap-0.5 rounded-control bg-raised pl-2 text-body text-t1', columns.length > 0 && !has.has(name) && 'bg-warning/15 text-warning')}>
                <span className="truncate">{name}</span>
                {sort && (
                  <button type="button" className="tap-inset relative grid h-6 w-5 cursor-pointer place-items-center rounded border-0 bg-transparent text-t2 hover:bg-surface"
                    aria-label={`${name}: ${down ? 'terbesar' : 'terkecil'} dulu, balik urutan`} title={down ? 'Terbesar dulu' : 'Terkecil dulu'}
                    onClick={() => onChange(value.map((x) => (x === v ? (down ? name : `-${name}`) : x)))}>{down ? <ArrowDown className="size-3.5" /> : <ArrowUp className="size-3.5" />}</button>
                )}
                <button type="button" className="tap-inset relative grid h-6 w-5 cursor-pointer place-items-center rounded border-0 bg-transparent text-t3 hover:text-t1" aria-label={`Hapus ${name}`} onClick={() => onChange(value.filter((x) => x !== v))}><X className="size-3" /></button>
              </li>
            )
          })}
        </ul>
      )}
      <Popover onOpenChange={() => setQ('')}>
        <PopoverTrigger asChild><Button id={id} aria-label={`Pilih kolom: ${label}`} variant={value.length ? 'ghost' : 'outline'} size="md" title={value.length ? 'Pilih kolom' : undefined} className={value.length ? 'h-6 w-6 px-0 text-t2 has-[>svg]:px-0' : 'font-normal'} disabled={!columns.length}>{value.length ? <Plus /> : <>{!empty && <Plus />}{empty ?? 'Pilih kolom'}</>}</Button></PopoverTrigger>
        <PopoverContent align="start" className="flex max-h-80 w-72 flex-col gap-1 p-2">
          {columns.length > 8 && (
            <div className="relative flex-none">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-t3" aria-hidden />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari kolom" aria-label="Cari kolom" className="h-8 pl-7" />
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto">
            {shown.map((c) => (
              <label key={c.name} className="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-control px-2 text-body hover:bg-raised max-md:min-h-11">
                <Checkbox checked={picked.includes(c.name)} onCheckedChange={() => toggle(c.name)} />
                <span className="min-w-0 flex-1 truncate text-t1" title={c.name}>{c.name}</span>
                <span className="text-caption text-t3" aria-hidden>{typeMark(c.type)}</span>
              </label>
            ))}
            {!shown.length && <p className="m-0 px-2 py-2 text-body text-t2">Tidak ada kolom yang cocok.</p>}
          </div>
          <div className="flex flex-none gap-1 border-t pt-1">
            <Button variant="ghost" size="sm" className="text-t2" onClick={() => onChange([...value, ...shown.map((c) => c.name).filter((n) => !picked.includes(n))])}>Pilih semua</Button>
            <Button variant="ghost" size="sm" className="text-t2" disabled={!value.length} onClick={() => onChange([])}>Kosongkan</Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  )
}

/** Column -> something, one line each. A new line is only kept once its column is chosen. */
function MapRows({ value, columns, onChange, start, render, add }: {
  value: Obj; columns: Column[]; onChange: (v: Obj) => void; start: (c: Column) => unknown; render: (name: string, v: unknown, set: (v: unknown) => void) => ReactNode; add: string
}) {
  const rows = Object.entries(value)
  const free = columns.filter((c) => !(c.name in value))
  const [adding, setAdding] = useState(false)
  const put = (from: string, to: string, v: unknown) => onChange(Object.fromEntries(rows.map(([k, x]) => (k === from ? [to, v] : [k, x]))))
  const open = adding || !rows.length
  return (
    <div className="flex flex-col gap-1">
      {rows.map(([k, v]) => (
        <Row key={k} what={k} onRemove={() => onChange(Object.fromEntries(rows.filter(([x]) => x !== k)))}>
          <ColumnSelect label="Kolom" className="min-w-24 flex-1" value={k} columns={columns.filter((c) => c.name === k || !(c.name in value))} onChange={(n) => n && put(k, n, v)} />
          {render(k, v, (x) => put(k, k, x))}
        </Row>
      ))}
      {open && (
        <Row what="baris baru" onRemove={rows.length ? () => setAdding(false) : undefined}>
          <ColumnSelect label="Kolom" className="min-w-24 flex-1" value="" columns={free} onChange={(n) => { const c = free.find((x) => x.name === n); if (c) { onChange({ ...value, [n]: start(c) }); setAdding(false) } }} />
        </Row>
      )}
      {!open && <AddRow onClick={() => setAdding(true)} disabled={!free.length}>{add}</AddRow>}
    </div>
  )
}

export const RenamesField = (p: { value: unknown; columns: Column[]; onChange: (v: Obj) => void }) => (
  <MapRows value={isObj(p.value) ? p.value : {}} columns={p.columns} onChange={p.onChange} start={(c) => c.name} add="Kolom lain"
    render={(k, v, set) => <Input aria-label={`Nama baru untuk ${k}`} className="min-w-24 flex-1" value={String(v)} onChange={(e) => set(e.target.value)} />} />
)

export const TypesField = (p: { value: unknown; columns: Column[]; onChange: (v: Obj) => void }) => (
  <MapRows value={isObj(p.value) ? p.value : {}} columns={p.columns} onChange={p.onChange} start={(c) => (typeMark(c.type) === 'abc' ? 'DOUBLE' : 'VARCHAR')} add="Kolom lain"
    render={(k, v, set) => (
      <NativeSelect aria-label={`Tipe ${k}`} className="min-w-24 flex-1" value={String(v)} onChange={(e) => set(e.target.value)}>
        {!TYPES.some(([t]) => t === v) && <option value={String(v)}>{String(v)}</option>}
        {TYPES.map(([t, words]) => <option key={t} value={t}>{words}</option>)}
      </NativeSelect>
    )} />
)

export const FillsField = (p: { value: unknown; columns: Column[]; onChange: (v: Obj) => void }) => {
  const number = (k: string) => typeMark(p.columns.find((c) => c.name === k)?.type ?? '') === '123'
  return (
    <MapRows value={isObj(p.value) ? p.value : {}} columns={p.columns} onChange={p.onChange} start={(c) => (typeMark(c.type) === '123' ? 0 : '-')} add="Kolom lain"
      render={(k, v, set) => <Input aria-label={`Isi untuk ${k}`} className="min-w-24 flex-1" type={number(k) ? 'number' : 'text'} step="any" value={String(v)} onChange={(e) => set(number(k) && e.target.value !== '' ? Number(e.target.value) : e.target.value)} />} />
  )
}

type Agg = { name: string; fn: string; column?: string | null; separator?: string }
const aggName = (fn: string, column?: string | null) => [AGG_FN.find(([f]) => f === fn)?.[2], fn === 'count_rows' ? '' : column].filter(Boolean).join(' ')

export function AggsField({ value, columns, onChange }: { value: unknown; columns: Column[]; onChange: (v: Agg[]) => void }) {
  const rows = (Array.isArray(value) ? value : []) as Agg[]
  const put = (i: number, a: Agg) => onChange(rows.map((x, k) => (k === i ? a : x)))
  /** The name follows the choice until someone writes their own. */
  const change = (i: number, next: Partial<Agg>) => {
    const was = rows[i], a = { ...was, ...next }
    if (a.fn === 'count_rows') delete a.column
    if (was.name === aggName(was.fn, was.column)) a.name = aggName(a.fn, a.column)
    put(i, a)
  }
  const isNumber = (c: Column) => typeMark(c.type) === '123'
  return (
    <div className="flex flex-col gap-2">
      {rows.map((a, i) => {
        const numeric = a.fn === 'sum' || a.fn === 'avg'
        return (
          <Row key={i} what={a.name || 'hitungan'} onRemove={() => onChange(rows.filter((_, k) => k !== i))}>
            <NativeSelect aria-label="Hitungan" className="min-w-24 flex-1" value={a.fn} onChange={(e) => change(i, { fn: e.target.value })}>{AGG_FN.map(([f, words]) => <option key={f} value={f}>{words}</option>)}</NativeSelect>
            {a.fn !== 'count_rows' && <ColumnSelect label="Kolom" className="min-w-24 flex-1" value={a.column ?? ''} columns={columns} only={numeric ? isNumber : undefined} onChange={(c) => change(i, { column: c || null })} />}
            <label className="flex w-full items-center gap-2 pl-1 text-t3">sebagai<Input aria-label="Nama hasil hitungan" className="min-w-0 flex-1" value={a.name} onChange={(e) => put(i, { ...a, name: e.target.value })} /></label>
            {numeric && columns.length > 0 && !columns.some(isNumber) && <span className="text-caption text-warning">Tabel ini tidak punya kolom angka. Tambah langkah Ubah tipe kolom sebelum ini.</span>}
          </Row>
        )
      })}
      <AddRow onClick={() => onChange([...rows, rows.length ? { name: aggName('sum'), fn: 'sum', column: null } : { name: aggName('count_rows'), fn: 'count_rows' }])}>{rows.length ? 'Hitungan lain' : 'Tambah hitungan'}</AddRow>
    </div>
  )
}

/** Pairs of columns that must be equal. Written as one name when both sides call it the same. */
export function OnField({ value, left, right, onChange }: { value: unknown; left: Column[]; right: Column[]; onChange: (v: unknown[]) => void }) {
  const kept = (Array.isArray(value) ? value : []).map((o) => (isObj(o) ? { left: String(o.left ?? ''), right: String(o.right ?? '') } : { left: String(o), right: String(o) }))
  const rows = kept.length ? kept : [{ left: '', right: '' }]
  const save = (next: typeof rows) => onChange(next.filter((r) => r.left || r.right).map((r) => (r.left === r.right ? r.left : r)))
  const both = left.filter((c) => right.some((r) => r.name === c.name))
  return (
    <div className="flex flex-col gap-1">
      {rows.map((r, i) => (
        <Row key={i} what="pasangan kolom" onRemove={kept.length ? () => save(rows.filter((_, k) => k !== i)) : undefined}>
          <ColumnSelect label="Kolom tabel pertama" className="min-w-24 flex-1" value={r.left} columns={left} onChange={(v) => save(rows.map((x, k) => (k === i ? { left: v, right: x.right || (right.some((c) => c.name === v) ? v : '') } : x)))} />
          <span className="text-t3" aria-hidden>=</span>
          <ColumnSelect label="Kolom tabel kedua" className="min-w-24 flex-1" value={r.right} columns={right} onChange={(v) => save(rows.map((x, k) => (k === i ? { ...x, right: v } : x)))} />
        </Row>
      ))}
      <div className="flex flex-wrap gap-x-2">
        {!kept.length && both.slice(0, 3).map((c) => <Button key={c.name} variant="ghost" size="md" className="-ml-2.5 text-link" onClick={() => save([{ left: c.name, right: c.name }])}>Pakai {c.name}</Button>)}
        {kept.length > 0 && <AddRow onClick={() => onChange([...(value as unknown[]), { left: '', right: '' }])}>Kolom lain</AddRow>}
      </div>
    </div>
  )
}

/** SQL for what the rows cannot say, with the columns one click away. */
export function FormulaField({ id, value, columns, onChange, placeholder }: { id: string; value: string; columns: Column[]; onChange: (v: string) => void; placeholder?: string }) {
  const box = useRef<HTMLTextAreaElement>(null)
  const insert = (name: string) => {
    const el = box.current!, from = el.selectionStart, to = el.selectionEnd, text = quoteName(name)
    onChange(value.slice(0, from) + text + value.slice(to))
    window.setTimeout(() => { el.focus(); el.setSelectionRange(from + text.length, from + text.length) }, 0)
  }
  return (
    <div className="flex flex-col gap-1">
      <Textarea ref={box} id={id} rows={3} spellCheck={false} className="font-mono text-xs" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      <NativeSelect aria-label="Sisipkan kolom ke rumus" value="" onChange={(e) => e.target.value && insert(e.target.value)} disabled={!columns.length}>
        <option value="">Sisipkan kolom…</option>
        {columns.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
      </NativeSelect>
    </div>
  )
}

const BLANK: Part = { column: '', op: '=', value: '' }

/** A filter as rows to pick from; a rule rows cannot show is edited as a formula. */
export function ConditionField({ id, value, columns, onChange }: { id: string; value: string; columns: Column[]; onChange: (v: string) => void }) {
  const [rule, setRule] = useState<Rule | null>(() => fromSql(value))
  const [typed, setTyped] = useState(value)
  const [asFormula, setAsFormula] = useState(false)
  // Changed from outside (undo, the JSON editor): show that instead of the rows being filled in.
  if (value !== typed) { setTyped(value); setRule(fromSql(value)) }
  const write = (sql: string) => { setTyped(sql); onChange(sql) }
  if (asFormula || !rule) {
    return (
      <div className="flex flex-col gap-1">
        <FormulaField id={id} value={value} columns={columns} placeholder={'"Qty" > 0'} onChange={(v) => { write(v); setRule(fromSql(v)) }} />
        {rule && <Button variant="ghost" size="md" className="-ml-2.5 self-start text-t2" onClick={() => setAsFormula(false)}>Kembali ke pilihan</Button>}
      </div>
    )
  }
  const parts = rule.parts.length ? rule.parts : [BLANK]
  const save = (next: Rule) => { setRule(next); write(toSql(next, columns)) }
  const put = (i: number, p: Partial<Part>) => save({ ...rule, parts: parts.map((x, k) => (k === i ? { ...x, ...p } : x)) })
  return (
    <div className="flex flex-col gap-1">
      {parts.map((p, i) => {
        const type = columns.find((c) => c.name === p.column)?.type ?? ''
        const ops = [...new Set([...opsFor(type), p.op])]
        return (
          <div key={i} className="flex flex-col gap-1">
            {i > 0 && (
              <NativeSelect aria-label="Hubungan antar syarat" className="h-5! w-auto self-start border-transparent bg-transparent px-0.5 text-t2 hover:text-t1 max-md:h-11!" value={rule.join} onChange={(e) => save({ ...rule, parts, join: e.target.value as Rule['join'] })}>
                <option value="AND">dan</option><option value="OR">atau</option>
              </NativeSelect>
            )}
            <Row what="syarat" onRemove={rule.parts.length ? () => save({ ...rule, parts: parts.filter((_, k) => k !== i) }) : undefined}>
              <ColumnSelect id={i ? undefined : id} label="Kolom" className="min-w-20 flex-[1.1] px-1.5" value={p.column} columns={columns} onChange={(column) => put(i, { column, ...(opsFor(columns.find((c) => c.name === column)?.type).includes(p.op) ? {} : { op: '=' as Op }) })} />
              <NativeSelect aria-label="Perbandingan" className="min-w-24 flex-[1.2] px-1.5" value={p.op} onChange={(e) => put(i, { op: e.target.value as Op })}>{ops.map((o) => <option key={o} value={o}>{OP_LABEL[o]}</option>)}</NativeSelect>
              {needsValue(p.op) && (
                <Input aria-label="Nilai" className={cn('flex-1 px-2', p.op === 'in' || type.toUpperCase() === 'DATE' ? 'min-w-full' : typeMark(type) === '123' ? 'min-w-14' : 'min-w-20')} value={p.value} onChange={(e) => put(i, { value: e.target.value })}
                  type={p.op !== 'in' && type.toUpperCase() === 'DATE' ? 'date' : 'text'} inputMode={typeMark(type) === '123' && p.op !== 'in' ? 'decimal' : undefined}
                  placeholder={p.op === 'in' ? 'Medan, Pusat' : typeMark(type) === '123' ? '0' : 'Nilai'} />
              )}
            </Row>
          </div>
        )
      })}
      <div className="flex flex-wrap items-center gap-x-3">
        <AddRow onClick={() => setRule({ ...rule, parts: [...parts, BLANK] })}>Syarat lain</AddRow>
        <Button variant="ghost" size="md" className="-mr-2.5 ml-auto text-t3" onClick={() => setAsFormula(true)}>Tulis rumus</Button>
      </div>
    </div>
  )
}

/** A list of words typed one by one. */
export function WordsField({ id, value, onChange, placeholder = 'ketik lalu Enter' }: { id: string; value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [draft, setDraft] = useState('')
  const add = () => { const t = draft.trim(); if (t && !value.includes(t)) onChange([...value, t]); setDraft('') }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() }
    if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
  }
  return (
    <div className="flex min-h-[var(--control-h)] flex-wrap items-center gap-1 rounded-control border border-input bg-canvas px-1 py-0.5 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/40">
      {value.map((x) => (
        <span key={x} className="inline-flex items-center rounded bg-raised pl-1.5 text-body text-t1">
          {x}
          <button type="button" className="tap-inset relative grid h-5 w-4.5 cursor-pointer place-items-center rounded-sm border-0 bg-transparent p-0 text-t3 hover:text-t1" aria-label={`Hapus ${x}`} onClick={() => onChange(value.filter((y) => y !== x))}><X className="size-3" /></button>
        </span>
      ))}
      <input id={id} className={cn('flex-1 border-0', value.length ? 'w-3 min-w-3' : 'min-w-20',
        ' bg-transparent px-0.5 text-body text-t1 outline-none placeholder:text-t3')} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={key} onBlur={add} placeholder={value.length ? '' : placeholder} />
    </div>
  )
}
