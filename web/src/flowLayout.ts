import dagre from '@dagrejs/dagre'
import type { Edge } from '@xyflow/react'
import type { FlowGraph, FlowNode as ApiNode, RunReport } from './api'
import type { FlowNodeCategory, FlowNodeData, FlowNodeStatus, FlowNodeType } from './components/FlowNode'

export const NODE_W = 196
export const NODE_H = 96

const COL_W = 228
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

function detailOf(n: ApiNode): string {
  const d = n.data as Record<string, unknown>
  if (n.zone === 'ingest') return [d.kind, d.file_role].filter(Boolean).join('  ')
  if (n.kind === 'check') return [d.kind, d.table].filter(Boolean).join('  ')
  if (n.zone === 'output') return `${d.format ?? 'parquet'}  ${d.input ?? ''}`
  if (n.zone === 'load') return [d.mode ?? 'replace', ...((d.keys as string[]) ?? [])].join('  ')
  const first = Object.entries(d)[0]
  return first ? `${first[0]}: ${JSON.stringify(first[1]).slice(0, 40)}` : ''
}

function statusOf(n: ApiNode, report: RunReport | null, loadWaiting: boolean): FlowNodeStatus {
  if (n.zone === 'load') return loadWaiting ? 'waiting' : 'ok'
  if (!report) return 'idle'
  if (n.kind === 'check') {
    const c = report.checks.find((x) => x.name === n.label)
    return c ? (c.passed ? 'ok' : 'failed') : 'idle'
  }
  if (n.zone === 'output') {
    if (n.label in (report.blocked ?? {})) return 'blocked'
    return report.outputs.some((o) => o.name === n.label) ? 'ok' : report.status === 'failed' ? 'failed' : 'idle'
  }
  const stat = report.nodes.find((x) => x.id === n.label)
  if (stat) return 'ok'
  return report.status === 'failed' ? 'failed' : 'idle'
}

function rowsOf(n: ApiNode, report: RunReport | null): number | undefined {
  if (!report) return undefined
  if (n.zone === 'output') return report.outputs.find((o) => o.name === n.label)?.rows
  if (n.kind === 'check') return report.checks.find((c) => c.name === n.label)?.bad_rows || undefined
  return report.nodes.find((x) => x.id === n.label)?.rows_out
}

/** Depth = longest path from a source. Columns by depth, rows in graph order. Deterministic. */
export function layout(graph: FlowGraph, report: RunReport | null, loadWaiting: boolean) {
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
    const data: FlowNodeData = {
      category: categoryOf(n),
      subkind: n.zone === 'ingest' ? String(n.data.kind ?? '') : n.kind,
      kind: `${family(n)}  ${n.zone === 'ingest' ? String(n.data.kind ?? '') : n.kind === family(n) ? '' : n.kind}`.trim(),
      label: n.label,
      detail: detailOf(n),
      status: statusOf(n, report, loadWaiting),
      rows: rowsOf(n, report),
      inputs: n.zone === 'ingest' ? 0 : MULTI_INPUT.has(n.kind) || ins > 1 ? 2 : 1,
      outputs: n.zone === 'output' && !graph.edges.some((e) => e.source === n.id) ? 0 : n.zone === 'load' || n.kind === 'check' ? 0 : 1,
    }
    return { id: n.id, type: 'flow', position: { x: 24 + col * COL_W, y: 48 + row * ROW_H }, data }
  })
  const used = new Map<string, number>()
  const edges: Edge[] = graph.edges.map((e) => {
    const target = nodes.find((n) => n.id === e.target)
    const slot = used.get(e.target) ?? 0
    used.set(e.target, slot + 1)
    const blocked = target?.data.status === 'blocked'
    const waiting = target?.data.status === 'waiting'
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: 'out',
      targetHandle: target?.data.inputs === 2 ? `in-${Math.min(slot, 1)}` : 'in-0',
      type: 'smoothstep',
      animated: waiting,
      className: blocked ? 'e-blocked' : waiting ? 'e-waiting' : undefined,
      pathOptions: { borderRadius: 10 },
    } as Edge
  })
  return { nodes: autoLayout(nodes, edges), edges }
}

/** Left-to-right layered layout (dagre). Pure: returns new positions, keeps everything else. */
export function autoLayout<N extends { id: string; position: { x: number; y: number } }>(nodes: N[], edges: { source: string; target: string }[]): N[] {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 28, ranksep: 64, marginx: 24, marginy: 24 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) g.setNode(n.id, { width: NODE_W, height: NODE_H })
  for (const e of edges) g.setEdge(e.source, e.target)
  dagre.layout(g)
  return nodes.map((n) => {
    const p = g.node(n.id)
    return p ? { ...n, position: { x: p.x - NODE_W / 2, y: p.y - NODE_H / 2 } } : n
  })
}
