import type { CheckResult, NodeStat, RunReport, RunSummary } from './api'
import { KIND_LABEL, ROW_CHANGE } from './labels'
import { fmtNum } from './lib'
import { bareRule, summarize } from './nodeSummary'
import { plain, plainExpr } from './plainSpec'
import { issueNodeId } from './runModel'

/** The parts of the spec a run used that explain its report. Everything here is optional: an old spec may be gone. */
export type LedgerSpec = {
  steps?: { id: string; node: string; inputs: string[]; config?: Record<string, unknown> }[]
  checks?: Record<string, Record<string, unknown>>
  outputs?: Record<string, { input?: string }>
}

export type LedgerCheck = CheckResult & { rule?: string; actual?: number }
export type LedgerState = 'ok' | 'failed' | 'blocked' | 'idle'
export type LedgerRow = {
  /** Canvas node id, to open it in Alur. */
  node: string
  name: string
  type: 'source' | 'step' | 'ml' | 'output'
  kind: string
  /** What a step does, in words, with its rule. */
  operation: string
  rule?: string
  /** Rows in, one number per input table. */
  ins: number[]
  out: number | null
  /** out - in; null when there is nothing honest to say (sources, several inputs, no result). */
  change: number | null
  note?: string
  seconds: number | null
  state: LedgerState
  why?: string
  checks: LedgerCheck[]
}
export type Ledger = {
  read: LedgerRow[]; made: LedgerRow[]; written: LedgerRow[]
  /** Checks whose table is not known (the spec could not be read, or they test a table outside the run). */
  loose: LedgerCheck[]
  /** The largest row count on the page: the scale of the bars. */
  scale: number
  seconds: number
  /** Time no row accounts for: opening files, writing, preparing. */
  outside: number
  /** Some rows carry no time of their own, so `outside` includes theirs. */
  unmeasured: boolean
}

const MULTI = new Set(['join', 'union'])
const FILE_KIND: Record<string, string> = { csv: 'CSV', region: 'Excel', excel: 'Excel', parquet: 'Parquet', json: 'JSON', jsonl: 'JSON' }

const tableOf = (d?: Record<string, unknown>): string | undefined => {
  const side = d?.left as { table?: unknown } | undefined
  return [d?.table, side?.table].find((t): t is string => typeof t === 'string')
}

/** One run as an account of rows: what was read, what each step made of it, and what was written. */
export function buildLedger(r: RunReport, spec: LedgerSpec = {}): Ledger {
  const outOf = new Map(r.nodes.map((n) => [n.id, n.rows_out]))
  const steps = new Map((spec.steps ?? []).map((s) => [s.id, s]))

  const checksOn = new Map<string, LedgerCheck[]>()
  const loose: LedgerCheck[] = []
  const tables = new Set([...r.nodes.map((n) => n.id), ...steps.keys()])
  for (const c of r.checks) {
    const d = spec.checks?.[c.name]
    const table = tableOf(d)
    const check: LedgerCheck = { ...c, rule: d && plain({ section: 'checks', name: c.name, kind: String(d.kind ?? c.kind), raw: { ...d, table: undefined } }), actual: d?.kind === 'row_count' && table ? outOf.get(table) : undefined }
    if (table && tables.has(table)) checksOn.set(table, [...(checksOn.get(table) ?? []), check])
    else loose.push(check)
  }

  const stepRow = (id: string, n?: NodeStat): LedgerRow => {
    const s = steps.get(id)
    const kind = s?.node ?? n?.node ?? ''
    const inputs = s?.inputs ?? []
    const known = inputs.map((i) => outOf.get(i))
    // rows_in of a step with several inputs is their sum: list each one, or nothing when they are not known.
    const several = inputs.length > 1 || MULTI.has(kind) || !kind
    const ins = several ? (inputs.length && known.every((x) => x != null) ? (known as number[]) : []) : n ? [n.rows_in] : []
    const issue = n ? undefined : r.issues.find((i) => issueNodeId(i.where ?? '') === `step:${id}`)
    const nulls = n?.facts?.nulls_dropped
    const rule = s && summarize({ id, zone: 'transform', kind, label: id, data: s.config ?? {} }, { graph: { nodes: [], edges: [] }, report: null }).lines.slice(0, 1).map((x) => bareRule(x.text))[0]
    return {
      node: `step:${id}`, name: id, type: n?.kind === 'ml' ? 'ml' : 'step', kind,
      operation: KIND_LABEL[kind] ?? kind,
      rule: rule && kind === 'filter' ? plainExpr(rule) : rule,
      ins, out: n?.rows_out ?? null,
      change: n && !several ? n.rows_out - n.rows_in : null,
      note: nulls ? ROW_CHANGE.emptyCells(fmtNum(nulls)) : undefined,
      seconds: n?.seconds ?? null,
      state: n ? 'ok' : issue ? 'failed' : 'idle',
      why: n ? undefined : issue?.message ?? 'tidak dijalankan',
      checks: checksOn.get(id) ?? [],
    }
  }

  const read: LedgerRow[] = []
  const made: LedgerRow[] = []
  for (const n of r.nodes) {
    if (n.kind === 'source') {
      read.push({ node: `src:${n.id}`, name: n.id, type: 'source', kind: n.node, operation: ['Dibaca', FILE_KIND[n.node.replace(/^read_/, '')]].filter(Boolean).join(' dari '), ins: [], out: n.rows_out, change: null, seconds: n.seconds, state: 'ok', checks: checksOn.get(n.id) ?? [] })
    } else if (n.kind !== 'output') made.push(stepRow(n.id, n))
  }
  // A failed run stops part-way: the steps it never finished are listed too, so the gap is visible.
  if (r.status === 'failed') {
    for (const id of steps.keys()) if (!outOf.has(id)) made.push(stepRow(id))
    const order = [...steps.keys()]
    made.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name))
  }

  const output = (name: string, over: Partial<LedgerRow>): LedgerRow => {
    const input = spec.outputs?.[name]?.input
    const from = input != null ? outOf.get(input) : undefined
    return { node: `out:${name}`, name, type: 'output', kind: 'output', operation: [over.state ? '' : 'Ditulis', input && `dari ${input}`].filter(Boolean).join(' '), ins: from != null ? [from] : [], out: null, change: null, seconds: null, state: 'ok', checks: [], ...over }
  }
  const written = r.outputs.map((o) => output(o.name, { kind: o.format, out: o.rows, seconds: o.seconds ?? null }))
  for (const [name, by] of Object.entries(r.blocked ?? {})) {
    if (!r.outputs.some((o) => o.name === name)) written.push(output(name, { ins: [], state: 'blocked', why: by.length ? `dilewati: ${by.join(', ')} gagal` : 'dilewati' }))
  }
  if (r.status === 'failed') for (const name of Object.keys(spec.outputs ?? {})) if (!written.some((x) => x.name === name)) written.push(output(name, { ins: [], state: 'idle', why: 'tidak ditulis' }))

  const rows = [...read, ...made, ...written]
  const times = [...rows.filter((x) => x.state === 'ok').map((x) => x.seconds), ...r.checks.map((c) => c.seconds ?? null)]
  return {
    read, made, written, loose,
    scale: Math.max(1, ...rows.flatMap((x) => [x.out ?? 0, ...(x.ins.length === 1 ? x.ins : [])])),
    seconds: r.seconds,
    outside: Math.max(0, r.seconds - times.reduce<number>((a, t) => a + (t ?? 0), 0)),
    unmeasured: times.some((t) => t == null),
  }
}

/**
 * An older run as a report, so it reads in the same ledger. History keeps row counts, the names of
 * failed checks and skipped outputs; everything it did not keep stays empty.
 */
export function reportOfSummary(s: RunSummary, spec: LedgerSpec = {}): RunReport {
  const steps = new Set((spec.steps ?? []).map((x) => x.id))
  return {
    status: s.status, issues: [], warnings: [], seconds: s.seconds, ref: s.ref, spec_sha256: s.spec_sha256 ?? '', engine_version: s.engine_version ?? '', verify: null,
    nodes: (s.nodes ?? []).filter((n) => !(n.id in s.rows)).map((n) => ({
      id: n.id, kind: !steps.has(n.id) && n.rows_in === 0 ? 'source' : 'step', node: '', rows_in: n.rows_in, rows_out: n.rows_out, columns: 0, seconds: null as unknown as number, note: '', schema_out: [],
    })),
    outputs: Object.entries(s.rows).map(([name, rows]) => ({ name, path: '', format: 'output', rows, columns: 0 })),
    blocked: Object.fromEntries(s.blocked.map((b) => [b, []])),
    checks: s.checks_failed.map((name) => ({ name, kind: String(spec.checks?.[name]?.kind ?? ''), severity: 'error', passed: false, bad_rows: 0, message: '' })),
  }
}
