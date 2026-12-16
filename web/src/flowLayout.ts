import dagre from '@dagrejs/dagre'
import type { Edge } from '@xyflow/react'
import type { FlowGraph, FlowNode as ApiNode, Job, RunReport } from './api'
import type { FlowNodeCategory, FlowNodeData, FlowNodeDensity, FlowNodeMetrics, FlowNodeStatus, FlowNodeType } from './components/FlowNode'
import { fmtNum } from './lib'
import { summarize } from './nodeSummary'

export const NODE_W = 208
export const NODE_H: Record<FlowNodeDensity, number> = { compact: 56, detailed: 132 }

const COL_W = 320
const ROW_H = 124
const MULTI_INPUT = new Set(['join', 'union'])

function family(n: ApiNode): string {
  if (n.zone === 'transform') return 'step'
  if (n.zone === 'ingest') return 'source'
  return n.kind
}

function categoryOf(n: ApiNode): FlowNodeCategory {
  if (n.zone === 'ingest') return 'source'
  if (n.kind === 'check' || n.zone === 'quality') return 'check'
  if (n.zone === 'load') return 'load'
  if (n.zone === 'output') return 'output'
  if (n.zone === 'ml') return 'ml'
  return 'step'
}

/** What the page knows beyond the last report: recorded loads and whether an execution is in flight. */
export type RunContext = { loads?: Job['loads']; running?: boolean }

type LoadRecord = Job['loads'][number]

/** The newest recorded load of the output feeding this load node, for the report's own spec version. */
function loadRecordOf(n: ApiNode, graph: FlowGraph, report: RunReport | null, loads: Job['loads'] | undefined): LoadRecord | undefined {
  const feeding = graph.edges.filter((e) => e.target === n.id).map((e) => graph.nodes.find((m) => m.id === e.source)?.label)
  return (loads ?? []).filter((l) => feeding.includes(l.output) && (!report?.ref || !l.ref || l.ref === report.ref)).at(-1)
}

/** Ids of nodes a failed report points at through `issues[].where` ("steps.long", "outputs.x"). */
function namedByIssues(graph: FlowGraph, report: RunReport | null): Set<string> {
  if (report?.status !== 'failed') return new Set()
  const parts = new Set(report.issues.flatMap((i) => String(i.where ?? '').split('.')))
  return new Set(graph.nodes.filter((m) => parts.has(m.label)).map((m) => m.id))
}

/**
 * Status comes only from what a run or a load actually reported. A node with no result is "idle"
 * (not run), never "ok". In a failed run, nodes the report does not name are "idle" too, unless it
 * names none at all: then every node without a result is shown failed, as before.
 */
function statusOf(
  n: ApiNode, report: RunReport | null, loadWaiting: boolean, gated: boolean,
  rec: LoadRecord | undefined, running: boolean, named: Set<string>,
): FlowNodeStatus {
  if (n.zone === 'load') return rec ? (rec.status === 'ok' ? 'ok' : 'failed') : loadWaiting ? 'waiting' : 'idle'
  if (running) return 'running'
  if (!report) return 'idle'
  const lost = report.status === 'failed' && (named.size === 0 || named.has(n.id)) ? 'failed' : 'idle'
  if (n.kind === 'check') {
    const c = report.checks.find((x) => x.name === n.label)
    return c ? (c.passed ? 'ok' : 'failed') : 'idle'
  }
  if (n.zone === 'output') {
    if (n.label in (report.blocked ?? {})) return 'blocked'
    const written = report.outputs.some((o) => o.name === n.label)
    if (gated && !written) return 'blocked'
    return written ? 'ok' : lost
  }
  return report.nodes.some((x) => x.id === n.label) ? 'ok' : lost
}

function metricsOf(n: ApiNode, report: RunReport | null): FlowNodeMetrics | undefined {
  if (!report) return undefined
  if (n.zone === 'output') {
    const o = report.outputs.find((x) => x.name === n.label)
    return o ? { rowsOut: o.rows, columns: o.columns, ...(o.seconds != null && { seconds: o.seconds }) } : undefined
  }
  if (n.kind === 'check') {
    const c = report.checks.find((x) => x.name === n.label)
    return c ? { badRows: c.bad_rows, ...(c.seconds != null && { seconds: c.seconds }) } : undefined
  }
  const st = report.nodes.find((x) => x.id === n.label)
  return st ? { rowsIn: st.rows_in, rowsOut: st.rows_out, columns: st.columns, seconds: st.seconds } : undefined
}

function rowsOf(n: ApiNode, report: RunReport | null, rec?: LoadRecord): number | undefined {
  if (n.zone === 'load') return rec?.status === 'ok' ? rec.rows : undefined
  if (!report) return undefined
  if (n.zone === 'output') return report.outputs.find((o) => o.name === n.label)?.rows
  if (n.kind === 'check') return report.checks.find((c) => c.name === n.label)?.bad_rows || undefined
  return report.nodes.find((x) => x.id === n.label)?.rows_out
}

const LAYOUT_MEMO = new WeakMap<FlowGraph, Map<string, { report: RunReport | null; loads?: Job['loads']; out: ReturnType<typeof computeLayout> }>>()

/** Memoized per (graph, report, loads, loadWaiting, running, density) identity, so revisiting a tab skips dagre. */
export function layout(graph: FlowGraph, report: RunReport | null, loadWaiting: boolean, density: FlowNodeDensity = 'detailed', ctx: RunContext = {}) {
  let per = LAYOUT_MEMO.get(graph)
  if (!per) { per = new Map(); LAYOUT_MEMO.set(graph, per) }
  const k = `${+loadWaiting}|${+!!ctx.running}|${density}`
  const hit = per.get(k)
  if (hit && hit.report === report && hit.loads === ctx.loads) return hit.out
  const out = computeLayout(graph, report, loadWaiting, density, ctx)
  per.set(k, { report, loads: ctx.loads, out })
  return out
}

/** Depth = longest path from a source. Columns by depth, rows in graph order. Deterministic. */
function computeLayout(graph: FlowGraph, report: RunReport | null, loadWaiting: boolean, density: FlowNodeDensity, ctx: RunContext) {
  const named = namedByIssues(graph, report)
  const incoming = new Map<string, string[]>()
  for (const e of graph.edges) incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source])
  const depth = new Map<string, number>()
  const visit = (id: string, seen = new Set<string>()): number => {
    if (depth.has(id)) return depth.get(id)!
    if (seen.has(id)) return 0
    seen.add(id)
    const ins = incoming.get(id) ?? []
    const d = ins.length ? Math.max(...ins.map((s) => visit(s, seen))) + 1 : 0
    depth.set(id, d)
    return d
  }
  graph.nodes.forEach((n) => visit(n.id))
  const perCol = new Map<number, number>()
  const nodes: FlowNodeType[] = graph.nodes.map((n) => {
    const col = depth.get(n.id) ?? 0
    const row = perCol.get(col) ?? 0
    perCol.set(col, row + 1)
    const ins = (incoming.get(n.id) ?? []).length
    const sum = summarize(n, { graph, report })
    const rec = n.zone === 'load' ? loadRecordOf(n, graph, report, ctx.loads) : undefined
    const data: FlowNodeData = {
      category: categoryOf(n),
      subkind: n.zone === 'ingest' ? String(n.data.kind ?? 'excel') : n.kind,
      kind: `${family(n)}  ${n.zone === 'ingest' ? String(n.data.kind ?? '') : n.kind === family(n) ? '' : n.kind}`.trim(),
      label: n.label,
      detail: sum.lines.map((l) => l.text).join(' · '),
      lines: sum.lines,
      delta: sum.delta,
      sink: sum.sink,
      status: statusOf(n, report, loadWaiting, !!sum.gatedBy?.length, rec, !!ctx.running, named),
      rows: rowsOf(n, report, rec),
      metrics: metricsOf(n, report),
      density,
      inputs: n.zone === 'ingest' ? 0 : MULTI_INPUT.has(n.kind) || ins > 1 ? 2 : 1,
      outputs: n.zone === 'output' && !graph.edges.some((e) => e.source === n.id) ? 0 : n.zone === 'load' || n.kind === 'check' ? 0 : 1,
    }
    return { id: n.id, type: 'flow', position: { x: 24 + col * COL_W, y: 48 + row * ROW_H }, data }
  })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const used = new Map<string, number>()
  const edges: Edge[] = graph.edges.map((e) => {
    const target = byId.get(e.target)
    const slot = used.get(e.target) ?? 0
    used.set(e.target, slot + 1)
    const blocked = target?.data.status === 'blocked'
    const waiting = target?.data.status === 'waiting'
    const feeds = byId.get(e.source)?.data.rows
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: 'out',
      targetHandle: target?.data.inputs === 2 ? `in-${Math.min(slot, 1)}` : 'in-0',
      type: 'labeled',
      animated: waiting,
      className: blocked ? 'e-blocked' : waiting ? 'e-waiting' : undefined,
      label: feeds != null ? `${fmtNum(feeds)} baris` : undefined,
      pathOptions: { borderRadius: 12 },
    } as Edge
  })
  return { nodes: autoLayout(nodes, edges, density), edges }
}

/** Left-to-right layered layout (dagre). Pure: returns new positions, keeps everything else. */
export function autoLayout<N extends { id: string; position: { x: number; y: number } }>(nodes: N[], edges: { source: string; target: string }[], density: FlowNodeDensity = 'detailed'): N[] {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: density === 'compact' ? 20 : 28, ranksep: 112, marginx: 24, marginy: 24 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H[density] })
  for (const e of edges) g.setEdge(e.source, e.target)
  dagre.layout(g)
  return nodes.map((n) => {
    const p = g.node(n.id)
    return p ? { ...n, position: { x: p.x - NODE_W / 2, y: p.y - NODE_H[density] / 2 } } : n
  })
}
