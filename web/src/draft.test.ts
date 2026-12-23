import { describe, expect, it } from 'vitest'
import { addStep, applyPatch, compareDraft, downstreamOf, draftReport, duplicateStep, freeName, removeStep, renameStep, specGraph, type SpecShape } from './draft'

const SPEC: SpecShape = {
  sources: { jual: { kind: 'csv', file_role: 'jual' } },
  steps: [
    { id: 'ada', node: 'filter', inputs: ['jual'], config: { where: '"Qty" > 0' } },
    { id: 'rekap', node: 'group_by', inputs: ['ada'], config: { by: ['Unit'], aggs: [] } },
  ],
  checks: { isi: { kind: 'not_null', table: 'ada', columns: ['Qty'] }, total: { kind: 'range', table: 'rekap', column: 'Total', min: 0 } },
  outputs: { hasil: { input: 'ada', format: 'csv' } },
}

describe('draft', () => {
  it('puts a step between a table and what reads it, or starts a branch', () => {
    const between = addStep(SPEC, 'ada', 'sort', 'urut', {}, true)
    expect(between.id).toBe('jual_urut')
    expect(between.spec.steps!.map((s) => [s.id, s.inputs])).toEqual([['ada', ['jual']], ['jual_urut', ['ada']], ['rekap', ['jual_urut']]])
    expect(between.spec.outputs!.hasil.input).toBe('jual_urut')
    const branch = addStep(SPEC, 'ada', 'sort', 'urut', {}, false)
    expect(branch.spec.steps!.find((s) => s.id === 'rekap')!.inputs).toEqual(['ada'])
    expect(SPEC.steps).toHaveLength(2)
  })
  it('reconnects readers when a step goes, and names the checks that cannot follow', () => {
    const cols = { jual: [{ name: 'Qty', type: 'BIGINT' }, { name: 'Unit', type: 'VARCHAR' }] }
    const a = removeStep(SPEC, 'ada', cols)
    expect(a.dropped).toEqual([])
    expect(a.spec.steps![0].inputs).toEqual(['jual'])
    expect([a.spec.outputs!.hasil.input, a.spec.checks!.isi.table]).toEqual(['jual', 'jual'])
    const b = removeStep(SPEC, 'rekap', { ada: cols.jual })
    expect(b.dropped).toEqual(['total'])
    expect(Object.keys(b.spec.checks!)).toEqual(['isi'])
  })
  it('renames a step everywhere and finds free names without looking at letter case', () => {
    const r = renameStep(SPEC, 'ada', 'terjual')
    expect([r.steps![1].inputs[0], r.outputs!.hasil.input, r.checks!.isi.table]).toEqual(['terjual', 'terjual', 'terjual'])
    expect(freeName(SPEC, 'ADA')).toBe('ADA_2')
    expect(freeName(SPEC, '2026 total!')).toBe('t_2026_total')
    expect(duplicateStep(SPEC, 'ada').id).toBe('ada_2')
  })
  it('knows what a change reaches', () => {
    expect([...downstreamOf(SPEC, 'ada')]).toEqual(['ada', 'rekap'])
    const now = applyPatch(SPEC, { steps: [{ ...SPEC.steps![0], config: { where: '"Qty" > 1' } }] })
    const m = compareDraft(SPEC, now)
    expect(Object.fromEntries(m.changed)).toEqual({ 'step:ada': 'own', 'step:rekap': 'below', 'out:hasil': 'below', 'check:isi': 'below', 'check:total': 'below' })
    expect([...m.tables]).toEqual(['ada', 'rekap'])
    expect(draftReport(null, m, [])).toBeNull()
  })
  it('draws the graph the server would', () => {
    const g = specGraph(SPEC)
    expect(g.nodes.map((n) => n.id)).toEqual(['src:jual', 'step:ada', 'step:rekap', 'check:isi', 'check:total', 'out:hasil'])
    expect(g.edges.map((e) => `${e.source}>${e.target}`)).toEqual(['src:jual>step:ada', 'step:ada>step:rekap', 'step:ada>check:isi', 'step:rekap>check:total', 'step:ada>out:hasil'])
  })
})
