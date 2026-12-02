import { describe, expect, it } from 'vitest'
import type { CheckResult, FlowGraph, FlowNode, NodeStat, RunReport } from './api'
import { layout } from './flowLayout'
import { fmtNum, fmtPct } from './lib'
import { splitColumn, summarize } from './nodeSummary'

const n = (id: string, zone: FlowNode['zone'], kind: string, label: string, data: Record<string, unknown> = {}): FlowNode => ({ id, zone, kind, label, data })

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember', 'Total 2026', 'MTM Opsi A']
const SCHEMA = [
  'Keterangan VARCHAR', 'Desain Harian BIGINT', 'Desain Tahunan DOUBLE',
  ...MONTHS.map((m) => `Rincian Bulanan RKAP 2026|${m} DOUBLE`),
  'Asumsi (2) VARCHAR', 'Asumsi|MTM DOUBLE', 'Asumsi|MTM (2) DOUBLE', 'Lain DOUBLE',
]

const graph = (unpivotData: Record<string, unknown> = {}, checkData: Record<string, unknown> = {}): FlowGraph => ({
  nodes: [
    n('src:rkap', 'ingest', 'source', 'rkap', { file_role: 'balansitas', sheet: { name: 'RKAP 2026' } }),
    n('step:detail', 'transform', 'filter', 'detail', { where: '"Keterangan" IS NOT NULL' }),
    n('step:long', 'transform', 'unpivot', 'long', { keep: ['Keterangan'], pattern: String.raw`Rincian Bulanan RKAP 2026\|.*`, name_column: 'bulan', value_column: 'nilai', ...unpivotData }),
    n('out:rkap_long', 'output', 'output', 'rkap_long', { format: 'parquet', input: 'long' }),
    n('check:ada_baris', 'quality', 'check', 'ada_baris', { kind: 'row_count', table: 'long', min: 100, ...checkData }),
  ],
  edges: [
    { id: 'e0', source: 'src:rkap', target: 'step:detail', table: 'rkap' },
    { id: 'e1', source: 'step:detail', target: 'step:long', table: 'detail' },
    { id: 'e2', source: 'step:long', target: 'out:rkap_long', table: 'long' },
    { id: 'e3', source: 'step:long', target: 'check:ada_baris', table: 'long' },
  ],
})

const stat = (id: string, kind: NodeStat['kind'], rows_in: number, rows_out: number, schema: string[] = []): NodeStat =>
  ({ id, kind, node: id, rows_in, rows_out, columns: schema.length, seconds: 0.01, note: '', schema_out: schema })

const report = (over: Partial<RunReport> = {}, passed = true): RunReport => ({
  status: 'ok', issues: [], warnings: [], seconds: 0.2, ref: 'v1', spec_sha256: 'a', engine_version: '0.1.0', blocked: {}, verify: null,
  nodes: [stat('rkap', 'source', 0, 163, SCHEMA), stat('detail', 'step', 163, 158, SCHEMA), stat('long', 'step', 158, 1747, ['Keterangan VARCHAR', 'bulan VARCHAR', 'nilai DOUBLE'])],
  outputs: passed ? [{ name: 'rkap_long', path: 'rkap_long.parquet', format: 'parquet', rows: 1747, columns: 3 }] : [],
  checks: [{ name: 'ada_baris', kind: 'row_count', severity: 'error', passed, bad_rows: 0, message: '' } as CheckResult],
  ...over,
})

const sum = (g: FlowGraph, id: string, r: RunReport | null) => summarize(g.nodes.find((x) => x.id === id)!, { graph: g, report: r })
const texts = (s: ReturnType<typeof summarize>) => s.lines.map((l) => l.text)

describe('number formatting (id-ID)', () => {
  it.each([[1747, '1.747'], [3160, '3.160'], [1234567, '1.234.567'], [12, '12'], [0, '0'], [1234.5, '1.234,5']])('fmtNum(%d) = %s', (v, out) => {
    expect(fmtNum(v)).toBe(out)
  })
  it('percentages use a decimal comma and one digit', () => {
    expect(fmtPct(5, 163)).toBe('3,1%')
    expect(fmtPct(1, 3)).toBe('33,3%')
    expect(fmtPct(0, 10)).toBe('0%')
    expect(fmtPct(1, 0)).toBe('')
  })
})

describe('splitColumn', () => {
  it('splits on the last space so names with spaces survive', () => {
    expect(splitColumn('Rincian Bulanan RKAP 2026|Total 2026 DOUBLE')).toEqual(['Rincian Bulanan RKAP 2026|Total 2026', 'DOUBLE'])
    expect(splitColumn('x')).toEqual(['x', ''])
  })
})

describe('filter summary', () => {
  it('shows the expression as written: no backslash-escaped quotes', () => {
    const s = sum(graph(), 'step:detail', report())
    expect(s.lines[0].text).toBe('kondisi: "Keterangan" IS NOT NULL')
    expect(s.lines.some((l) => l.text.includes('\\"'))).toBe(false)
  })
  it('reports the dropped rows with a decimal-comma percentage', () => {
    const s = sum(graph(), 'step:detail', report())
    expect(s.delta).toEqual({ from: 163, to: 158, dropped: '−5 baris (3,1%)' })
  })
  it('has no delta when nothing was dropped, and none before a run', () => {
    expect(sum(graph(), 'step:detail', report({ nodes: [stat('detail', 'step', 10, 10)] })).delta).toBeUndefined()
    expect(sum(graph(), 'step:detail', null).delta).toBeUndefined()
  })
})

describe('unpivot summary: the rows it drops are visible', () => {
  it('explains 158 rows x 14 value columns -> 1.747 as 465 nulls dropped, and counts unused columns', () => {
    const s = sum(graph(), 'step:long', report())
    expect(texts(s)).toEqual([
      'id: Keterangan · 14 kolom nilai',
      'hasil: Keterangan, bulan, nilai',
      '465 null dibuang (dari 2.212)',
      '6 kolom tidak dipakai',
    ])
    expect(s.lines[2].tone).toBe('warn')
    expect(s.delta).toEqual({ from: 158, to: 1747 })
  })
  it('drop_nulls false keeps the nulls: the node says so and does not claim a drop', () => {
    const rep = report({ nodes: [stat('rkap', 'source', 0, 163, SCHEMA), stat('long', 'step', 158, 2212)] })
    const t = texts(sum(graph({ drop_nulls: false }), 'step:long', rep))
    expect(t).toContain('null dipertahankan')
    expect(t.some((x) => x.includes('dibuang'))).toBe(false)
  })
  it('an explicit column list is counted as is; default result column names are shown', () => {
    const t = texts(sum(graph({ pattern: undefined, columns: ['a', 'b', 'c'], name_column: undefined, value_column: undefined }), 'step:long', null))
    expect(t).toEqual(['id: Keterangan · 3 kolom nilai', 'hasil: Keterangan, variable, value'])
  })
  it('an invalid or Python-only pattern shows no count instead of a wrong one', () => {
    const t = texts(sum(graph({ pattern: '(?P<x>a)' }), 'step:long', report()))
    expect(t[0]).toBe('id: Keterangan')
  })
})

describe('validation is a gate before output', () => {
  it('a passing check lets the output be written; it shows the destination and the actual value', () => {
    const g = graph()
    expect(texts(sum(g, 'out:rkap_long', report()))).toEqual(['ditulis → rkap_long.parquet'])
    const c = sum(g, 'check:ada_baris', report())
    expect(texts(c)).toEqual(['row_count ≥ 100', '→ 1.747 ✓'])
    expect(c.lines[1].tone).toBe('ok')
  })
  it('a failing check skips the output (nothing written) and says which check; the check shows expected vs actual', () => {
    const g = graph({}, { min: 100000 })
    const rep = report({ status: 'failed', issues: [{ where: 'checks.ada_baris', message: 'short' }] }, false)
    const o = sum(g, 'out:rkap_long', rep)
    expect(o.gatedBy).toEqual(['ada_baris'])
    expect(texts(o)).toEqual(['dilewati: validasi ada_baris gagal'])
    expect(o.lines[0].tone).toBe('error')
    const c = sum(g, 'check:ada_baris', rep)
    expect(texts(c)).toEqual(['row_count ≥ 100.000', 'diharapkan ≥ 100.000 · aktual 1.747'])
    expect(c.lines[1].tone).toBe('error')
    const laid = layout(g, rep, false)
    expect(laid.nodes.find((x) => x.id === 'out:rkap_long')!.data.status).toBe('blocked')
    expect(laid.nodes.find((x) => x.id === 'check:ada_baris')!.data.status).toBe('failed')
  })
  it('only the outputs built from the checked table are skipped; a check on a dead branch skips all (same rule as the engine)', () => {
    const g = graph()
    g.nodes.push(n('step:side', 'transform', 'filter', 'side', { where: 'x' }), n('out:side_out', 'output', 'output', 'side_out', { format: 'parquet', input: 'side' }))
    g.edges.push({ id: 'e9', source: 'step:detail', target: 'step:side', table: 'detail' }, { id: 'e10', source: 'step:side', target: 'out:side_out', table: 'side' })
    const rep = report({}, false)
    rep.checks[0].passed = false
    expect(sum(g, 'out:rkap_long', rep).gatedBy).toEqual(['ada_baris'])
    expect(sum(g, 'out:side_out', rep).gatedBy).toEqual([])
    g.nodes.find((x) => x.id === 'check:ada_baris')!.data.table = 'nowhere'
    expect(sum(g, 'out:side_out', rep).gatedBy).toEqual(['ada_baris'])
  })
  it('a warn-severity failure does not gate', () => {
    const rep = report({}, true)
    rep.checks[0] = { ...rep.checks[0], passed: false, severity: 'warn' }
    expect(sum(graph(), 'out:rkap_long', rep).gatedBy).toEqual([])
  })
  it('before any run the output only names its destination', () => {
    expect(texts(sum(graph(), 'out:rkap_long', null))).toEqual(['→ rkap_long.parquet'])
  })
})

describe('source summary', () => {
  it('excel is the default kind; the sheet is shown', () => {
    expect(texts(sum(graph(), 'src:rkap', null))).toEqual(['excel · balansitas', 'lembar: RKAP 2026'])
  })
})

describe('unpivot summary prefers the numbers the engine reports', () => {
  it('uses facts from the run: no need to guess the column count from the pattern', () => {
    const rep = report({
      nodes: [stat('long', 'step', 158, 1747, ['Keterangan VARCHAR', 'bulan VARCHAR', 'nilai DOUBLE'])],
    })
    rep.nodes[0] = { ...rep.nodes[0], facts: { value_columns: 12, potential_rows: 1896, nulls_dropped: 149 } }
    const t = texts(sum(graph(), 'step:long', rep))
    expect(t).toEqual(['id: Keterangan · 12 kolom nilai', 'hasil: Keterangan, bulan, nilai', '149 null dibuang (dari 1.896)'])
  })
})
