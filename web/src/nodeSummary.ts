import type { FlowGraph, FlowNode as ApiNode, NodeStat, RunReport } from './api'
import { FIELD_LABEL, TXT } from './labels'
import { fmtNum, fmtPct } from './lib'
import { plainExpr } from './plainSpec'

export type SummaryLine = { text: string; tone?: 'ok' | 'warn' | 'error' | 'muted' }
export type NodeDelta = { from: number; to: number; dropped?: string }
export type NodeSummary = {
  lines: SummaryLine[]
  delta?: NodeDelta
  /** The node writes somewhere (output): its rows are "written", not "out". */
  sink?: boolean
  /** Names of failed `error` checks that keep this output from being written. */
  gatedBy?: string[]
}

type Ctx = { graph: FlowGraph; report: RunReport | null }

/** "Rincian Bulanan|Januari DOUBLE" -> name (may contain spaces) + type (last word). */
export function splitColumn(s: string): [string, string] {
  const i = s.lastIndexOf(' ')
  return i < 0 ? [s, ''] : [s.slice(0, i), s.slice(i + 1)]
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : [])

function fmtVal(v: unknown): string {
  if (typeof v === 'string') return v
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(', ')
  if (v != null && typeof v === 'object') return JSON.stringify(v)
  return String(v)
}

/** Tables an output (or any node) is built from: its own label plus every table upstream of it. */
export function upstreamLabels(graph: FlowGraph, id: string): Set<string> {
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const seen = new Set<string>()
  const todo = [id]
  const labels = new Set<string>()
  while (todo.length) {
    const cur = todo.pop()!
    if (seen.has(cur)) continue
    seen.add(cur)
    const n = byId.get(cur)
    if (n) labels.add(n.label)
    for (const e of graph.edges) if (e.target === cur) todo.push(e.source)
  }
  return labels
}

function statOf(report: RunReport | null, label: string): NodeStat | undefined {
  return report?.nodes.find((x) => x.id === label)
}

function inputLabel(graph: FlowGraph, n: ApiNode): string | undefined {
  const e = graph.edges.find((x) => x.target === n.id)
  return graph.nodes.find((x) => x.id === e?.source)?.label
}

/** A rule without the label its operation already says: under "Kelompok", "kelompok: Region" is just "Region". */
export function bareRule(text: string): string {
  return text.replace(new RegExp(`^(${TXT.condition}|${FIELD_LABEL.by}|${FIELD_LABEL.on}): `), '')
}

function filterLines(n: ApiNode): SummaryLine[] {
  const where = n.data.where
  return where == null ? [] : [{ text: `${TXT.condition}: ${fmtVal(where)}` }]
}

function unpivot(n: ApiNode, ctx: Ctx): { lines: SummaryLine[] } {
  const d = n.data
  const keep = strs(d.keep)
  const nameCol = typeof d.name_column === 'string' ? d.name_column : 'variable'
  const valueCol = typeof d.value_column === 'string' ? d.value_column : 'value'
  const dropNulls = d.drop_nulls !== false
  const stat = statOf(ctx.report, n.label)
  const inStat = statOf(ctx.report, inputLabel(ctx.graph, n) ?? '')
  const names = inStat?.schema_out.map((s) => splitColumn(s)[0])

  let valueCols: number | undefined = stat?.facts?.value_columns
  if (valueCols != null) { /* the engine counted them */ } else if (Array.isArray(d.columns)) valueCols = new Set(strs(d.columns)).size
  else if (typeof d.pattern === 'string' && names) {
    try {
      const rx = new RegExp(d.pattern)
      valueCols = names.filter((c) => !keep.includes(c) && rx.test(c)).length
    } catch { valueCols = undefined }
  }

  const lines: SummaryLine[] = [{
    text: `${TXT.idColumns}: ${keep.join(', ') || '-'}${valueCols != null ? ` · ${TXT.valueColumns(valueCols)}` : ''}`,
  }, { text: `${TXT.result}: ${[...keep, nameCol, valueCol].join(', ')}` }]

  const facts = stat?.facts
  if (!dropNulls) lines.push({ text: TXT.nullsKept, tone: 'muted' })
  else if (facts?.nulls_dropped != null && facts.potential_rows != null) {
    if (facts.nulls_dropped > 0) lines.push({ text: TXT.nullsDropped(fmtNum(facts.nulls_dropped), fmtNum(facts.potential_rows)), tone: 'warn' })
  } else if (stat && valueCols != null) {
    const potential = stat.rows_in * valueCols
    if (potential > stat.rows_out) lines.push({ text: TXT.nullsDropped(fmtNum(potential - stat.rows_out), fmtNum(potential)), tone: 'warn' })
  }
  if (names && valueCols != null) {
    const unused = names.length - keep.length - valueCols
    if (unused > 0) lines.push({ text: TXT.unusedColumns(unused), tone: 'muted' })
  }
  return { lines }
}

/** One-line rule of a check from its spec entry: `row_count ≥ 100`, `not_null: a, b`. */
export function checkRule(d: Record<string, unknown>): string {
  const kind = String(d.kind ?? '')
  switch (kind) {
    case 'row_count': {
      const parts = [d.min != null && `≥ ${fmtNum(Number(d.min))}`, d.max != null && `≤ ${fmtNum(Number(d.max))}`].filter(Boolean)
      return `row_count ${parts.join(' dan ')}`.trim()
    }
    case 'not_null': case 'unique': return strs(d.columns).length ? `${kind}: ${strs(d.columns).join(', ')}` : kind
    case 'range': return `range: ${d.column} ${d.min ?? ''}…${d.max ?? ''}`
    case 'accepted_values': return `${d.column} ∈ ${strs(d.values).length} nilai`
    case 'regex': return `${d.column} ~ ${d.pattern}`
    default: return [kind, d.table].filter(Boolean).join(': ')
  }
}

function checkLines(n: ApiNode, ctx: Ctx): SummaryLine[] {
  const lines: SummaryLine[] = [{ text: checkRule(n.data) }]
  const res = ctx.report?.checks.find((c) => c.name === n.label)
  if (!res) return lines
  if (n.data.kind === 'row_count') {
    const actual = statOf(ctx.report, String(n.data.table ?? ''))?.rows_out
    const a = actual != null ? fmtNum(actual) : ''
    lines.push(res.passed
      ? { text: `→ ${a} ✓`, tone: 'ok' }
      : { text: `${TXT.expected} ${checkRule(n.data).replace('row_count ', '')}${a ? ` · ${TXT.actual} ${a}` : ''}`, tone: 'error' })
  } else {
    lines.push(res.passed ? { text: '✓', tone: 'ok' } : { text: TXT.badRows(fmtNum(res.bad_rows)), tone: 'error' })
  }
  return lines
}

/**
 * Failed `error` checks that keep this output from being written. Same rule as the engine: a check
 * holds back the outputs built from a table it reads; a check that reads no output's lineage
 * (a dead branch) holds back every output.
 */
function gatingChecks(n: ApiNode, ctx: Ctx): string[] {
  if (!ctx.report) return []
  const outs = ctx.graph.nodes.filter((x) => x.zone === 'output')
  const ups = new Map(outs.map((o) => [o.id, upstreamLabels(ctx.graph, o.id)]))
  const tableOf = new Map(ctx.graph.nodes.filter((x) => x.kind === 'check').map((x) => [x.label, String(x.data.table ?? '')]))
  return ctx.report.checks
    .filter((c) => {
      if (c.passed || c.severity !== 'error') return false
      const t = tableOf.get(c.name) ?? ''
      const hit = outs.filter((o) => ups.get(o.id)!.has(t))
      return hit.length === 0 || hit.some((o) => o.id === n.id)
    })
    .map((c) => c.name)
}

function outputLines(n: ApiNode, ctx: Ctx, gated: string[]): SummaryLine[] {
  const fmt = String(n.data.format ?? 'parquet')
  const written = ctx.report?.outputs.find((o) => o.name === n.label)
  const lines: SummaryLine[] = []
  if (gated.length && !written) lines.push({ text: `${TXT.skipped}: ${TXT.gate(gated.join(', '))}`, tone: 'error' })
  else lines.push({ text: written ? `${TXT.written} → ${written.path}` : `→ ${n.label}.${fmt}` })
  return lines
}

export function summarize(n: ApiNode, ctx: Ctx): NodeSummary {
  const stat = statOf(ctx.report, n.label)
  let lines: SummaryLine[]
  let sink = false
  let gatedBy: string[] | undefined

  if (n.zone === 'ingest') {
    const d = n.data
    const sheet = (d.sheet as { name?: string } | undefined)?.name
    lines = [{ text: [d.kind ?? 'excel', d.file_role].filter(Boolean).join(' · ') }]
    if (sheet) lines.push({ text: `${TXT.sheet}: ${sheet}` })
  } else if (n.kind === 'check') lines = checkLines(n, ctx)
  else if (n.zone === 'output') {
    sink = true
    gatedBy = gatingChecks(n, ctx)
    lines = outputLines(n, ctx, gatedBy)
  } else if (n.zone === 'load') {
    lines = [{ text: [n.data.mode ?? 'replace', ...strs(n.data.keys)].join(' · ') }]
  } else if (n.kind === 'filter') lines = filterLines(n)
  else if (n.kind === 'derive') lines = n.data.name ? [{ text: `${n.data.name} = ${plainExpr(String(n.data.expr ?? ''))}` }] : []
  else if (n.kind === 'join') lines = [{ text: `${FIELD_LABEL.on}: ${(Array.isArray(n.data.on) ? n.data.on : []).map((o) => (typeof o === 'string' ? o : `${o?.left} = ${o?.right}`)).join(', ')}` }]
  else if (n.kind === 'unpivot') lines = unpivot(n, ctx).lines
  else {
    lines = Object.entries(n.data).slice(0, 2).map(([k, v]) => ({ text: `${FIELD_LABEL[k] ?? k}: ${fmtVal(v)}` }))
  }

  let delta: NodeDelta | undefined
  if (stat && n.zone === 'transform' && stat.rows_in !== stat.rows_out) {
    delta = { from: stat.rows_in, to: stat.rows_out }
    if (n.kind === 'filter' && stat.rows_out < stat.rows_in) {
      delta.dropped = TXT.rowsDropped(fmtNum(stat.rows_in - stat.rows_out), fmtPct(stat.rows_in - stat.rows_out, stat.rows_in))
    }
  }
  return { lines: lines.filter((l) => l.text), delta, sink, gatedBy }
}
