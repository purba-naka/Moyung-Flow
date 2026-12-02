import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Gate, Job } from '../api'
import { confirm, setConfirmSink, type PendingConfirm } from '../confirm'
import {
  fileStats, isLikelyTotal, isNumeric, parseMapHeader, parseTableMap, prettyJson, TABULAR_KINDS, tokenizeJson, typeTone,
} from '../discovery'
import { gateReason } from '../gates'
import { fmtNum, fmtRel, fmtTime, riskOf } from '../lib'
import { countDecisions, go, parseHash, runBlockers, TABS } from '../route'
import { cn } from '../utils'

const gate = (over: Partial<Gate> = {}): Gate => ({
  checkpoint: 'after_spec', mode: 'required', blocking: true, reason: '', ref: 'v1', blocks: 'run', approval: null, ...over,
})

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 1, pending: [], approvals: {}, policy: { checkpoints: {} },
  runs: [], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {},
  last_run_error: null, ...over,
})

describe('parseHash', () => {
  it.each([
    ['', { page: 'projects' }],
    ['#', { page: 'projects' }],
    ['#/', { page: 'projects' }],
    ['#/settings', { page: 'settings' }],
    ['#/settings/flow', { page: 'settings' }],
    ['#/rkap', { page: 'job', job: 'rkap', tab: 'flow' }],
    ['#/rkap/', { page: 'job', job: 'rkap', tab: 'flow' }],
    ['#/rkap/runs', { page: 'job', job: 'rkap', tab: 'runs' }],
    ['#/rkap/nope', { page: 'job', job: 'rkap', tab: 'flow' }],
    ['#/rkap/approvals', { page: 'job', job: 'rkap', tab: 'approvals' }],
    ['#/rkap%202026/load', { page: 'job', job: 'rkap 2026', tab: 'load' }],
    ['#/a%2Fb/knowledge', { page: 'job', job: 'a/b', tab: 'knowledge' }],
    ['#/settings%20x/automation', { page: 'job', job: 'settings x', tab: 'automation' }],
  ])('hash %j parses to %j', (hash, want) => {
    location.hash = hash
    expect(parseHash()).toEqual(want)
  })

  it.each(TABS.map(([t]) => t))('every known tab %s is accepted', (t) => {
    location.hash = `#/j/${t}`
    expect(parseHash()).toEqual({ page: 'job', job: 'j', tab: t })
  })

  it('BUG-F001: a malformed percent-encoded job id does not throw', () => {
    location.hash = '#/%E0%A4%A/flow'
    expect(() => parseHash()).not.toThrow()
  })
})

describe('go', () => {
  it.each([
    [undefined, undefined, ''],
    ['rkap', undefined, '#/rkap/flow'],
    ['rkap', 'runs', '#/rkap/runs'],
    ['a/b c', 'load', '#/a%2Fb%20c/load'],
  ] as const)('go(%s, %s) sets hash %s', (id, tab, want) => {
    location.hash = '#/x/flow'
    go(id, tab)
    expect(location.hash).toBe(want)
  })

  it('go then parseHash round-trips an id with special characters', () => {
    go('rkap/2026 #1', 'approvals')
    expect(parseHash()).toEqual({ page: 'job', job: 'rkap/2026 #1', tab: 'approvals' })
  })
})

describe('runBlockers and countDecisions', () => {
  it.each([
    [[], []],
    [[gate()], ['after_spec']],
    [[gate({ blocking: false })], []],
    [[gate({ checkpoint: 'before_load', blocks: 'load' })], []],
    [[gate(), gate({ checkpoint: 'on_rebind_drift' }), gate({ checkpoint: 'before_load', blocks: 'load' })], ['after_spec', 'on_rebind_drift']],
  ])('runBlockers(%j) -> %j', (gates, want) => {
    expect(runBlockers(gates as Gate[]).map((g) => g.checkpoint)).toEqual(want)
  })

  it.each([
    [0, 0, [], 0],
    [2, 0, [], 2],
    [0, 3, [], 3],
    [0, 0, [gate(), gate({ blocking: false })], 1],
    [1, 1, [gate(), gate({ checkpoint: 'before_load', blocks: 'load' })], 4],
  ])('pending=%i run_requests=%i gates=%j counts %i', (p, r, gates, want) => {
    const j = job({
      pending: Array.from({ length: p }, (_, i) => ({ id: `q${i}`, kind: 'clarify' as const, question: '?', options: [], ref: null })),
      run_requests: Array.from({ length: r }, () => ({ reason: 'x' })),
    })
    expect(countDecisions(j, gates as Gate[])).toBe(want)
  })
})

describe('riskOf', () => {
  it.each([
    ['on_rebind_drift', 'tinggi'],
    ['before_load', 'tinggi'],
    ['after_spec', 'sedang'],
    ['after_run', 'sedang'],
    ['after_propose_datasets', 'info'],
    ['accept_exclusions', 'info'],
    ['unknown_checkpoint', 'info'],
  ])('%s is %s', (cp, want) => {
    expect(riskOf(cp)).toBe(want)
  })
})

describe('fmtNum', () => {
  it.each([
    [undefined, ''],
    [null, ''],
    [0, '0'],
    [7, '7'],
    [999, '999'],
    [1000, '1.000'],
    [1234567, '1.234.567'],
    [-1000, '-1.000'],
    [1234.5, '1.234,5'],
    [1e12, '1.000.000.000.000'],
  ])('fmtNum(%s) = %j', (n, want) => {
    expect(fmtNum(n)).toBe(want)
  })
})

describe('fmtTime and fmtRel', () => {
  it.each([[undefined], ['']])('fmtTime(%j) is empty', (v) => {
    expect(fmtTime(v)).toBe('')
  })

  it('fmtTime formats day, short month and time', () => {
    const out = fmtTime('2026-03-05T14:07:00')
    expect(out).toMatch(/05/)
    expect(out).toMatch(/Mar/)
    expect(out).toMatch(/14[.:]07/)
  })

  it('BUG-F002: fmtTime of an invalid date returns an empty string, not "Invalid Date"', () => {
    expect(fmtTime('not-a-date')).toBe('')
  })

  const now = Date.parse('2026-11-30T12:00:00Z')
  it.each([
    [undefined, ''],
    ['2026-11-30T11:59:30Z', 'baru saja'],
    ['2026-11-30T11:55:00Z', '5 mnt lalu'],
    ['2026-11-30T09:00:00Z', '3 jam lalu'],
    ['2026-11-29T10:00:00Z', 'kemarin'],
  ])('fmtRel(%s) = %s', (iso, want) => {
    expect(fmtRel(iso, now)).toBe(want)
  })

  it('fmtRel falls back to absolute time after two days', () => {
    expect(fmtRel('2026-11-20T10:00:00Z', now)).toBe(fmtTime('2026-11-20T10:00:00Z'))
  })
})

describe('gateReason', () => {
  it.each([
    [undefined, ''],
    [null, ''],
    ['', ''],
    ["after_spec needs a person's approval; none given yet", 'Belum disetujui.'],
    ["after_spec was approved for 'v2', but this is 'v3'; ask again", 'Disetujui untuk v2, sekarang v3; perlu disetujui ulang.'],
    ['after_spec was approved for v2, but this is v3; ask again', 'Disetujui untuk v2, sekarang v3; perlu disetujui ulang.'],
    ['2 question(s) still waiting for the person (q1, q2)', '2 pertanyaan agent masih menunggu jawaban (q1, q2).'],
    ['something new from moyung', 'something new from moyung'],
  ])('gateReason(%j) = %j', (r, want) => {
    expect(gateReason(r)).toBe(want)
  })
})

describe('confirm', () => {
  afterEach(() => setConfirmSink(null))

  it.each([true, false])('without a host falls back to window.confirm returning %s', async (ok) => {
    const spy = vi.spyOn(window, 'confirm').mockReturnValue(ok)
    await expect(confirm({ title: 'Hapus?' })).resolves.toBe(ok)
    expect(spy).toHaveBeenCalledWith('Hapus?')
  })

  it.each([true, false])('with a sink resolves with what the host answers (%s)', async (ok) => {
    let got: PendingConfirm | null = null
    setConfirmSink((p) => { got = p })
    const pending = confirm({ title: 'Setujui?', tone: 'warning', details: ['a'] })
    expect(got!.title).toBe('Setujui?')
    expect(got!.tone).toBe('warning')
    got!.resolve(ok)
    await expect(pending).resolves.toBe(ok)
  })
})

describe('cn', () => {
  it.each([
    [['a', 'b'], 'a b'],
    [['px-2', 'px-4'], 'px-4'],
    [['a', false, null, undefined, 'c'], 'a c'],
    [[{ x: true, y: false }], 'x'],
  ])('cn(%j) = %s', (args, want) => {
    expect(cn(...(args as Parameters<typeof cn>))).toBe(want)
  })
})

const CSV_MAP = [
  'F1|rkap.csv|csv|19 rows|4 columns',
  "delimiter ',' (detected; header row assumed)",
  '  produk VARCHAR',
  '  unit VARCHAR',
  '  bulan VARCHAR',
  '  nilai DOUBLE',
  'first rows:',
  '  Amoniak|Produksi|2026-01|41.2',
  'last rows (look here for a total row):',
  '  Total||2026-01|144.8',
  'source: {"kind":"csv","file":"F1"}',
  'something odd',
].join('\n')

describe('parseTableMap', () => {
  it('parses a full csv map', () => {
    const m = parseTableMap(CSV_MAP)!
    expect(m).toMatchObject({
      ref: 'F1', filename: 'rkap.csv', kind: 'csv', rows: 19, columns: 4, delimiter: ',',
      delimiterNote: 'detected; header row assumed', source: '{"kind":"csv","file":"F1"}', extra: ['something odd'],
    })
    expect(m.schema).toEqual([
      { name: 'produk', type: 'VARCHAR' }, { name: 'unit', type: 'VARCHAR' }, { name: 'bulan', type: 'VARCHAR' }, { name: 'nilai', type: 'DOUBLE' },
    ])
    expect(m.first).toEqual([['Amoniak', 'Produksi', '2026-01', '41.2']])
    expect(m.last).toEqual([['Total', '', '2026-01', '144.8']])
  })

  it('handles CRLF and singular units and a delimiter without note', () => {
    const m = parseTableMap("F2|a.tsv|tsv|1 row|1 column\r\ndelimiter '\\t'\r\n  x BIGINT\r\n")!
    expect(m).toMatchObject({ rows: 1, columns: 1, delimiter: '\\t', delimiterNote: null })
  })

  it.each([
    ['', 'empty text'],
    ['workbook rkap.xlsx\n  sheet S1', 'excel workbook'],
    ['F1|a.csv|csv|3 rows|2 columns\nsource: {}', 'header only without schema or rows'],
  ])('returns null for %j (%s)', (text) => {
    expect(parseTableMap(text)).toBeNull()
  })
})

describe('parseMapHeader and fileStats', () => {
  it.each([
    ['F1|a.csv|csv|10 rows|3 columns\nmore', { rows: 10, columns: 3 }],
    ['F9|b.parquet|parquet|1 row|1 column', { rows: 1, columns: 1 }],
    ['nope', null],
    ['', null],
  ])('parseMapHeader(%j) = %j', (t, want) => {
    expect(parseMapHeader(t)).toEqual(want)
  })

  it('caches by sha and only loads once', async () => {
    const load = vi.fn(async () => 'F1|a.csv|csv|5 rows|2 columns')
    const a = await fileStats('sha-cache-1', load)
    const b = await fileStats('sha-cache-1', load)
    expect(a).toEqual({ rows: 5, columns: 2 })
    expect(b).toBe(a)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('resolves null when loading fails', async () => {
    await expect(fileStats('sha-cache-fail', () => Promise.reject(new Error('x')))).resolves.toBeNull()
  })

  it.each(['csv', 'tsv', 'parquet', 'json', 'jsonl'])('%s is tabular', (k) => {
    expect(TABULAR_KINDS.has(k)).toBe(true)
  })

  it.each(['xlsx', 'xlsm'])('%s is not tabular', (k) => {
    expect(TABULAR_KINDS.has(k)).toBe(false)
  })
})

describe('typeTone', () => {
  it.each([
    ['VARCHAR', 'info'], ['string', 'info'], ['TEXT', 'info'], ['utf8', 'info'],
    ['DOUBLE', 'agent'], ['FLOAT', 'agent'], ['DECIMAL(18,2)', 'agent'], ['numeric', 'agent'],
    ['INTEGER', 'teal'], ['BIGINT', 'teal'], ['HUGEINT', 'teal'],
    ['DATE', 'success'], ['TIMESTAMP', 'success'], ['TIME', 'success'],
    ['BOOLEAN', 'neutral'], ['BLOB', 'neutral'],
  ])('%s -> %s', (t, want) => {
    expect(typeTone(t)).toBe(want)
  })

  it('BUG-F003: INTERVAL is a temporal type, not an integer', () => {
    expect(typeTone('INTERVAL')).toBe('success')
  })
})

describe('isLikelyTotal', () => {
  const schema = [{ type: 'VARCHAR' }, { type: 'VARCHAR' }, { type: 'DOUBLE' }]
  it.each([
    [['Total', 'x', '1'], schema, false, true],
    [['Grand Total', '', '1'], schema, false, true],
    [['jumlah', '', '1'], schema, false, true],
    [['subtotal', '', '1'], schema, false, true],
    [['Amoniak', 'Produksi', '1'], schema, true, false],
    [['', '', '144'], schema, true, true],
    [['', '', '144'], schema, false, false],
    [['', 'x', '144'], schema, true, true],
    [['', '', '1'], [{ type: 'VARCHAR' }, { type: 'DOUBLE' }], true, false],
    [['', '', '1'], [], true, false],
  ])('row %j inTail=%s -> %s', (row, sch, tail, want) => {
    expect(isLikelyTotal(row, sch, tail)).toBe(want)
  })
})

describe('isNumeric', () => {
  it.each([
    ['1', true], ['-12.5', true], ['1,234.5', true], ['1e5', true], ['2E-3', true], ['  42 ', true],
    ['abc', false], ['', false], ['-', false], ['1a', false],
  ])('%j -> %s', (s, want) => {
    expect(isNumeric(s)).toBe(want)
  })
})

describe('prettyJson and tokenizeJson', () => {
  it('pretty prints valid JSON', () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}')
  })

  it('returns invalid JSON unchanged', () => {
    expect(prettyJson('{oops')).toBe('{oops')
  })

  it('tokenizes keys, strings, numbers, literals, punctuation and whitespace', () => {
    const toks = tokenizeJson('{"k": "v", "n": -1.5e2, "b": true, "z": null}')
    expect(toks.filter((t) => t.t === 'key').map((t) => t.v)).toEqual(['"k"', '"n"', '"b"', '"z"'])
    expect(toks.filter((t) => t.t === 'str').map((t) => t.v)).toEqual(['"v"'])
    expect(toks.filter((t) => t.t === 'num').map((t) => t.v)).toEqual(['-1.5e2'])
    expect(toks.filter((t) => t.t === 'lit').map((t) => t.v)).toEqual(['true', 'null'])
    expect(toks.some((t) => t.t === 'ws')).toBe(true)
    expect(toks.map((t) => t.v).join('')).toBe('{"k": "v", "n": -1.5e2, "b": true, "z": null}')
  })

  it('keeps unknown characters so nothing is lost', () => {
    expect(tokenizeJson('@').map((t) => t.v).join('')).toBe('@')
  })
})
