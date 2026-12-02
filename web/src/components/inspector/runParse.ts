/** "sources.rkap: 243 more rows..." -> where chip + message. No colon, no chip. */
export function splitWhere(text: string): { where?: string; message: string } {
  const m = /^([A-Za-z0-9_.\-[\]]+): (.*)$/s.exec(text)
  return m ? { where: m[1], message: m[2] } : { message: text }
}

/** "rkap.Desain Harian (81 non-zero)" -> table, column and how many values were not zero. */
export function parseLost(s: string): { table?: string; column: string; nonZero?: number } {
  const m = /^(.*) \((\d+) non-zero\)$/s.exec(s)
  const label = m ? m[1] : s
  const nonZero = m ? Number(m[2]) : undefined
  const i = label.indexOf('.')
  return i > 0 ? { table: label.slice(0, i), column: label.slice(i + 1), nonZero } : { column: label, nonZero }
}
