/** Column type as the mark spreadsheet people know: 123, abc, a date, yes/no. The full type stays in the tooltip. */
export function typeMark(type: string): string {
  const t = type.toUpperCase()
  if (/^(U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|FLOAT|DOUBLE|REAL|DECIMAL.*)$/.test(t)) return '123'
  if (/^(DATE|TIME)/.test(t)) return 'tgl'
  if (t === 'BOOLEAN') return 'y/t'
  if (/^(VARCHAR|TEXT|CHAR|STRING)/.test(t)) return 'abc'
  return type.toLowerCase().slice(0, 6)
}
