import { describe, expect, it } from 'vitest'
import type { ColumnProfile } from './api'
import { chartBars, columnIssues, kindWord, outliersQuery, valueQuery } from './columnFacts'

const col = (over: Partial<ColumnProfile>): ColumnProfile => ({ name: 'Qty', type: 'BIGINT', null: 0, distinct: 5, unique: false, ...over })

describe('chartBars', () => {
  it('covers min to max without gaps, and the last bar holds the max', () => {
    const b = chartBars(col({ min: 0, max: 10, bins: [1, 2] }))
    expect(b.map((x) => x.label)).toEqual(['0 sampai 5', '5 sampai 10'])
    expect(b.map((x) => x.query.where)).toEqual(['"Qty" >= 0 AND "Qty" < 5', '"Qty" >= 5 AND "Qty" <= 10'])
  })
  it('few whole numbers get one bar each', () => {
    expect(chartBars(col({ min: 1, max: 3, bins: [1, 0, 2] })).map((x) => [x.label, x.query.where])).toEqual([['1', '"Qty" = 1'], ['2', '"Qty" = 2'], ['3', '"Qty" = 3']])
  })
  it('dates are counted in seconds and shown as days', () => {
    const b = chartBars(col({ name: 'Tgl', type: 'DATE', min: '2026-01-01', max: '2026-01-03', bins: [1, 1] }))
    expect(b[0].label).toBe('2026-01-01 sampai 2026-01-02')
    expect(b[1].query.where).toBe('epoch("Tgl") >= 1767312000 AND epoch("Tgl") <= 1767398400')
  })
  it('one single value is one bar; text has none', () => {
    expect(chartBars(col({ min: 4, max: 4, bins: [9, 0] }))).toHaveLength(1)
    expect(chartBars(col({ type: 'VARCHAR' }))).toEqual([])
  })
})

it('names and values with quotes cannot break out of the condition', () => {
  expect(valueQuery(col({ name: 'a"b' }), "it's").where).toBe(`CAST("a""b" AS VARCHAR) = 'it''s'`)
})

it('outliers use the same rule the profile counted them with', () => {
  expect(outliersQuery(col({ outliers: 2, q25: 10, q75: 20 }))?.where).toBe('"Qty" < -5 OR "Qty" > 35')
  expect(outliersQuery(col({ outliers: 0, q25: 10, q75: 20 }))).toBeUndefined()
})

it.each([
  [{ null: 10 }, ['kosong semua']],
  [{ null: 6 }, ['60% kosong']],
  [{ null: 1 }, []],
  [{ distinct: 5, distinct_folded: 3 }, ['2 nilai beda hanya karena spasi atau huruf besar']],
])('issues of %j', (over, want) => { expect(columnIssues(col(over), 10).map((i) => i.text)).toEqual(want) })

it.each([['DATE', 'Tanggal'], ['BIGINT', 'Angka'], ['DECIMAL(10,2)', 'Angka'], ['VARCHAR', 'Teks'], ['BOOLEAN', 'Ya/tidak']])('%s is %s', (t, w) => { expect(kindWord(t)).toBe(w) })
