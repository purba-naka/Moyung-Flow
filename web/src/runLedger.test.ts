import { describe, expect, it } from 'vitest'
import type { NodeStat, RunReport } from './api'
import { buildLedger, reportOfSummary, type LedgerSpec } from './runLedger'

const stat = (id: string, kind: string, node: string, rows_in: number, rows_out: number, over: Partial<NodeStat> = {}): NodeStat => ({ id, kind, node, rows_in, rows_out, columns: 2, seconds: 0.1, note: '', schema_out: [], ...over })
const report = (over: Partial<RunReport> = {}): RunReport => ({
  status: 'partial', issues: [], warnings: [], seconds: 1, ref: 'v1', spec_sha256: 'a', engine_version: '1', verify: null, blocked: { besar_out: ['cukup'] },
  nodes: [stat('jual', 'source', 'read_csv', 0, 100), stat('stok', 'source', 'read_region', 0, 30), stat('besar', 'step', 'filter', 100, 40), stat('gabung', 'step', 'join', 70, 40), stat('panjang', 'step', 'unpivot', 40, 200, { facts: { nulls_dropped: 7 } })],
  outputs: [{ name: 'semua', path: 'semua.parquet', format: 'parquet', rows: 200, columns: 2, seconds: 0.05 }],
  checks: [
    { name: 'cukup', kind: 'row_count', severity: 'error', passed: false, bad_rows: 60, message: 'kurang' },
    { name: 'lain', kind: 'unique', severity: 'warn', passed: true, bad_rows: 0, message: '' },
  ],
  ...over,
})
const SPEC: LedgerSpec = {
  steps: [
    { id: 'besar', node: 'filter', inputs: ['jual'], config: { where: '"Qty" > 1' } },
    { id: 'gabung', node: 'join', inputs: ['besar', 'stok'], config: { on: ['Item'] } },
    { id: 'panjang', node: 'unpivot', inputs: ['gabung'] },
  ],
  checks: { cukup: { kind: 'row_count', table: 'besar', min: 100 } },
  outputs: { semua: { input: 'panjang' }, besar_out: { input: 'besar' } },
}

describe('buildLedger', () => {
  it('splits a run into read, processed and written', () => {
    const l = buildLedger(report(), SPEC)
    expect(l.read.map((r) => [r.node, r.operation, r.out])).toEqual([['src:jual', 'Dibaca dari CSV', 100], ['src:stok', 'Dibaca dari Excel', 30]])
    expect(l.made.map((r) => r.name)).toEqual(['besar', 'gabung', 'panjang'])
    expect(l.written.map((r) => [r.name, r.operation, r.out, r.state])).toEqual([['semua', 'Ditulis dari panjang', 200, 'ok'], ['besar_out', 'dari besar', null, 'blocked']])
    expect(l.written[1].why).toBe('dilewati: cukup gagal')
    expect(l.scale).toBe(200)
  })

  it('a step carries its rule and what it did to the row count', () => {
    const [besar, , panjang] = buildLedger(report(), SPEC).made
    expect(besar).toMatchObject({ operation: 'Saring', rule: 'Qty > 1', ins: [100], out: 40, change: -60 })
    expect(panjang).toMatchObject({ change: 160, note: '7 sel kosong dibuang' })
  })

  it('a join lists each input and claims no change: the sum of its inputs is not a row count', () => {
    expect(buildLedger(report(), SPEC).made[1]).toMatchObject({ ins: [40, 30], out: 40, change: null })
  })

  it('checks sit on their table with rule and value; without the spec they are listed apart', () => {
    const l = buildLedger(report(), SPEC)
    expect(l.made[0].checks).toMatchObject([{ name: 'cukup', rule: 'Memastikan tabel punya minimal 100 baris', actual: 40 }])
    expect(l.loose.map((c) => c.name)).toEqual(['lain'])
    const bare = buildLedger(report())
    expect(bare.made.every((r) => !r.checks.length)).toBe(true)
    expect(bare.loose.map((c) => c.name)).toEqual(['cukup', 'lain'])
    expect(bare.loose[0].rule).toBeUndefined()
  })

  it('a failed run shows where it stopped and what never ran', () => {
    const l = buildLedger(report({ status: 'failed', outputs: [], blocked: {}, checks: [], nodes: [stat('jual', 'source', 'read_csv', 0, 100), stat('besar', 'step', 'filter', 100, 40)], issues: [{ where: 'steps.gabung', message: 'kolom Item tidak ada' }] }), SPEC)
    expect(l.made.map((r) => [r.name, r.state, r.why])).toEqual([['besar', 'ok', undefined], ['gabung', 'failed', 'kolom Item tidak ada'], ['panjang', 'idle', 'tidak dijalankan']])
  })

  it('stopped steps keep their place in the pipeline and unwritten outputs are listed', () => {
    const l = buildLedger(report({ status: 'failed', outputs: [], blocked: {}, checks: [], nodes: [stat('jual', 'source', 'read_csv', 0, 100), stat('panjang', 'step', 'unpivot', 40, 200)], issues: [{ where: 'steps.besar', message: 'x' }] }), SPEC)
    expect(l.made.map((r) => r.name)).toEqual(['besar', 'gabung', 'panjang'])
    expect(l.written.map((r) => [r.name, r.why])).toEqual([['semua', 'tidak ditulis'], ['besar_out', 'tidak ditulis']])
  })

  it('without the spec a join still claims nothing about its inputs', () => {
    expect(buildLedger(report()).made[1]).toMatchObject({ kind: 'join', ins: [], change: null })
  })

  it('an older run becomes the same ledger from what history kept', () => {
    const s = { at: 'x', ref: 'v1', status: 'partial' as const, seconds: 1, rows: { semua: 200 }, checks_failed: ['cukup'], blocked: ['besar_out'], drift: '', nodes: [{ id: 'jual', rows_in: 0, rows_out: 100 }, { id: 'stok', rows_in: 0, rows_out: 30 }, { id: 'besar', rows_in: 100, rows_out: 40 }, { id: 'gabung', rows_in: 70, rows_out: 40 }] }
    const l = buildLedger(reportOfSummary(s, SPEC), SPEC)
    expect(l.read.map((r) => [r.name, r.change])).toEqual([['jual', null], ['stok', null]])
    expect(l.made.map((r) => [r.name, r.ins, r.change])).toEqual([['besar', [100], -60], ['gabung', [40, 30], null]])
    expect(l.made[0].checks.map((c) => c.name)).toEqual(['cukup'])
    expect(l.written.map((r) => [r.name, r.out, r.why])).toEqual([['semua', 200, undefined], ['besar_out', null, 'dilewati']])
  })

  it('time adds up: rows, checks and the rest', () => {
    const r = report({ seconds: 1, checks: report().checks.map((c) => ({ ...c, seconds: 0.1 })) })
    const l = buildLedger(r, SPEC)
    expect(l.outside).toBeCloseTo(1 - 5 * 0.1 - 0.05 - 0.2, 6)
    expect(l.unmeasured).toBe(false)
    expect(buildLedger(report(), SPEC).unmeasured).toBe(true)
    expect(buildLedger(report({ seconds: 0.01 }), SPEC).outside).toBe(0)
  })
})
