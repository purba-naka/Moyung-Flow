import { describe, expect, it } from 'vitest'
import type { FlowGraph, FlowNode, RunReport } from './api'
import { absolutePosition, autoLayout, layout, NODE_H, NODE_W, OP_W } from './flowLayout'

const n = (id: string, zone: FlowNode['zone'], kind: string, label: string, data: Record<string, unknown> = {}): FlowNode => ({ id, zone, kind, label, data })

const GRAPH: FlowGraph = {
  nodes: [
    n('src:rkap', 'ingest', 'source', 'rkap', { kind: 'csv', file_role: 'rkap' }),
    n('src:real', 'ingest', 'source', 'real', { kind: 'xlsx' }),
    n('step:clean', 'transform', 'filter', 'clean', { where: 'nilai > 0' }),
    n('step:joined', 'transform', 'join', 'joined', { on: ['unit'] }),
    n('check:not_null', 'quality', 'check', 'not_null', { kind: 'not_null', table: 'joined' }),
    n('out:hasil', 'output', 'output', 'hasil', { format: 'csv', input: 'joined' }),
    n('load:hasil', 'load', 'load', 'DW.HASIL', { mode: 'merge', keys: ['unit', 'bulan'] }),
    n('out:extra', 'output', 'output', 'extra', { input: 'clean' }),
  ],
  edges: [
    { id: 'e0', source: 'src:rkap', target: 'step:clean', table: 'rkap' },
    { id: 'e1', source: 'step:clean', target: 'step:joined', table: 'clean' },
    { id: 'e2', source: 'src:real', target: 'step:joined', table: 'real' },
    { id: 'e3', source: 'step:joined', target: 'check:not_null', table: 'joined' },
    { id: 'e4', source: 'step:joined', target: 'out:hasil', table: 'joined' },
    { id: 'e5', source: 'out:hasil', target: 'load:hasil', table: 'hasil' },
    { id: 'e6', source: 'step:clean', target: 'out:extra', table: 'clean' },
  ],
}

const report = (over: Partial<RunReport> = {}): RunReport => ({
  status: 'ok', issues: [], warnings: [], seconds: 1.2, ref: 'v3', spec_sha256: 'abc', engine_version: '0.9', blocked: {}, verify: null,
  nodes: [
    { id: 'rkap', kind: 'source', node: 'csv', rows_in: 0, rows_out: 19, columns: 4, seconds: 0.1, note: '', schema_out: [] },
    { id: 'clean', kind: 'step', node: 'filter', rows_in: 19, rows_out: 17, columns: 4, seconds: 0.1, note: '', schema_out: [] },
    { id: 'joined', kind: 'step', node: 'join', rows_in: 17, rows_out: 12, columns: 6, seconds: 0.2, note: '', schema_out: [] },
  ],
  outputs: [{ name: 'hasil', path: 'out/hasil.csv', format: 'csv', rows: 12, columns: 6 }],
  checks: [{ name: 'not_null', kind: 'not_null', severity: 'error', passed: true, bad_rows: 0, message: '' }],
  ...over,
})

const byId = (r: ReturnType<typeof layout>, id: string) => r.nodes.find((x) => x.id === id)!.data

describe('layout', () => {
  it.each([
    ['src:rkap', 'source', 'csv', 'source  csv', 0, 1],
    ['src:real', 'source', 'xlsx', 'source  xlsx', 0, 1],
    ['step:clean', 'step', 'filter', 'step  filter', 1, 1],
    ['step:joined', 'step', 'join', 'step  join', 2, 1],
    ['check:not_null', 'check', 'check', 'check', 1, 0],
    ['out:hasil', 'output', 'output', 'output', 1, 1],
    ['out:extra', 'output', 'output', 'output', 1, 0],
    ['load:hasil', 'load', 'load', 'load', 1, 0],
  ])('%s: category %s, subkind %s, kind %j, %i inputs, %i outputs', (id, category, subkind, kind, inputs, outputs) => {
    const d = byId(layout(GRAPH, null, false), id)
    expect(d).toMatchObject({ category, subkind, kind, inputs, outputs })
  })

  it.each([
    ['src:rkap', 'csv · rkap'],
    ['step:clean', 'kondisi: nilai > 0'],
    ['check:not_null', 'not_null'],
    ['out:hasil', '→ hasil.csv'],
    ['out:extra', '→ extra.parquet'],
    ['load:hasil', 'merge · unit · bulan'],
  ])('%s detail is %j', (id, detail) => {
    expect(byId(layout(GRAPH, null, false), id).detail).toBe(detail)
  })

  it('sources sit left of every consumer and depth follows the longest path', () => {
    const r = layout(GRAPH, null, false)
    const x = (id: string) => r.nodes.find((m) => m.id === id)!.position.x
    expect(x('src:real')).toBeLessThan(x('step:joined'))
    expect(x('src:rkap')).toBeLessThan(x('step:clean'))
    expect(x('step:clean')).toBeLessThan(x('step:joined'))
    expect(x('step:joined')).toBeLessThan(x('out:hasil'))
    expect(x('out:hasil')).toBeLessThan(x('load:hasil'))
  })

  it('is deterministic', () => {
    expect(layout(GRAPH, report(), false)).toEqual(layout(GRAPH, report(), false))
  })

  it('a join gets two inputs and its edges go to in-0 and in-1 in edge order', () => {
    const r = layout(GRAPH, null, false)
    const into = r.edges.filter((e) => e.target === 'step:joined')
    expect(into.map((e) => [e.source, e.targetHandle])).toEqual([['step:clean', 'in-0'], ['src:real', 'in-1']])
    expect(r.edges.every((e) => e.sourceHandle === 'out' && e.type === 'labeled')).toBe(true)
  })

  it('a union with one incoming edge still shows two ports', () => {
    const g: FlowGraph = { nodes: [n('src:a', 'ingest', 'source', 'a', { kind: 'csv' }), n('step:u', 'transform', 'union', 'u')], edges: [{ id: 'e0', source: 'src:a', target: 'step:u', table: 'a' }] }
    const r = layout(g, null, false)
    expect(byId(r, 'step:u').inputs).toBe(2)
    expect(r.edges[0].targetHandle).toBe('in-0')
  })

  it('a third edge into a two-port node is clamped to in-1', () => {
    const g: FlowGraph = {
      nodes: [n('a', 'ingest', 'source', 'a'), n('b', 'ingest', 'source', 'b'), n('c', 'ingest', 'source', 'c'), n('u', 'transform', 'union', 'u')],
      edges: ['a', 'b', 'c'].map((s, i) => ({ id: `e${i}`, source: s, target: 'u', table: s })),
    }
    expect(layout(g, null, false).edges.map((e) => e.targetHandle)).toEqual(['in-0', 'in-1', 'in-1'])
  })

  it('without a report every non-load node is idle and has no rows', () => {
    const r = layout(GRAPH, null, false)
    for (const node of r.nodes.filter((m) => m.data.category !== 'load')) {
      expect(node.data.status).toBe('idle')
      expect(node.data.rows).toBeUndefined()
    }
    expect(byId(r, 'load:hasil').status).toBe('idle')
  })

  it.each([
    [false, 'idle', false, undefined],
    [true, 'waiting', true, 'e-waiting'],
  ])('load waiting=%s -> load status %s, edge animated=%s class=%s', (waiting, status, animated, cls) => {
    const r = layout(GRAPH, null, waiting)
    expect(byId(r, 'load:hasil').status).toBe(status)
    const e = r.edges.find((x) => x.target === 'load:hasil')!
    expect(e.animated).toBe(animated)
    expect(e.className).toBe(cls)
  })

  it('an ok report marks nodes ok with rows out', () => {
    const r = layout(GRAPH, report(), false)
    expect(byId(r, 'src:rkap')).toMatchObject({ status: 'ok', rows: 19 })
    expect(byId(r, 'step:joined')).toMatchObject({ status: 'ok', rows: 12 })
    expect(byId(r, 'out:hasil')).toMatchObject({ status: 'ok', rows: 12 })
    expect(byId(r, 'out:extra')).toMatchObject({ status: 'idle', rows: undefined })
    expect(byId(r, 'src:real')).toMatchObject({ status: 'idle' })
  })

  it.each([
    [true, 0, 'ok', undefined],
    [false, 3, 'failed', 3],
  ])('check passed=%s bad_rows=%i -> %s rows %s', (passed, bad, status, rows) => {
    const rep = report({ checks: [{ name: 'not_null', kind: 'not_null', severity: 'error', passed, bad_rows: bad, message: '' }] })
    expect(byId(layout(GRAPH, rep, false), 'check:not_null')).toMatchObject({ status, rows })
  })

  it('a check missing from the report is idle', () => {
    expect(byId(layout(GRAPH, report({ checks: [] }), false), 'check:not_null').status).toBe('idle')
  })

  it('a blocked output is blocked and its incoming edge is red', () => {
    const rep = report({ status: 'partial', outputs: [], blocked: { hasil: ['not_null'] } })
    const r = layout(GRAPH, rep, false)
    expect(byId(r, 'out:hasil').status).toBe('blocked')
    expect(r.edges.find((e) => e.target === 'out:hasil')!.className).toBe('e-blocked')
    expect(r.edges.find((e) => e.target === 'out:extra')!.className).toBeUndefined()
  })

  it('a failed run marks nodes without stats and unwritten outputs failed', () => {
    const rep = report({ status: 'failed', nodes: [], outputs: [] })
    const r = layout(GRAPH, rep, false)
    expect(byId(r, 'step:clean').status).toBe('failed')
    expect(byId(r, 'out:hasil').status).toBe('failed')
  })

  it('tolerates a report without a blocked map and a cyclic graph', () => {
    const g: FlowGraph = {
      nodes: [n('a', 'transform', 'filter', 'a'), n('b', 'transform', 'filter', 'b')],
      edges: [{ id: 'e0', source: 'a', target: 'b', table: 'a' }, { id: 'e1', source: 'b', target: 'a', table: 'b' }],
    }
    const rep = { ...report(), blocked: undefined } as unknown as RunReport
    const r = layout(g, rep, false)
    expect(r.nodes).toHaveLength(2)
    expect(layout(GRAPH, rep, false).nodes).toHaveLength(GRAPH.nodes.length)
  })

  it('a step with empty config has an empty detail and ml nodes are ml', () => {
    const g: FlowGraph = { nodes: [n('step:s', 'transform', 'sort', 's'), n('ml', 'ml', 'ml', 'ml', { input: 's' })], edges: [{ id: 'e0', source: 'step:s', target: 'ml', table: 's' }] }
    const r = layout(g, null, false)
    expect(byId(r, 'step:s').detail).toBe('')
    expect(byId(r, 'ml')).toMatchObject({ category: 'ml', kind: 'ml', outputs: 1 })
  })

  it('an empty graph lays out to nothing', () => {
    expect(layout({ nodes: [], edges: [] }, null, false)).toEqual({ nodes: [], edges: [] })
  })
})

const LOAD = { output: 'hasil', platform: 'snowflake', table: 'DW.HASIL', status: 'ok' as const, rows: 12, note: '', ref: 'v3' }

describe('node status comes only from reported results', () => {
  const st = (rep: RunReport | null, id: string, ctx = {}, waiting = false) => byId(layout(GRAPH, rep, waiting, 'detailed', ctx), id).status

  it('berhasil: a node with a result in the report', () => {
    expect(st(report(), 'step:clean')).toBe('ok')
    expect(st(report(), 'out:hasil')).toBe('ok')
    expect(st(report(), 'check:not_null')).toBe('ok')
  })

  it('gagal: a failed check, and the node a failed run names', () => {
    const rep = report({ checks: [{ name: 'not_null', kind: 'not_null', severity: 'error', passed: false, bad_rows: 2, message: '' }] })
    expect(st(rep, 'check:not_null')).toBe('failed')
    const bad = report({ status: 'failed', nodes: [], outputs: [], issues: [{ where: 'steps.clean', message: 'x' }] })
    expect(st(bad, 'step:clean')).toBe('failed')
    expect(st(bad, 'step:joined')).toBe('idle')
    expect(st(bad, 'out:hasil')).toBe('idle')
  })

  it('dilewati: an output the run held back', () => {
    expect(st(report({ status: 'partial', outputs: [], blocked: { hasil: ['not_null'] } }), 'out:hasil')).toBe('blocked')
  })

  it('berjalan: while an execution is in flight, apart from loads', () => {
    expect(st(report(), 'step:clean', { running: true })).toBe('running')
    expect(st(null, 'src:rkap', { running: true })).toBe('running')
    expect(st(report(), 'load:hasil', { running: true })).toBe('idle')
  })

  it('belum dijalankan: no report, no result, or an output the run did not write', () => {
    expect(st(null, 'step:clean')).toBe('idle')
    expect(st(report(), 'out:extra')).toBe('idle')
    expect(st(report({ checks: [] }), 'check:not_null')).toBe('idle')
  })

  it('a load node is ok only with a recorded load of this version; never by default', () => {
    expect(st(report(), 'load:hasil')).toBe('idle')
    expect(st(report(), 'load:hasil', { loads: [] })).toBe('idle')
    expect(st(report(), 'load:hasil', { loads: [LOAD] })).toBe('ok')
    expect(byId(layout(GRAPH, report(), false, 'detailed', { loads: [LOAD] }), 'load:hasil').rows).toBe(12)
    expect(st(report(), 'load:hasil', { loads: [{ ...LOAD, status: 'failed' }] })).toBe('failed')
    expect(st(report(), 'load:hasil', { loads: [{ ...LOAD, ref: 'v2' }] })).toBe('idle')
    expect(st(report(), 'load:hasil', { loads: [{ ...LOAD, output: 'lain' }] })).toBe('idle')
    expect(st(report(), 'load:hasil', {}, true)).toBe('waiting')
    expect(st(report(), 'load:hasil', { loads: [LOAD] }, true)).toBe('ok')
  })
})

describe('autoLayout', () => {
  it('centers dagre positions on the node box and keeps other fields', () => {
    const out = autoLayout([{ id: 'a', position: { x: 0, y: 0 }, extra: 1 }, { id: 'b', position: { x: 0, y: 0 }, extra: 2 }], [{ source: 'a', target: 'b' }])
    expect(out[0].extra).toBe(1)
    expect(out[0].position.x).toBe(24)
    expect(out[0].position.y).toBe(24)
    expect(out[1].position.x).toBeGreaterThanOrEqual(24 + NODE_W)
    expect(NODE_H.detailed).toBeGreaterThan(NODE_H.compact)
  })
})

describe('layout metrics and density', () => {
  it('metrics carry only what the run reported, none without a run', () => {
    expect(byId(layout(GRAPH, null, false), 'step:clean').metrics).toBeUndefined()
    const r = layout(GRAPH, report(), false)
    expect(byId(r, 'step:clean').metrics).toEqual({ rowsIn: 19, rowsOut: 17, columns: 4, seconds: 0.1 })
    expect(byId(r, 'out:hasil').metrics).toEqual({ rowsOut: 12, columns: 6 })
    expect(byId(r, 'check:not_null').metrics).toEqual({ badRows: 0 })
    expect(byId(r, 'out:extra').metrics).toBeUndefined()
    expect(byId(r, 'load:hasil').metrics).toBeUndefined()
  })

  it('lines carry no label: the row count is on the sheet they leave', () => {
    expect(layout(GRAPH, report(), false).edges.every((e) => e.label === undefined)).toBe(true)
  })

  it('a table lists its first columns from the run, none before it', () => {
    const rep = report()
    rep.nodes[1] = { ...rep.nodes[1], schema_out: ['unit VARCHAR', 'Total Nilai DOUBLE', 'bulan DATE', 'x BIGINT'] }
    expect(byId(layout(GRAPH, rep, false), 'step:clean').columns).toEqual([['unit', 'VARCHAR'], ['Total Nilai', 'DOUBLE'], ['bulan', 'DATE']])
    expect(byId(layout(GRAPH, null, false), 'step:clean').columns).toBeUndefined()
  })

  it('compact packs nodes tighter than detailed, and density is on every node', () => {
    const d = layout(GRAPH, null, false, 'detailed')
    const c = layout(GRAPH, null, false, 'compact')
    expect(d.nodes.every((x) => x.data.density === 'detailed')).toBe(true)
    expect(c.nodes.every((x) => x.data.density === 'compact')).toBe(true)
    const height = (r: typeof d) => Math.max(...r.nodes.map((x) => x.position.y)) - Math.min(...r.nodes.map((x) => x.position.y))
    expect(height(c)).toBeLessThan(height(d))
  })
})

describe('durations of outputs and checks', () => {
  it('are carried when the engine reports them and absent when it does not (older runs)', () => {
    const rep = report()
    expect(byId(layout(GRAPH, rep, false), 'out:hasil').metrics).toEqual({ rowsOut: 12, columns: 6 })
    rep.outputs[0] = { ...rep.outputs[0], seconds: 0.0123 }
    rep.checks[0] = { ...rep.checks[0], seconds: 0.004 }
    const r = layout(GRAPH, { ...rep }, false)
    expect(byId(r, 'out:hasil').metrics).toEqual({ rowsOut: 12, columns: 6, seconds: 0.0123 })
    expect(byId(r, 'check:not_null').metrics).toEqual({ badRows: 0, seconds: 0.004 })
  })
})

describe('where things are drawn', () => {
  const boxes = (r: ReturnType<typeof layout>) => {
    const map = new Map(r.nodes.map((m) => [m.id, m]))
    return r.nodes.map((m) => ({ id: m.id, parent: m.parentId, ...absolutePosition(m, (id) => map.get(id)), ...m.data.size! }))
  }
  const failing = () => report({ checks: [{ name: 'not_null', kind: 'not_null', severity: 'error', passed: false, bad_rows: 2, message: '' }] })

  it('a check hangs under the sheet it tests and its line is not drawn', () => {
    const r = layout(GRAPH, report(), false)
    const check = r.nodes.find((m) => m.id === 'check:not_null')!
    expect(check).toMatchObject({ parentId: 'step:joined', draggable: false })
    expect(check.position.x).toBe(OP_W)
    expect(r.edges.find((e) => e.target === 'check:not_null')!.hidden).toBe(true)
    expect(r.edges.filter((e) => e.hidden)).toHaveLength(1)
  })

  it('two checks on one table stack; a check on two tables keeps a line to the second', () => {
    const g: FlowGraph = {
      nodes: [n('a', 'ingest', 'source', 'a'), n('b', 'ingest', 'source', 'b'), n('c1', 'quality', 'check', 'c1', { table: 'a' }), n('c2', 'quality', 'check', 'c2', { left: { table: 'a' }, right: { table: 'b' } })],
      edges: [{ id: 'e0', source: 'a', target: 'c1', table: 'a' }, { id: 'e1', source: 'a', target: 'c2', table: 'a' }, { id: 'e2', source: 'b', target: 'c2', table: 'b' }],
    }
    const r = layout(g, null, false)
    const [c1, c2] = ['c1', 'c2'].map((id) => r.nodes.find((m) => m.id === id)!)
    expect(c2.position.y).toBeGreaterThanOrEqual(c1.position.y + c1.data.size!.h)
    expect(r.edges.filter((e) => !e.hidden).map((e) => [e.id, e.className])).toEqual([['e2', 'e-check']])
  })

  it.each([['detailed', null], ['detailed', failing()], ['compact', failing()]] as const)('nothing overlaps (%s)', (density, rep) => {
    const all = boxes(layout(GRAPH, rep, false, density))
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) {
      if (a.parent === b.id || b.parent === a.id) continue
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y
      expect(apart, `${a.id} and ${b.id}`).toBe(true)
    }
  })

  it('neighbours on a straight run share the height their line leaves at', () => {
    const g: FlowGraph = {
      nodes: [n('a', 'ingest', 'source', 'a'), n('s', 'transform', 'filter', 's', { where: 'x' }), n('o', 'output', 'output', 'o', { input: 's' })],
      edges: [{ id: 'e0', source: 'a', target: 's', table: 'a' }, { id: 'e1', source: 's', target: 'o', table: 's' }],
    }
    expect(new Set(layout(g, null, false).nodes.map((m) => m.position.y)).size).toBe(1)
  })
})
