import dagre from '@dagrejs/dagre'
import type { Edge } from '@xyflow/react'
import type { FlowGraph, FlowNode as ApiNode, Job, RunReport } from './api'
import type { FlowNodeCategory, FlowNodeData, FlowNodeDensity, FlowNodeMetrics, FlowNodeStatus, FlowNodeType } from './components/FlowNode'

import type { Columns, DraftMarks } from './draft'
import { TXT } from './labels'
import { splitColumn, summarize } from './nodeSummary'

/**
 * Sizes of what is drawn, in canvas px. A step is one node: its operation (OP_W wide) and, to the
 * right of it, the sheet it produces. Checks hang under the sheet they test. Every node takes its
 * line at HANDLE_Y from the top, whatever its height, so lines between neighbours run straight.
 */
export const SHEET_W = 184
export const OP_W = 108
export const TAG_W = 176
export const HANDLE_Y = 15
const HEAD = 30, COL_ROW = 21, FOOT = 23, SOURCE_TAB = 21, OP_H = 98, TAG_H = 66, CHECK_ROW = 23, CHECK_FAILED = 41, GAP = 4
export const SHEET_COLUMNS = 3
export const NODE_W = SHEET_W
export const NODE_H: Record<FlowNodeDensity, number> = { compact: HEAD + 2, detailed: HEAD + FOOT + 2 }
const RANK_GAP = 56

export type Size = { w: number; h: number }

/** Height of the sheet alone, without the operation beside it. */
function sheetH(d: FlowNodeData): number {
  if (d.density === 'compact') return NODE_H.compact
  return NODE_H.detailed + (d.columns?.length ?? 0) * COL_ROW + (d.category === 'source' ? SOURCE_TAB : 0)
}

export function sizeOf(d: FlowNodeData): Size {
  const compact = d.density === 'compact'
  if (d.category === 'check') return { w: SHEET_W, h: !compact && d.status === 'failed' ? CHECK_FAILED : CHECK_ROW }
  if (d.category === 'output' || d.category === 'load') return { w: TAG_W, h: compact ? NODE_H.compact : TAG_H }
  if (d.category === 'step') return { w: OP_W + SHEET_W, h: compact ? NODE_H.compact : Math.max(OP_H, sheetH(d)) }
  return { w: SHEET_W, h: sheetH(d) }
}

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
export type RunContext = { loads?: Job['loads']; running?: boolean; draft?: DraftLook }
/** A draft on the canvas: what is new, what still has to be filled in, and the columns worked out for it. */
export type DraftLook = { marks: DraftMarks; problems: Map<string, { text: string }>; columns: Columns; /** What to call a changed node, when it is a saved version being looked over. */ words?: Map<string, string> }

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

const LAYOUT_MEMO = new WeakMap<FlowGraph, Map<string, { report: RunReport | null; loads?: Job['loads']; draft?: DraftLook; out: ReturnType<typeof computeLayout> }>>()

/** Memoized per (graph, report, loads, loadWaiting, running, density) identity, so revisiting a tab skips dagre. */
export function layout(graph: FlowGraph, report: RunReport | null, loadWaiting: boolean, density: FlowNodeDensity = 'detailed', ctx: RunContext = {}) {
  let per = LAYOUT_MEMO.get(graph)
  if (!per) { per = new Map(); LAYOUT_MEMO.set(graph, per) }
  const k = `${+loadWaiting}|${+!!ctx.running}|${density}`
  const hit = per.get(k)
  if (hit && hit.report === report && hit.loads === ctx.loads && hit.draft === ctx.draft) return hit.out
  const out = computeLayout(graph, report, loadWaiting, density, ctx)
  per.set(k, { report, loads: ctx.loads, draft: ctx.draft, out })
  return out
}

/** Pure and deterministic: the same graph, report and density give the same picture. */
function computeLayout(graph: FlowGraph, report: RunReport | null, loadWaiting: boolean, density: FlowNodeDensity, ctx: RunContext) {
  const named = namedByIssues(graph, report)
  const incoming = new Map<string, string[]>()
  for (const e of graph.edges) incoming.set(e.target, [...(incoming.get(e.target) ?? []), e.source])
  const nodes: FlowNodeType[] = graph.nodes.map((n) => {
    const ins = (incoming.get(n.id) ?? []).length
    const sum = summarize(n, { graph, report })
    const stat = report?.nodes.find((x) => x.id === n.label)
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
      columns: n.kind === 'check' || n.zone === 'output' ? undefined : stat?.schema_out.slice(0, SHEET_COLUMNS).map(splitColumn),
      inputs: n.zone === 'ingest' ? 0 : MULTI_INPUT.has(n.kind) || ins > 1 ? 2 : 1,
      outputs: n.zone === 'output' && !graph.edges.some((e) => e.source === n.id) ? 0 : n.zone === 'load' || n.kind === 'check' ? 0 : 1,
    }
    data.loose = data.outputs === 1 && !graph.edges.some((e) => e.source === n.id && !e.target.startsWith('check:'))
    const mark = ctx.draft?.marks.changed.get(n.id), problem = ctx.draft?.problems.get(n.id)
    if (mark || problem) Object.assign(data, { status: problem ? 'waiting' : 'idle', own: mark === 'own' && !problem, word: problem ? TXT.draftTodo : mark === 'own' ? ctx.draft?.words?.get(n.id) ?? TXT.draftOwn : TXT.draftBelow })
    if (problem) data.lines = [{ text: problem.text, tone: 'warn' }]
    if (!stat && data.outputs === 1) data.columns = ctx.draft?.columns[n.label]?.slice(0, SHEET_COLUMNS).map((c) => [c.name, c.type])
    data.size = sizeOf(data)
    return { id: n.id, type: 'flow', position: { x: 0, y: 0 }, data }
  })
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const used = new Map<string, number>()
  const edges: Edge[] = graph.edges.map((e) => {
    const target = byId.get(e.target)
    const slot = used.get(e.target) ?? 0
    used.set(e.target, slot + 1)
    const blocked = target?.data.status === 'blocked'
    const waiting = target?.data.status === 'waiting' && !target.data.word
    const attached = target?.data.category === 'check' && slot === 0
    if (attached) target!.data.attachedTo = e.source
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: 'out',
      targetHandle: target?.data.inputs === 2 ? `in-${Math.min(slot, 1)}` : 'in-0',
      type: 'labeled',
      animated: waiting,
      // The first table of a check is the one it hangs under, so that line is not drawn.
      hidden: attached || undefined,
      className: blocked ? 'e-blocked' : waiting ? 'e-waiting' : target?.data.category === 'check' ? 'e-check' : undefined,
    } as Edge
  })
  return { nodes: placeChecks(autoLayout(nodes, edges)), edges }
}

type Placeable = { id: string; position: { x: number; y: number }; data?: FlowNodeData }

const boxOf = (n: Placeable): Size => n.data?.size ?? { w: NODE_W, h: NODE_H.detailed }

/** Where a check hangs under its table: below the sheet, not below the operation beside it. */
function checkOrigin(table: FlowNodeData): { x: number; y: number } {
  return { x: table.category === 'step' ? OP_W : 0, y: sheetH(table) + GAP }
}

/**
 * Left-to-right layered layout (dagre), columns aligned on their left edge. dagre centres boxes on a
 * row, so each box is given to it as if its line ran through its middle; that is what keeps the lines
 * straight between boxes of different heights. Checks are left out and their height is added to their
 * table. Pure: returns new positions, keeps everything else.
 */
export function autoLayout<N extends Placeable>(nodes: N[], edges: { source: string; target: string }[]): N[] {
  const placed = nodes.filter((n) => !n.data?.attachedTo)
  const checks = new Map<string, number>()
  for (const n of nodes) if (n.data?.attachedTo) checks.set(n.data.attachedTo, (checks.get(n.data.attachedTo) ?? 0) + boxOf(n).h + GAP)
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 12, ranksep: RANK_GAP })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of placed) {
    const { w, h } = boxOf(n)
    const under = checks.get(n.id)
    const full = under && n.data ? Math.max(h, checkOrigin(n.data).y + under) : h
    g.setNode(n.id, { width: w, height: 2 * Math.max(full - HANDLE_Y, HANDLE_Y) })
  }
  for (const e of edges) if (g.hasNode(e.source) && g.hasNode(e.target)) g.setEdge(e.source, e.target)
  dagre.layout(g)
  const wide = new Map<number, number>()
  for (const n of placed) { const x = Math.round(g.node(n.id).x); wide.set(x, Math.max(wide.get(x) ?? 0, boxOf(n).w)) }
  const at = new Map(placed.map((n) => {
    const p = g.node(n.id)
    return [n.id, { x: p.x - wide.get(Math.round(p.x))! / 2, y: p.y - HANDLE_Y }]
  }))
  const x0 = Math.min(...[...at.values()].map((p) => p.x)), y0 = Math.min(...[...at.values()].map((p) => p.y))
  return nodes.map((n) => { const p = at.get(n.id); return p ? { ...n, position: { x: p.x - x0 + 24, y: p.y - y0 + 24 } } : n })
}

/** Attached checks become children of their table's node: they keep their place under it when it is dragged. */
function placeChecks(nodes: FlowNodeType[]): FlowNodeType[] {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const next = new Map<string, number>()
  return nodes.map((n) => {
    const table = n.data.attachedTo ? byId.get(n.data.attachedTo) : undefined
    if (!table) return n
    const from = checkOrigin(table.data)
    const y = next.get(table.id) ?? from.y
    next.set(table.id, y + boxOf(n).h + GAP)
    return { ...n, parentId: table.id, draggable: false, position: { x: from.x, y } }
  })
}

/** Position on the canvas, following a check to the table it hangs under. */
export function absolutePosition(n: FlowNodeType, byId: (id: string) => FlowNodeType | undefined): { x: number; y: number } {
  const p = n.parentId ? byId(n.parentId) : undefined
  return p ? { x: p.position.x + n.position.x, y: p.position.y + n.position.y } : n.position
}
