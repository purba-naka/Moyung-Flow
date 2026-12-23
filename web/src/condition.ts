import { typeMark } from './components/FlowNode/typeMark'
import type { Column } from './draft'

/* A filter rule as rows of "column, comparison, value" and back to the SQL the engine reads. */

export type Op = '=' | '<>' | '>' | '>=' | '<' | '<=' | 'has' | 'in' | 'empty' | 'filled'
/** `raw`: read back from a rule where the value stood without quotes, as a number does. */
export type Part = { column: string; op: Op; value: string; raw?: boolean }
export type Rule = { join: 'AND' | 'OR'; parts: Part[] }

const TEXT: Op[] = ['=', '<>', 'has', 'in', 'filled', 'empty']
const AMOUNT: Op[] = ['=', '<>', '>', '>=', '<', '<=', 'in', 'filled', 'empty']
export const opsFor = (type = ''): Op[] => (['123', 'tgl'].includes(typeMark(type)) ? AMOUNT : typeMark(type) === 'y/t' ? ['=', 'filled', 'empty'] : TEXT)
export const OP_LABEL: Record<Op, string> = {
  '=': 'sama dengan', '<>': 'bukan', '>': 'lebih dari', '>=': 'minimal', '<': 'kurang dari', '<=': 'maksimal',
  has: 'memuat', in: 'salah satu dari', empty: 'kosong', filled: 'tidak kosong',
}
export const needsValue = (op: Op) => op !== 'empty' && op !== 'filled'

export const quoteName = (name: string) => `"${name.replace(/"/g, '""')}"`
const quoteText = (v: string) => `'${v.replace(/'/g, "''")}'`

function literal(value: string, type: string, raw?: boolean): string {
  const v = value.trim(), t = type.toUpperCase()
  if ((type ? typeMark(type) === '123' : raw) && /^-?\d+(\.\d+)?$/.test(v)) return v
  if (t === 'BOOLEAN' && /^(true|false)$/i.test(v)) return v.toLowerCase()
  if (t === 'DATE') return `DATE ${quoteText(v)}`
  if (t.startsWith('TIMESTAMP')) return `TIMESTAMP ${quoteText(v)}`
  return quoteText(v)
}

/** Rows that are not finished yet are left out. */
export function toSql(rule: Rule, columns: Column[]): string {
  const type = new Map(columns.map((c) => [c.name, c.type]))
  return rule.parts.flatMap((p) => {
    if (!p.column || (needsValue(p.op) && !p.value.trim())) return []
    const col = quoteName(p.column), t = type.get(p.column) ?? ''
    if (p.op === 'empty') return [`${col} IS NULL`]
    if (p.op === 'filled') return [`${col} IS NOT NULL`]
    if (p.op === 'has') return [`${col} ILIKE ${quoteText(`%${p.value.trim()}%`)}`]
    if (p.op === 'in') return [`${col} IN (${p.value.split(',').map((v) => v.trim()).filter(Boolean).map((v) => literal(v, t, p.raw)).join(', ')})`]
    return [`${col} ${p.op} ${literal(p.value, t, p.raw)}`]
  }).join(` ${rule.join} `)
}

const NAME = String.raw`(?:"((?:[^"]|"")+)"|([A-Za-z_]\w*))`
const VALUE = String.raw`(?:(?:DATE|TIMESTAMP)\s+)?'(?:[^']|'')*'|-?\d+(?:\.\d+)?|true|false`
const PART = new RegExp(String.raw`^\s*${NAME}\s*(?:(IS\s+NOT\s+NULL)|(IS\s+NULL)|ILIKE\s+'%((?:[^'%_]|'')*)%'|IN\s*\(\s*((?:${VALUE})(?:\s*,\s*(?:${VALUE}))*)\s*\)|(>=|<=|<>|!=|=|>|<)\s*(${VALUE}))(?=\s|$)`, 'i')
const plainValue = (v: string) => { const m = /'((?:[^']|'')*)'$/.exec(v.trim()); return m ? m[1].replace(/''/g, "'") : v.trim() }

/** The rows of a rule, or nothing when it says more than rows can show. */
export function fromSql(sql: string): Rule | null {
  let rest = sql.trim()
  if (!rest) return { join: 'AND', parts: [] }
  const parts: Part[] = []
  let join: Rule['join'] | undefined
  for (;;) {
    const m = PART.exec(rest)
    if (!m) return null
    const column = m[1]?.replace(/""/g, '"') ?? m[2]
    if (m[3]) parts.push({ column, op: 'filled', value: '' })
    else if (m[4]) parts.push({ column, op: 'empty', value: '' })
    else if (m[5] !== undefined) parts.push({ column, op: 'has', value: m[5].replace(/''/g, "'") })
    else if (m[6] !== undefined) {
      const values = (m[6].match(new RegExp(VALUE, 'gi')) ?? []).map(plainValue)
      if (values.some((v) => v.includes(','))) return null
      parts.push({ column, op: 'in', value: values.join(', '), ...(!m[6].includes("'") && { raw: true }) })
    } else parts.push({ column, op: (m[7] === '!=' ? '<>' : m[7]) as Op, value: plainValue(m[8]), ...(!m[8].includes("'") && { raw: true }) })
    rest = rest.slice(m[0].length)
    if (!rest.trim()) return { join: join ?? 'AND', parts }
    const j = /^\s+(AND|OR)\s+/i.exec(rest)
    const word = j?.[1].toUpperCase() as Rule['join'] | undefined
    if (!j || (join && join !== word)) return null
    join = word
    rest = rest.slice(j[0].length)
  }
}
