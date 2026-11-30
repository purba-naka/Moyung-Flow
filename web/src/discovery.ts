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
