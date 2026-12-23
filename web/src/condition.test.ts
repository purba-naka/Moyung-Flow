import { describe, expect, it } from 'vitest'
import { fromSql, toSql } from './condition'

const COLS = [{ name: 'Qty', type: 'BIGINT' }, { name: 'Unit Kerja', type: 'VARCHAR' }, { name: 'Tanggal', type: 'DATE' }]

describe('condition', () => {
  it('writes values the way their column needs them', () => {
    expect(toSql({ join: 'AND', parts: [
      { column: 'Qty', op: '>', value: '5' }, { column: 'Unit Kerja', op: '=', value: "Jum'at" },
      { column: 'Tanggal', op: '>=', value: '2026-01-31' }, { column: 'Unit Kerja', op: 'in', value: 'Medan, Pusat' },
    ] }, COLS)).toBe(`"Qty" > 5 AND "Unit Kerja" = 'Jum''at' AND "Tanggal" >= DATE '2026-01-31' AND "Unit Kerja" IN ('Medan', 'Pusat')`)
  })
  it('leaves out rows that are not finished', () => {
    expect(toSql({ join: 'AND', parts: [{ column: 'Qty', op: '>', value: ' ' }, { column: '', op: '=', value: 'x' }] }, COLS)).toBe('')
  })
  it('reads back what it writes', () => {
    const sql = `"Qty" > 5 OR "Unit Kerja" ILIKE '%med%' OR "Tanggal" IS NOT NULL OR "Unit Kerja" IN ('Medan', 'Pusat')`
    expect(toSql(fromSql(sql)!, COLS)).toBe(sql)
  })
  it('keeps a number a number while the columns are still being read', () => {
    const rule = fromSql('"Qty" > 3')!
    expect(toSql({ ...rule, parts: [{ ...rule.parts[0], value: '7' }] }, [])).toBe('"Qty" > 7')
  })
  it('reads plain names and leaves alone what rows cannot show', () => {
    expect(fromSql('Qty != 3')).toEqual({ join: 'AND', parts: [{ column: 'Qty', op: '<>', value: '3', raw: true }] })
    for (const sql of ['"Qty" > 1 AND ("a" = 1 OR "b" = 2)', 'lower("a") = \'x\'', '"Qty" > 1 AND "a" = 1 OR "b" = 2', '"a" > "b"', '"a" > 1 + 2']) expect(fromSql(sql)).toBeNull()
  })
})
