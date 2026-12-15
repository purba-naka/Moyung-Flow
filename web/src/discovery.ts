import type { ColumnProfile, Profile } from './api'
import { fmtNum } from './lib'
import { TERM } from './labels'
/**
 * Parsing for moyung's `workbook_map` text on a single-table file (csv/tsv/parquet/json):
 *
 *   F1|rkap.csv|csv|19 rows|4 columns
 *   delimiter ',' (detected; header row assumed)      <- optional
 *     unit VARCHAR                                     <- schema, indented "name TYPE"
 *   first rows:
 *     Amoniak|Produksi|2026-01|41.2
 *   last rows (look here for a total row):
 *     Total||2026-01|144.8
 *   source: {"kind":"csv",...}
 *
 * Anything that does not match (e.g. Excel workbooks with sheets/regions) returns null and the
 * caller falls back to the raw text, so a format change in moyung never hides information.
 */

export type TableMap = {
  ref: string
  filename: string
  kind: string
  rows: number | null
  columns: number | null
  delimiter: string | null
  delimiterNote: string | null
  schema: { name: string; type: string }[]
  first: string[][]
  last: string[][]
  source: string | null
  /** Lines the parser did not understand; shown so nothing is lost. */
  extra: string[]
}

const HEAD = /^(F\d+)\|([^|]+)\|([^|]+)\|(\d+) rows?\|(\d+) columns?\s*$/

export function parseTableMap(text: string): TableMap | null {
  const lines = text.replace(/\r/g, '').split('\n')
  const head = HEAD.exec(lines[0] ?? '')
  if (!head) return null
  const map: TableMap = {
    ref: head[1], filename: head[2], kind: head[3], rows: Number(head[4]), columns: Number(head[5]),
    delimiter: null, delimiterNote: null, schema: [], first: [], last: [], source: null, extra: [],
  }
  let mode: 'schema' | 'first' | 'last' = 'schema'
  for (const raw of lines.slice(1)) {
    if (!raw.trim()) continue
    const indented = /^\s+/.test(raw)
    const line = raw.trim()
    let m: RegExpExecArray | null
    if (!indented && (m = /^delimiter '(.*)'\s*(?:\((.*)\))?$/.exec(line))) { map.delimiter = m[1]; map.delimiterNote = m[2] ?? null; continue }
    if (!indented && /^first rows\b/i.test(line)) { mode = 'first'; continue }
    if (!indented && /^last rows\b/i.test(line)) { mode = 'last'; continue }
    if (!indented && line.startsWith('source:')) { map.source = line.slice('source:'.length).trim(); continue }
    if (indented && mode === 'schema' && (m = /^(\S+)\s+(.+)$/.exec(line))) { map.schema.push({ name: m[1], type: m[2] }); continue }
    if (indented && mode !== 'schema') { (mode === 'first' ? map.first : map.last).push(line.split('|')); continue }
    map.extra.push(raw)
  }
  return map.schema.length || map.first.length ? map : null
}

/** Header line only: cheap stats for the file list. */
export function parseMapHeader(text: string): { rows: number; columns: number } | null {
  const m = HEAD.exec(text.split('\n')[0] ?? '')
  return m ? { rows: Number(m[4]), columns: Number(m[5]) } : null
}

export type TypeTone = 'info' | 'agent' | 'teal' | 'success' | 'neutral'

/** Badge tone per data type family: text blue, float purple, integer teal, temporal green. */
export function typeTone(type: string): TypeTone {
  const t = type.toUpperCase()
  if (/CHAR|STRING|TEXT|UTF8|VARCHAR/.test(t)) return 'info'
  if (/DOUBLE|FLOAT|REAL|DECIMAL|NUMERIC/.test(t)) return 'agent'
  if (/DATE|TIME|INTERVAL/.test(t)) return 'success'
  if (/\bU?(TINY|SMALL|BIG|HUGE)?INT(EGER)?\d*\b/.test(t)) return 'teal'
  return 'neutral'
}

const TOTAL_WORD = /^(grand\s*)?(sub\s*)?(total|jumlah|subtotal|sum)\b/i

/**
 * A row that looks like a total: its first text cell is a total word, or (in the tail) the label
 * columns are mostly empty while a number remains. Heuristic only: the UI says "potensi".
 */
export function isLikelyTotal(row: string[], schema: { type: string }[], inTail: boolean): boolean {
  if (row.some((c) => TOTAL_WORD.test(c.trim()))) return true
  if (!inTail || !schema.length) return false
  const textIdx = schema.map((s, i) => (typeTone(s.type) === 'info' ? i : -1)).filter((i) => i >= 0)
  if (textIdx.length < 2) return false
  const empty = textIdx.filter((i) => !row[i]?.trim()).length
  return empty >= Math.ceil(textIdx.length / 2)
}

export const isNumeric = (s: string) => /^-?\d[\d.,]*(e[+-]?\d+)?$/i.test(s.trim())

/** Pretty-print JSON when possible (moyung prints it on one line). */
export function prettyJson(src: string): string {
  try { return JSON.stringify(JSON.parse(src), null, 2) } catch { return src }
}

export type JsonToken = { t: 'key' | 'str' | 'num' | 'lit' | 'punct' | 'ws'; v: string }

/** Tiny JSON tokenizer for syntax colouring (no HTML is generated; React renders spans). */
export function tokenizeJson(src: string): JsonToken[] {
  const out: JsonToken[] = []
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(true|false|null)|([{}[\],:])|(\s+)|(.)/g
  for (const m of src.matchAll(re)) {
    if (m[1]) {
      out.push({ t: m[2] ? 'key' : 'str', v: m[1] })
      if (m[2]) out.push({ t: 'punct', v: m[2] })
    } else if (m[3]) out.push({ t: 'num', v: m[3] })
    else if (m[4]) out.push({ t: 'lit', v: m[4] })
    else if (m[5]) out.push({ t: 'punct', v: m[5] })
    else out.push({ t: 'ws', v: m[0] })
  }
  return out
}

/** Session cache of per-file stats, keyed by content hash (a file never changes under its sha). */
const statCache = new Map<string, Promise<{ rows: number; columns: number } | null>>()
export function fileStats(sha: string, load: () => Promise<string>) {
  let p = statCache.get(sha)
  if (!p) {
    p = load().then(parseMapHeader, () => null)
    statCache.set(sha, p)
  }
  return p
}

export const TABULAR_KINDS = new Set(['csv', 'tsv', 'parquet', 'json', 'jsonl'])

/** moyung glues a summary sentence to the header ("F1 72 sheets. id|name|used"); split it off. */
export function splitSummary(first: string): { summary: string; header: string } {
  const cut = first.slice(0, first.indexOf('|')).lastIndexOf('. ')
  return cut < 0 ? { summary: '', header: first } : { summary: first.slice(0, cut + 1), header: first.slice(cut + 2) }
}

export type ParsedSample = { meta: string; heads: string[]; rows: string[][]; notes: string }

/**
 * sample_data text: optional first line "label: basis, sha ..., at ...", then `a|b|c` under the
 * column names, then free text after a blank line. moyung writes an empty cell for NULL.
 */
export function parseSample(text: string): ParsedSample | null {
  const lines = text.split('\n')
  let i = 0
  let meta = ''
  if (lines[0] && /, sha [0-9a-f]+/.test(lines[0]) && !lines[0].includes('|')) { meta = lines[0]; i = 1 }
  else if (lines[0] && !lines[0].includes('|')) return null
  if (i >= lines.length || !lines[i]) return null
  const heads = lines[i].split('|')
  const rows: string[][] = []
  let j = i + 1
  for (; j < lines.length && lines[j] !== ''; j++) rows.push(lines[j].split('|'))
  return { meta, heads, rows, notes: lines.slice(j).join('\n').trim() }
}


export type Finding = { title: string; detail: string; cols: string[]; tone: 'warn' | 'info' }

/** Quality findings, derived only from what moyung's full profile computed. Nothing is guessed. */
export function qualityFindings(p: Profile): Finding[] {
  const by = (f: (c: ColumnProfile) => boolean) => p.columns.filter(f).map((c) => c.name)
  const out: Finding[] = []
  if (p.duplicate_rows > 0) out.push({ title: `${fmtNum(p.duplicate_rows)} baris duplikat`, detail: 'Baris yang seluruh nilainya sama dengan baris lain.', cols: [], tone: 'warn' })
  const empty = by((c) => p.rows > 0 && c.null === p.rows)
  if (empty.length) out.push({ title: `${empty.length} kolom kosong seluruhnya`, detail: 'Tidak membawa informasi; pertimbangkan untuk dikecualikan.', cols: empty, tone: 'warn' })
  const mostly = by((c) => p.rows > 0 && c.null < p.rows && c.null / p.rows >= 0.5)
  if (mostly.length) out.push({ title: `${mostly.length} kolom sebagian besar kosong`, detail: 'Setengah baris atau lebih bernilai kosong.', cols: mostly, tone: 'warn' })
  const outl = by((c) => !!c.outliers)
  if (outl.length) out.push({ title: `${outl.length} kolom punya ${TERM.outlier}`, detail: 'Nilai di luar 1,5 × IQR. Periksa apakah salah ketik atau memang wajar.', cols: outl, tone: 'warn' })
  const nonf = by((c) => !!c.non_finite)
  if (nonf.length) out.push({ title: `${nonf.length} kolom berisi NaN/Inf`, detail: 'Nilai angka yang tidak terhingga atau bukan angka.', cols: nonf, tone: 'warn' })
  const fold = by((c) => c.distinct_folded != null && c.distinct_folded < c.distinct)
  if (fold.length) out.push({ title: `${fold.length} kolom beda hanya karena spasi/huruf`, detail: 'Nilai seperti "Urea" dan "urea " dihitung berbeda.', cols: fold, tone: 'warn' })
  const one = by((c) => p.rows > 1 && c.distinct === 1)
  if (one.length) out.push({ title: `${one.length} kolom hanya satu nilai`, detail: 'Konstan di semua baris.', cols: one, tone: 'info' })
  if (p.key_candidates.length) out.push({ title: TERM.keyCandidate, detail: 'Kombinasi kolom yang unik per baris.', cols: p.key_candidates.slice(0, 4).map((k) => k.join(' + ')), tone: 'info' })
  return out
}
