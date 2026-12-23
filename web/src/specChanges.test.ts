import { describe, expect, it } from 'vitest'
import { changeGraph, compareSpecs, exactRule, fmtValue, versionOf } from './specChanges'

const V2 = {
  sources: { jual: { kind: 'csv', file_role: 'jual' } },
  steps: [
    { id: 'terjual', node: 'filter', inputs: ['jual'], config: { where: '"Qty" > 0' } },
    { id: 'besar', node: 'filter', inputs: ['terjual'], config: { where: '"Qty" >= 8' } },
  ],
  checks: { ada: { kind: 'row_count', table: 'terjual', min: 1 } },
  outputs: { pesanan_besar: { input: 'besar', format: 'parquet' } },
}
const REKAP = { id: 'rekap', node: 'group_by', inputs: ['terjual'], config: { by: ['Unit', 'Item'], aggs: [{ name: 'Total', fn: 'sum', column: 'Qty' }] } }
const pick = (items: ReturnType<typeof compareSpecs>, name: string) => items.find((i) => i.name === name)!

describe('compareSpecs', () => {
  it('the same spec with keys in another order has no changes', () => {
    const again = { outputs: V2.outputs, checks: { ada: { min: 1, table: 'terjual', kind: 'row_count' } }, steps: V2.steps, sources: V2.sources }
    expect(compareSpecs(V2, again).every((i) => i.change === 'same')).toBe(true)
  })

  it('an added step lists every setting', () => {
    const it = pick(compareSpecs(V2, { ...V2, steps: [...V2.steps, REKAP] }), 'rekap')
    expect(it).toMatchObject({ change: 'added', kind: 'group_by', section: 'steps' })
    expect(it.fields).toEqual([
      { key: expect.any(String), label: 'dari', before: undefined, after: 'terjual' },
      { key: expect.any(String), label: 'kelompok', before: undefined, after: 'Unit, Item' },
      { key: expect.any(String), label: 'hitung', before: undefined, after: 'Total = sum(Qty)' },
    ])
  })

  it('a sort does not claim to group', () => {
    const items = compareSpecs(V2, { ...V2, steps: [...V2.steps, { id: 'urut', node: 'sort', inputs: ['besar'], config: { by: ['Qty'] } }] })
    expect(pick(items, 'urut').fields[1]).toEqual({ key: expect.any(String), label: 'menurut', before: undefined, after: 'Qty' })
  })

  it('a changed step lists only what changed, with both values', () => {
    const steps = [V2.steps[0], { ...V2.steps[1], inputs: ['jual'], config: { where: '"Qty" >= 10' } }]
    const items = compareSpecs(V2, { ...V2, steps })
    expect(pick(items, 'terjual').change).toBe('same')
    expect(pick(items, 'besar').fields).toEqual([
      { key: expect.any(String), label: 'dari', before: 'terjual', after: 'jual' },
      { key: expect.any(String), label: 'kondisi', before: '"Qty" >= 8', after: '"Qty" >= 10' },
    ])
  })

  it('a different operation, a removed setting and a removed part are all visible', () => {
    const items = compareSpecs(V2, { ...V2, checks: {}, steps: [V2.steps[0], { id: 'besar', node: 'sort', inputs: ['terjual'], config: {} }] })
    expect(pick(items, 'besar').fields).toEqual([
      { key: expect.any(String), label: 'jenis', before: 'filter', after: 'sort' },
      { key: expect.any(String), label: 'kondisi', before: '"Qty" >= 8', after: undefined },
    ])
    expect(pick(items, 'ada')).toMatchObject({ change: 'removed', section: 'checks' })
  })

  it('an output format change is listed once', () => {
    const items = compareSpecs(V2, { ...V2, outputs: { pesanan_besar: { input: 'besar', format: 'csv' } } })
    expect(pick(items, 'pesanan_besar').fields).toEqual([{ key: expect.any(String), label: 'format', before: 'parquet', after: 'csv' }])
  })

  it('values that read the same but differ in type are shown as written', () => {
    const items = compareSpecs(V2, { ...V2, checks: { ada: { kind: 'row_count', table: 'terjual', min: '1' } } })
    expect(pick(items, 'ada').fields).toEqual([{ key: expect.any(String), label: 'min', before: '1', after: '"1"' }])
  })

  it('a section the UI does not know is never hidden', () => {
    const items = compareSpecs(V2, { ...V2, ml: { target: 'Qty' } })
    expect(pick(items, 'ml')).toMatchObject({ section: 'other', change: 'added', fields: [{ key: expect.any(String), label: 'isi', after: 'target Qty' }] })
  })

  it('the exact rule lists every setting, also of a removed part', () => {
    const gone = pick(compareSpecs(V2, { ...V2, checks: {} }), 'ada')
    expect(exactRule(gone).map((f) => [f.label, f.after])).toEqual([['tabel', 'terjual'], ['min', '1']])
    expect(exactRule(pick(compareSpecs(null, V2), 'besar')).map((f) => [f.label, f.after])).toEqual([['dari', 'terjual'], ['kondisi', '"Qty" >= 8']])
  })

  it('without an earlier version everything is added', () => {
    expect(new Set(compareSpecs(null, V2).map((i) => i.change))).toEqual(new Set(['added']))
  })
})

describe('changeGraph', () => {
  it('keeps the changed parts and their neighbours only', () => {
    const g = changeGraph(compareSpecs(V2, { ...V2, steps: [...V2.steps, REKAP] }))
    expect(g.nodes.map((n) => n.id)).toEqual(['steps:terjual', 'steps:rekap'])
    expect(g.edges).toEqual([{ source: 'steps:terjual', target: 'steps:rekap' }])
  })

  it('a removed step keeps the line it had', () => {
    const g = changeGraph(compareSpecs({ ...V2, steps: [...V2.steps, REKAP] }, V2))
    expect(g.nodes.find((n) => n.id === 'steps:rekap')?.change).toBe('removed')
    expect(g.edges).toContainEqual({ source: 'steps:terjual', target: 'steps:rekap' })
  })

  it('nothing changed: nothing to draw', () => {
    expect(changeGraph(compareSpecs(V2, V2)).nodes).toEqual([])
  })
})

it.each([[[], '(kosong)'], ['', '""'], [true, 'true'], [{ name: 'Lap', index: 0 }, 'name Lap, index 0'], [null, 'null']])('fmtValue(%j) = %s', (v, want) => {
  expect(fmtValue(v)).toBe(want)
})

it.each([['v3', 3], ['drift:ab', null], [null, null]])('versionOf(%j) = %j', (r, want) => {
  expect(versionOf(r)).toBe(want)
})
