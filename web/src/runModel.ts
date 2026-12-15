import type { CheckResult, Notice, NodeStat, RunReport, RunStatus, RunSummary } from './api'
import { NOTICE_TEXT, ROW_CHANGE, RUN_LEVEL_LABEL, SUGGESTION_LABEL } from './labels'
import { fmtNum } from './lib'

/* ---------------- status: three levels ---------------- */

export type RunLevel = 'ok' | 'warn' | 'failed'
export type RunLevelView = { level: RunLevel; label: string }

type LevelInput = { status: RunStatus; warnings: number; lost: number; blocked: number }

/**
 * ok (green) only when nothing needs attention. A run that finished but warns, lost source
 * columns, or held outputs back is yellow and says why; only a failed run is red.
 */
export function runLevel({ status, warnings, lost, blocked }: LevelInput): RunLevelView {
  if (status === 'failed') return { level: 'failed', label: RUN_LEVEL_LABEL.failed }
  const parts: string[] = []
  if (status === 'partial') parts.push(blocked > 0 ? RUN_LEVEL_LABEL.blocked(blocked) : RUN_LEVEL_LABEL.partial)
  if (warnings > 0) parts.push(RUN_LEVEL_LABEL.warnings(warnings))
  else if (lost > 0) parts.push(RUN_LEVEL_LABEL.lost(lost))
  if (!parts.length && lost === 0) return { level: 'ok', label: RUN_LEVEL_LABEL.ok }
  const head = status === 'partial' ? parts.shift()! : RUN_LEVEL_LABEL.ok
  return { level: 'warn', label: [head, ...parts].join(' · ') }
}

export function reportLevel(r: RunReport): RunLevelView {
  return runLevel({ status: r.status, warnings: r.warnings.length, lost: r.verify?.lost.length ?? 0, blocked: Object.keys(r.blocked ?? {}).length })
}

/** History lines of older runs carry no counts: they read as what their status says, nothing more. */
export function summaryLevel(s: RunSummary): RunLevelView {
  return runLevel({ status: s.status, warnings: s.warnings ?? 0, lost: s.lost ?? 0, blocked: s.blocked.length })
}

/* ---------------- warnings with a code ---------------- */

const TOTAL_LABEL_RE = String.raw`(?i)^\s*(?:(?:grand\s+|sub\s*-?\s*)?(?:total|jumlah|rekap)\b|jml(?:\.|\b))|\btotal\s*$`

/** Messages of runs written before notices existed; only the two with a fix are recognised. */
function deriveNotice(text: string): Notice {
  const unread = /^(sources\.([^:]+)): (\d+) more filled row\(s\) lie below the table after (\d+) empty row\(s\)/.exec(text)
  if (unread) {
    const gap = Number(unread[4])
    return {
      code: 'source_rows_unread', where: unread[1], node: unread[2], text,
      params: { unread_rows: Number(unread[3]), blank_gap: gap },
      suggestion: { action: 'set_region_end', params: { end: `until_blank_rows(${gap + 1})` } },
    }
  }
  const total = /^(outputs\.([^:]+)): (\d+) row\(s\) with a total label in '(.*)'; add a drop_rows/.exec(text)
  if (total) {
    return {
      code: 'output_total_label', where: total[1], node: total[2], text,
      params: { rows: Number(total[3]), column: total[4] },
      suggestion: { action: 'add_drop_rows', params: { column: total[4], drop_regex: TOTAL_LABEL_RE } },
    }
  }
  const at = /^((?:sources|outputs|steps|checks)\.([^:]+)): /.exec(text)
  return { code: 'other', where: at?.[1] ?? '', node: at?.[2] ?? '', text, params: {} }
}

/** Every warning of the run as a Notice: the engine's own where it has them, derived or plain otherwise. */
export function normalizeNotices(r: RunReport): Notice[] {
  const given = r.notices ?? []
  const covered = new Set(given.map((n) => n.text))
  return [...given, ...r.warnings.filter((w) => !covered.has(w)).map(deriveNotice)]
}

export function describeNotice(n: Notice): { title: string; impact?: string } {
  const t = NOTICE_TEXT[n.code as keyof typeof NOTICE_TEXT]
  if (!t) return { title: n.text }
  const p = n.params
  return { title: t.title(p as never, fmtNum), impact: (t.impact as (p: Record<string, string | number>, f: typeof fmtNum) => string)(p, fmtNum) }
}

export function suggestionLabel(n: Notice): string | null {
  const s = n.suggestion
  return s ? SUGGESTION_LABEL[s.action](s.params as never) : null
}

/** The canvas node a notice is about, as the flow graph names it. */
export function noticeNodeId(n: Notice): string | null {
  if (!n.node) return null
  if (n.suggestion?.action === 'set_region_end' || n.where.startsWith('sources.')) return `src:${n.node}`
  if (n.suggestion?.action === 'add_drop_rows' || n.where.startsWith('outputs.')) return `out:${n.node}`
  return null
}

type SpecShape = { sources?: Record<string, Record<string, unknown>>; outputs?: Record<string, Record<string, unknown>>; steps?: { id: string }[] }

export type SuggestionPatch = { patch: Record<string, unknown>; note: string; preview: string } | { error: string }

/** The small spec patch that carries out a notice's suggestion, built against the spec as it is now. */
export function buildSuggestionPatch(spec: SpecShape, n: Notice): SuggestionPatch {
  const s = n.suggestion
  if (!s) return { error: 'Peringatan ini tidak punya saran perbaikan.' }
  if (s.action === 'set_region_end') {
    const src = spec.sources?.[n.node]
    if (!src) return { error: `Sumber "${n.node}" tidak ada di spec sekarang.` }
    const next = { ...src, region: { ...(src.region as object), end: String(s.params.end) } }
    return {
      patch: { sources: { [n.node]: next } },
      note: `${s.params.end} pada sumber ${n.node}: baca baris di bawah celah kosong`,
      preview: JSON.stringify({ sources: { [n.node]: { region: { end: s.params.end } } } }, null, 2),
    }
  }
  const out = spec.outputs?.[n.node]
  if (!out) return { error: `Output "${n.node}" tidak ada di spec sekarang.` }
  const input = String(s.params.input || out.input)
  const used = new Set((spec.steps ?? []).map((x) => x.id))
  let id = 'tanpa_total'
  for (let i = 2; used.has(id); i++) id = `tanpa_total_${i}`
  const step = { id, node: 'drop_rows', inputs: [input], config: { column: String(s.params.column), drop_regex: String(s.params.drop_regex) } }
  return {
    patch: { steps: [step], outputs: { [n.node]: { ...out, input: id } } },
    note: `buang baris total sebelum output ${n.node}`,
    preview: JSON.stringify({ steps: [step], outputs: { [n.node]: { input: id } } }, null, 2),
  }
}

/* ---------------- KPI numbers ---------------- */

export function readCoverage(r: RunReport, notices: Notice[]) {
  const read = r.nodes.filter((n) => n.kind === 'source').reduce((a, n) => a + n.rows_out, 0)
  const unread = notices.filter((n) => n.code === 'source_rows_unread').reduce((a, n) => a + Number(n.params.unread_rows ?? 0), 0)
  return { read, detected: read + unread, partial: unread > 0 }
}

export type LostGroup = { node: string; columns: { column: string; nonZero?: number }[] }

/** "rkap.Desain Harian (81 non-zero)" lines grouped by the source they were lost from. */
export function lostByNode(lost: string[]): LostGroup[] {
  const groups = new Map<string, LostGroup>()
  for (const s of lost) {
    const m = /^(.*) \((\d+) non-zero\)$/s.exec(s)
    const label = m ? m[1] : s
    const i = label.indexOf('.')
    const node = i > 0 ? label.slice(0, i) : '—'
    const column = i > 0 ? label.slice(i + 1) : label
    const g = groups.get(node) ?? { node, columns: [] }
    g.columns.push({ column, nonZero: m ? Number(m[2]) : undefined })
    groups.set(node, g)
  }
  return [...groups.values()]
}

/* ---------------- execution table ---------------- */

export type ExecRow = {
  key: string
  name: string
  type: 'source' | 'step' | 'ml' | 'check' | 'output'
  detail: string
  rowsIn: number | null
  rowsOut: number | null
  change: string
  seconds: number | null
  state: 'ok' | 'failed' | 'warned' | 'blocked'
}

/** What a node did to the row count, in words (no percentages: they hide the size of a change). */
export function rowChange(n: NodeStat): string {
  if (n.kind === 'source') return ROW_CHANGE.none
  if (n.rows_in === n.rows_out) return ROW_CHANGE.none
  if (n.node === 'unpivot') {
    const dropped = n.facts?.nulls_dropped
    return `${fmtNum(n.rows_in)} → ${fmtNum(n.rows_out)}${dropped ? ` · ${ROW_CHANGE.emptyCells(fmtNum(dropped))}` : ''}`
  }
  const d = n.rows_out - n.rows_in
  return d < 0 ? ROW_CHANGE.rowsDropped(fmtNum(-d)) : ROW_CHANGE.rowsAdded(fmtNum(d))
}

function checkState(c: CheckResult): ExecRow['state'] {
  return c.passed ? 'ok' : c.severity === 'warn' ? 'warned' : 'failed'
}

/** Everything that ran, in the order the engine runs it: sources and steps, checks, then outputs. */
export function executionRows(r: RunReport): ExecRow[] {
  const rows: ExecRow[] = r.nodes.map((n) => ({
    key: `n:${n.id}`, name: n.id, type: n.kind as ExecRow['type'], detail: n.node,
    rowsIn: n.kind === 'source' ? null : n.rows_in, rowsOut: n.rows_out, change: rowChange(n), seconds: n.seconds, state: 'ok',
  }))
  for (const c of r.checks) {
    rows.push({ key: `c:${c.name}`, name: c.name, type: 'check', detail: c.kind, rowsIn: null, rowsOut: null, change: c.passed ? 'lolos' : c.severity === 'warn' ? 'peringatan' : 'gagal', seconds: c.seconds ?? null, state: checkState(c) })
  }
  for (const o of r.outputs) {
    rows.push({ key: `o:${o.name}`, name: o.name, type: 'output', detail: o.format, rowsIn: null, rowsOut: o.rows, change: ROW_CHANGE.none, seconds: o.seconds ?? null, state: 'ok' })
  }
  for (const name of Object.keys(r.blocked ?? {})) {
    if (!r.outputs.some((o) => o.name === name)) {
      rows.push({ key: `o:${name}`, name, type: 'output', detail: 'dilewati', rowsIn: null, rowsOut: null, change: ROW_CHANGE.none, seconds: null, state: 'blocked' })
    }
  }
  return rows
}

/** Start offsets (sequential), total span, and the time no node accounts for. */
export function waterfall(rows: ExecRow[], total: number) {
  let t = 0
  const starts = rows.map((r) => { const at = t; t += r.seconds ?? 0; return at })
  const sum = t
  const overhead = Math.max(0, total - sum)
  return { starts, sum, overhead, span: Math.max(total, sum, 0.001), unmeasured: rows.some((r) => r.seconds == null && r.state !== 'blocked') }
}

/** 3-6 "nice" ticks covering [0, span]. */
export function ticks(span: number): number[] {
  const raw = span / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= 5) ?? mag * 10
  const out: number[] = []
  for (let t = 0; t <= span + 1e-9; t += step) out.push(Number(t.toFixed(6)))
  return out
}

const WHERE_PREFIX: Record<string, string> = { step: 'step', steps: 'step', source: 'src', sources: 'src', output: 'out', outputs: 'out', check: 'check', checks: 'check' }

/** Canvas node id for a report issue location such as "steps.clean", "checks.x" or "step clean"; null when it names no node. */
export function issueNodeId(where: string): string | null {
  const m = /^(steps?|sources?|outputs?|checks?)[. ]([A-Za-z0-9_-]+)/.exec(where.trim())
  return m ? `${WHERE_PREFIX[m[1]]}:${m[2]}` : null
}

export type RunDiff = {
  seconds: [number, number]
  outputs: { name: string; a: number | null; b: number | null }[]
  newlyFailed: string[]
  resolved: string[]
  blockedA: string[]
  blockedB: string[]
  sameSpec: boolean | null
}

/** Compare an older run (a) with a newer one (b) from history lines only; missing values stay null, never 0. */
export function compareRuns(a: RunSummary, b: RunSummary): RunDiff {
  const names = [...new Set([...Object.keys(a.rows), ...Object.keys(b.rows)])].sort()
  return {
    seconds: [a.seconds, b.seconds],
    outputs: names.map((name) => ({ name, a: a.rows[name] ?? null, b: b.rows[name] ?? null })),
    newlyFailed: b.checks_failed.filter((c) => !a.checks_failed.includes(c)),
    resolved: a.checks_failed.filter((c) => !b.checks_failed.includes(c)),
    blockedA: a.blocked,
    blockedB: b.blocked,
    sameSpec: a.spec_sha256 && b.spec_sha256 ? a.spec_sha256 === b.spec_sha256 : null,
  }
}
