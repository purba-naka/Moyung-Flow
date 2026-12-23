import type { ColumnProfile, Profile } from './api'
import { qualityFindings } from './discovery'
import { fmtNum } from './lib'

/** Which rows to show. `label` is set when a click chose them, and is shown so it can be undone. */
export type RowQuery = { strategy: 'head_tail' | 'head' | 'tail' | 'random' | 'duplicates' | 'nulls' | 'where'; column?: string; where?: string; label?: string }

export type Issue = { text: string; column?: string; query?: RowQuery }

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`
const text = (v: string) => `'${v.replace(/'/g, "''")}'`

export const isDate = (type: string) => /^(DATE|TIMESTAMP)/i.test(type)
export const kindWord = (type: string) =>
  isDate(type) ? 'Tanggal' : /^(U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|FLOAT|DOUBLE|REAL|DECIMAL.*)$/i.test(type) ? 'Angka' : /^BOOL/i.test(type) ? 'Ya/tidak' : /^TIME/i.test(type) ? 'Waktu' : 'Teks'

export const nullsQuery = (c: ColumnProfile): RowQuery => ({ strategy: 'nulls', column: c.name, label: `${c.name} kosong` })
export const valueQuery = (c: ColumnProfile, v: string): RowQuery => ({ strategy: 'where', where: `CAST(${ident(c.name)} AS VARCHAR) = ${text(v)}`, label: `${c.name} = ${v}` })

/** Rows outside 1.5 times the middle half's width, the rule moyung counts outliers with. */
export function outliersQuery(c: ColumnProfile): RowQuery | undefined {
  if (!c.outliers || c.q25 == null || c.q75 == null) return undefined
  const w = 1.5 * (c.q75 - c.q25)
  return { strategy: 'where', where: `${ident(c.name)} < ${c.q25 - w} OR ${ident(c.name)} > ${c.q75 + w}`, label: `${c.name} di luar kebiasaan` }
}

const day = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10)

/** The steps of the small chart: how many rows, from where to where, and the rows behind each bar. */
export function chartBars(c: ColumnProfile): { count: number; label: string; query: RowQuery }[] {
  if (!c.bins || c.min == null || c.max == null) return []
  const date = isDate(c.type)
  // moyung gives times without a zone; read them as UTC, the way the engine's epoch() does.
  const at = (v: number | string) => (date ? Date.parse(`${String(v).replace(' ', 'T')}${String(v).length > 10 ? 'Z' : ''}`) / 1000 : Number(v))
  const lo = at(c.min), hi = at(c.max), n = c.bins.length
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return []
  const value = date ? `epoch(${ident(c.name)})` : ident(c.name)
  const show = (v: number) => (date ? day(v) : fmtNum(Math.round(v * 100) / 100))
  if (hi === lo) return [{ count: c.bins[0], label: show(lo), query: { strategy: 'where', where: `${value} = ${lo}`, label: `${c.name} = ${show(lo)}` } }]
  // Few whole numbers: one bar each.
  if (/INT/i.test(c.type) && n === hi - lo + 1) return c.bins.map((count, i) => ({ count, label: show(lo + i), query: { strategy: 'where', where: `${value} = ${lo + i}`, label: `${c.name} = ${show(lo + i)}` } }))
  return c.bins.map((count, i) => {
    const a = lo + ((hi - lo) * i) / n, b = lo + ((hi - lo) * (i + 1)) / n
    const label = `${show(a)} sampai ${show(b)}`
    return { count, label, query: { strategy: 'where', where: `${value} >= ${a} AND ${value} ${i === n - 1 ? '<=' : '<'} ${i === n - 1 ? hi : b}`, label: `${c.name} ${label}` } }
  })
}

/** What is worth checking in a column, in plain words, with the rows it is about. */
export function columnIssues(c: ColumnProfile, rows: number): Issue[] {
  const out: Issue[] = []
  const add = (t: string, query?: RowQuery) => out.push({ text: t, column: c.name, query })
  if (rows > 0 && c.null === rows) add('kosong semua')
  else if (rows > 0 && c.null / rows >= 0.5) add(`${Math.round((c.null / rows) * 100)}% kosong`, nullsQuery(c))
  if (c.outliers) add(`${fmtNum(c.outliers)} angka di luar kebiasaan`, outliersQuery(c))
  if (c.non_finite) add(`${fmtNum(c.non_finite)} nilai bukan angka (NaN)`)
  if (c.distinct_folded != null && c.distinct_folded < c.distinct) add(`${fmtNum(c.distinct - c.distinct_folded)} nilai beda hanya karena spasi atau huruf besar`)
  return out
}

/** Everything to check in a table: rows first, then column by column. */
export function tableIssues(p: Profile): Issue[] {
  const dup = qualityFindings(p).some((f) => f.title.includes('duplikat')) ? [{ text: `${fmtNum(p.duplicate_rows)} baris ganda`, query: { strategy: 'duplicates' as const, label: 'baris ganda' } }] : []
  return [...dup, ...p.columns.flatMap((c) => columnIssues(c, p.rows))]
}

const TOTAL = /^(grand\s*)?(sub\s*)?(total|jumlah|subtotal)\b/i
/** A total standing among the records would be counted twice. */
export function totalRow(tail: { rows: (string | number | boolean | null)[][]; positions: number[] } | undefined): Issue[] {
  const i = tail?.rows.findIndex((r) => r.some((v) => typeof v === 'string' && TOTAL.test(v.trim()))) ?? -1
  return i < 0 ? [] : [{ text: `baris ${fmtNum(tail!.positions[i])} sepertinya baris total`, query: { strategy: 'tail', label: 'baris akhir' } }]
}
