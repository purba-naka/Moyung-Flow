import { describe, expect, it } from 'vitest'
import type { NodeStat, Notice, RunReport, RunSummary } from './api'
import { compareRuns, issueNodeId,
  buildSuggestionPatch, describeNotice, executionRows, lostByNode, noticeNodeId, normalizeNotices, readCoverage, reportLevel, rowChange,
  runLevel, suggestionLabel, summaryLevel, waterfall,
} from './runModel'

const UNREAD = "sources.rkap: 243 more filled row(s) lie below the table after 2 empty row(s), such as a grand total; they are not read. A larger end (until_blank_rows(N)) reads them."
const TOTAL = "outputs.rkap_long: 70 row(s) with a total label in 'Keterangan'; add a drop_rows step with drop_regex to remove them"

const stat = (id: string, kind: NodeStat['kind'], node: string, rows_in: number, rows_out: number, seconds: number, facts?: Record<string, number>): NodeStat =>
  ({ id, kind, node, rows_in, rows_out, columns: 3, seconds, note: '', schema_out: [], facts })

const v1 = (over: Partial<RunReport> = {}): RunReport => ({
  status: 'ok', issues: [], warnings: [UNREAD, TOTAL], seconds: 0.19, ref: 'v1', spec_sha256: 'abc', engine_version: '0.1.0', blocked: {},
  nodes: [stat('rkap', 'source', 'excel', 0, 163, 0.01), stat('detail', 'step', 'filter', 163, 158, 0.06), stat('long', 'step', 'unpivot', 158, 1747, 0.01)],
  outputs: [{ name: 'rkap_long', path: 'rkap_long.parquet', format: 'parquet', rows: 1747, columns: 3 }],
  checks: [{ name: 'ada_baris', kind: 'row_count', severity: 'error', passed: true, bad_rows: 0, message: '' }],
  verify: { status: 'unexplained', checked: 19, lost: ['rkap.Desain Harian (81 non-zero)', 'rkap.Desain Tahunan (86 non-zero)'], excluded: [], skipped: [] },
  ...over,
})

describe('run status has three levels', () => {
  it.each([
    [{ status: 'ok', warnings: 0, lost: 0, blocked: 0 }, 'ok', 'Berhasil'],
    [{ status: 'ok', warnings: 2, lost: 0, blocked: 0 }, 'warn', 'Berhasil · 2 peringatan'],
    [{ status: 'ok', warnings: 2, lost: 5, blocked: 0 }, 'warn', 'Berhasil · 2 peringatan'],
    [{ status: 'ok', warnings: 0, lost: 5, blocked: 0 }, 'warn', 'Berhasil · 5 kolom hilang'],
    [{ status: 'partial', warnings: 0, lost: 0, blocked: 1 }, 'warn', '1 output dilewati'],
    [{ status: 'partial', warnings: 1, lost: 0, blocked: 1 }, 'warn', '1 output dilewati · 1 peringatan'],
    [{ status: 'failed', warnings: 3, lost: 0, blocked: 0 }, 'failed', 'Gagal'],
  ] as const)('%j -> %s "%s"', (input, level, label) => {
    expect(runLevel({ ...input })).toEqual({ level, label })
  })

  it('the balansitas v1 report is yellow "Berhasil · 2 peringatan", never green', () => {
    expect(reportLevel(v1())).toEqual({ level: 'warn', label: 'Berhasil · 2 peringatan' })
    expect(reportLevel(v1({ warnings: [], verify: null }))).toEqual({ level: 'ok', label: 'Berhasil' })
  })

  it('history lines without counts (older runs) read as their status; with counts they are yellow too', () => {
    const base: RunSummary = { at: 'x', ref: 'v1', status: 'ok', seconds: 1, rows: {}, checks_failed: [], blocked: [], drift: '' }
    expect(summaryLevel(base)).toEqual({ level: 'ok', label: 'Berhasil' })
    expect(summaryLevel({ ...base, warnings: 2 })).toEqual({ level: 'warn', label: 'Berhasil · 2 peringatan' })
    expect(summaryLevel({ ...base, status: 'failed' }).level).toBe('failed')
  })
})

describe('warnings as structured notices', () => {
  it('runs without notices get the two known messages derived, with the same shape the engine gives', () => {
    const [a, b] = normalizeNotices(v1())
    expect(a).toMatchObject({ code: 'source_rows_unread', where: 'sources.rkap', node: 'rkap', params: { unread_rows: 243, blank_gap: 2 }, suggestion: { action: 'set_region_end', params: { end: 'until_blank_rows(3)' } } })
    expect(b).toMatchObject({ code: 'output_total_label', node: 'rkap_long', params: { rows: 70, column: 'Keterangan' }, suggestion: { action: 'add_drop_rows' } })
  })

  it('an unknown warning stays as plain text with whatever location it names', () => {
    const [n] = normalizeNotices(v1({ warnings: ['steps.x: skipped because y did not come out', 'no files given'] }))
    expect(n).toMatchObject({ code: 'other', where: 'steps.x', node: 'x', params: {} })
    expect(normalizeNotices(v1({ warnings: ['no files given'] }))[0]).toMatchObject({ code: 'other', where: '', node: '' })
  })

  it('engine notices are used as given and their text is not listed twice', () => {
    const given: Notice = { code: 'source_rows_unread', where: 'sources.rkap', node: 'rkap', text: UNREAD, params: { unread_rows: 243, blank_gap: 2 }, suggestion: null }
    const all = normalizeNotices(v1({ notices: [given], warnings: [UNREAD, 'extra'] }))
    expect(all.map((n) => n.code)).toEqual(['source_rows_unread', 'other'])
    expect(all[0]).toBe(given)
  })

  it('describes each case in Indonesian with numbers in id-ID format, and names the fix', () => {
    const [a, b] = normalizeNotices(v1())
    expect(describeNotice(a).title).toBe('243 baris di bawah tabel tidak terbaca')
    expect(describeNotice(a).impact).toContain('setelah 2 baris kosong')
    expect(describeNotice(b).title).toBe('70 baris total ikut masuk output')
    expect(suggestionLabel(a)).toBe('Tambah until_blank_rows(3)')
    expect(suggestionLabel(b)).toBe('Tambah langkah drop_rows (drop_regex)')
    expect(describeNotice({ code: 'other', where: '', node: '', text: 'raw words', params: {} })).toEqual({ title: 'raw words' })
    expect(describeNotice({ code: 'nan_values', where: 'outputs.o', node: 'o', text: '', params: { column: 'x', values: 1234 } }).title).toBe('1.234 nilai NaN di kolom "x"')
  })

  it('points at the canvas node: the source for the read warning, the output for the total warning', () => {
    const [a, b] = normalizeNotices(v1())
    expect(noticeNodeId(a)).toBe('src:rkap')
    expect(noticeNodeId(b)).toBe('out:rkap_long')
    expect(noticeNodeId({ code: 'other', where: '', node: '', text: 'x', params: {} })).toBeNull()
  })
})

describe('turning a suggestion into a spec patch', () => {
  const spec = {
    sources: { rkap: { file_role: 'b', region: { header_rows: 2, end: 'until_blank_rows(2)' } } },
    outputs: { rkap_long: { input: 'long', format: 'parquet' } },
    steps: [{ id: 'long' }],
  }
  const [read, total] = normalizeNotices(v1())

  it('set_region_end changes only region.end of that source and keeps the rest', () => {
    const r = buildSuggestionPatch(spec, read)
    expect(r).toMatchObject({ patch: { sources: { rkap: { file_role: 'b', region: { header_rows: 2, end: 'until_blank_rows(3)' } } } } })
    expect('preview' in r && JSON.parse(r.preview)).toEqual({ sources: { rkap: { region: { end: 'until_blank_rows(3)' } } } })
  })

  it('add_drop_rows adds a step in front of the output and rewires only that output', () => {
    const r = buildSuggestionPatch(spec, total)
    expect(r).toMatchObject({
      patch: {
        steps: [{ id: 'tanpa_total', node: 'drop_rows', inputs: ['long'], config: { column: 'Keterangan' } }],
        outputs: { rkap_long: { input: 'tanpa_total', format: 'parquet' } },
      },
    })
  })

  it('the new step id never collides with an existing one', () => {
    const r = buildSuggestionPatch({ ...spec, steps: [{ id: 'long' }, { id: 'tanpa_total' }] }, total)
    expect('patch' in r && (r.patch.steps as { id: string }[])[0].id).toBe('tanpa_total_2')
  })

  it('says so when the spec no longer has the node, or the notice has no fix', () => {
    expect(buildSuggestionPatch({}, read)).toEqual({ error: 'Sumber "rkap" tidak ada di spec sekarang.' })
    expect(buildSuggestionPatch({}, total)).toEqual({ error: 'Output "rkap_long" tidak ada di spec sekarang.' })
    expect(buildSuggestionPatch(spec, { code: 'other', where: '', node: '', text: 'x', params: {} })).toEqual({ error: 'Peringatan ini tidak punya saran perbaikan.' })
  })
})

describe('KPI numbers', () => {
  it('rows read: 163 of 406 when 243 filled rows were left unread', () => {
    expect(readCoverage(v1(), normalizeNotices(v1()))).toEqual({ read: 163, detected: 406, partial: true })
    expect(readCoverage(v1({ warnings: [] }), [])).toEqual({ read: 163, detected: 163, partial: false })
  })
  it('lost columns are grouped by the source they were lost from, with their non-zero counts', () => {
    expect(lostByNode(['rkap.Desain Harian (81 non-zero)', 'rkap.A.B (3 non-zero)', 'kurs.Rate (1 non-zero)', 'plain'])).toEqual([
      { node: 'rkap', columns: [{ column: 'Desain Harian', nonZero: 81 }, { column: 'A.B', nonZero: 3 }] },
      { node: 'kurs', columns: [{ column: 'Rate', nonZero: 1 }] },
      { node: '—', columns: [{ column: 'plain', nonZero: undefined }] },
    ])
  })
})

describe('row change wording', () => {
  it('a filter says how many rows went, not a percentage', () => {
    expect(rowChange(stat('detail', 'step', 'filter', 163, 158, 0))).toBe('−5 baris')
  })
  it('unpivot shows the multiplication and the empty cells dropped, when the engine says so', () => {
    expect(rowChange(stat('long', 'step', 'unpivot', 158, 1747, 0, { nulls_dropped: 465 }))).toBe('158 → 1.747 · 465 sel kosong dibuang')
    expect(rowChange(stat('long', 'step', 'unpivot', 158, 1747, 0))).toBe('158 → 1.747')
    expect(rowChange(stat('long', 'step', 'unpivot', 158, 2212, 0, { nulls_dropped: 0 }))).toBe('158 → 2.212')
  })
  it('a source has no rows in; unchanged counts and growth read plainly', () => {
    expect(rowChange(stat('rkap', 'source', 'excel', 0, 163, 0))).toBe('—')
    expect(rowChange(stat('x', 'step', 'sort', 5, 5, 0))).toBe('—')
    expect(rowChange(stat('x', 'step', 'union', 5, 12, 0))).toBe('+7 baris')
  })
})

describe('execution table and waterfall', () => {
  it('lists every node that ran in engine order: sources and steps, checks, outputs', () => {
    const rows = executionRows(v1())
    expect(rows.map((r) => [r.type, r.name])).toEqual([['source', 'rkap'], ['step', 'detail'], ['step', 'long'], ['check', 'ada_baris'], ['output', 'rkap_long']])
    expect(rows[0].rowsIn).toBeNull()
    expect(rows[2].change).toBe('158 → 1.747')
    expect(rows[4]).toMatchObject({ rowsIn: null, rowsOut: 1747, seconds: null })
  })
  it('an output held back by a failed check is listed as skipped, without a duration', () => {
    const r = v1({ status: 'partial', outputs: [], blocked: { rkap_long: ['ada_baris'] } })
    expect(executionRows(r).at(-1)).toMatchObject({ name: 'rkap_long', state: 'blocked', seconds: null })
  })
  it('durations of checks and outputs come from the engine when it reports them', () => {
    const r = v1()
    r.checks[0] = { ...r.checks[0], seconds: 0.0004 }
    r.outputs[0] = { ...r.outputs[0], seconds: 0.02 }
    const rows = executionRows(r)
    expect(rows.slice(3).map((x) => x.seconds)).toEqual([0.0004, 0.02])
  })
  it('the waterfall covers the whole run: nodes plus overhead add up to the total, 0,19 s', () => {
    const r = v1()
    r.checks[0] = { ...r.checks[0], seconds: 0.0004 }
    r.outputs[0] = { ...r.outputs[0], seconds: 0.02 }
    const w = waterfall(executionRows(r), r.seconds)
    expect(w.sum + w.overhead).toBeCloseTo(0.19, 6)
    expect(w.span).toBe(0.19)
    expect(w.unmeasured).toBe(false)
    expect(w.starts[1]).toBeCloseTo(0.01, 6)
  })
  it('flags unmeasured time for runs whose checks and outputs have no duration', () => {
    const w = waterfall(executionRows(v1()), 0.19)
    expect(w.unmeasured).toBe(true)
    expect(w.overhead).toBeCloseTo(0.19 - 0.08, 6)
  })
  it('never lets the axis end before the work does', () => {
    expect(waterfall(executionRows(v1()), 0.01).span).toBeCloseTo(0.08, 6)
  })
})

describe('issueNodeId and compareRuns', () => {
  it.each([
    ['steps.clean', 'step:clean'], ['step clean', 'step:clean'], ['checks.ada_baris', 'check:ada_baris'],
    ['sources.sales', 'src:sales'], ['outputs.hasil', 'out:hasil'], ['spec', null], ['', null],
  ])('%s -> %s', (where, id) => { expect(issueNodeId(where)).toBe(id) })

  it('keeps missing values null and lists new and resolved check failures', () => {
    const base = { at: 'x', ref: 'v1', status: 'ok' as const, seconds: 1, rows: {}, checks_failed: [], blocked: [], drift: '' }
    const d = compareRuns({ ...base, rows: { a: 5 }, checks_failed: ['x'] }, { ...base, ref: 'v2', seconds: 2, rows: { a: 7, b: 1 }, checks_failed: ['y'] })
    expect(d.outputs).toEqual([{ name: 'a', a: 5, b: 7 }, { name: 'b', a: null, b: 1 }])
    expect(d.newlyFailed).toEqual(['y'])
    expect(d.resolved).toEqual(['x'])
    expect(d.sameSpec).toBeNull()
  })
})
