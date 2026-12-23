import type { FlowGraph, FlowNode, NodeStat, RunReport } from './api'

/*
 * Editing a pipeline spec as plain data: every function takes a spec and returns a new one. Names are
 * tables: a source, or the result of a step. Whatever reads a table is kept connected.
 */

type Obj = Record<string, unknown>
export interface Step { id: string; node: string; inputs: string[]; config: Obj }
export type SpecShape = {
  sources?: Record<string, Obj>; steps?: Step[]; outputs?: Record<string, Obj>; checks?: Record<string, Obj>
  excluded?: Record<string, Obj>; ml?: Obj | null
}
export type Column = { name: string; type: string }
export type Columns = Record<string, Column[]>

const isObj = (v: unknown): v is Obj => v != null && typeof v === 'object' && !Array.isArray(v)
const stepsOf = (s: SpecShape) => s.steps ?? []
const mapValues = <T,>(o: Record<string, T> | undefined, fn: (v: T, k: string) => T) => o && Object.fromEntries(Object.entries(o).map(([k, v]) => [k, fn(v, k)]))
const without = <T,>(o: Record<string, T> | undefined, key: string) => o && Object.fromEntries(Object.entries(o).filter(([k]) => k !== key))

/** JSON with sorted keys, so key order is not a difference. */
export const stable = (v: unknown): string =>
  JSON.stringify(v, (_, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? ''

export const tablesOf = (s: SpecShape) => [...Object.keys(s.sources ?? {}), ...stepsOf(s).map((x) => x.id)]
export const stepOf = (s: SpecShape, id: string) => stepsOf(s).find((x) => x.id === id)

/** `wanted` as a valid name nothing in the spec uses yet (letter case is ignored, as moyung does). */
export function freeName(s: SpecShape, wanted: string, self?: string): string {
  const used = new Set([...tablesOf(s), ...Object.keys(s.outputs ?? {})].filter((n) => n !== self).map((n) => n.toLowerCase()))
  const clean = (wanted.trim().replace(/[^A-Za-z0-9_]+/g, '_').replace(/_+$/, '') || 'tabel').replace(/^(?=[0-9]|_+)/, 't_').replace(/__+/g, '_').slice(0, 58)
  let name = clean
  for (let i = 2; used.has(name.toLowerCase()); i++) name = `${clean}_${i}`
  return name
}

/** The first source a table comes from: new steps are named after it. */
function rootOf(s: SpecShape, table: string): string {
  let at = table
  for (let i = 0; i <= stepsOf(s).length; i++) { const st = stepOf(s, at); if (!st?.inputs.length) break; at = st.inputs[0] }
  return at
}

/** What reads a table, checks aside. */
export function readersOf(s: SpecShape, table: string): string[] {
  return [
    ...stepsOf(s).filter((x) => x.inputs.includes(table)).map((x) => x.id),
    ...Object.entries(s.outputs ?? {}).filter(([, o]) => o.input === table).map(([n]) => n),
    ...(s.ml?.input === table ? ['ml'] : []),
  ]
}

/** The table and everything built from it: none of these can feed it. */
export function downstreamOf(s: SpecShape, table: string): Set<string> {
  const seen = new Set([table])
  for (let grew = true; grew;) {
    grew = false
    for (const x of stepsOf(s)) if (!seen.has(x.id) && x.inputs.some((i) => seen.has(i))) { seen.add(x.id); grew = true }
  }
  return seen
}

/** Steps in an order where each one comes after what it reads; otherwise their order stays. */
function ordered(s: SpecShape): SpecShape {
  const left = [...stepsOf(s)], ids = new Set(left.map((x) => x.id)), out: Step[] = []
  while (left.length) {
    const i = left.findIndex((x) => x.inputs.every((t) => !ids.has(t) || out.some((o) => o.id === t)))
    out.push(...left.splice(Math.max(i, 0), 1))
  }
  return { ...s, steps: out }
}

/** Everything that reads `from` reads `to` instead. Checks stay where they are. */
function repoint(s: SpecShape, from: string, to: string, except?: string): SpecShape {
  return {
    ...s,
    steps: stepsOf(s).map((x) => (x.id !== except && x.inputs.includes(from) ? { ...x, inputs: x.inputs.map((i) => (i === from ? to : i)) } : x)),
    outputs: mapValues(s.outputs, (o) => (o.input === from ? { ...o, input: to } : o)),
    ...(s.ml?.input === from ? { ml: { ...s.ml, input: to } } : {}),
  }
}

/** A new step reading `after`. `between`: what read that table now reads the step; otherwise it starts a branch. */
export function addStep(s: SpecShape, after: string, node: string, suffix: string, config: Obj, between: boolean): { spec: SpecShape; id: string } {
  const id = freeName(s, `${rootOf(s, after)}_${suffix}`)
  const base = between ? repoint(s, after, id) : s
  const steps = [...stepsOf(base)]
  steps.splice(steps.findIndex((x) => x.id === after) + 1, 0, { id, node, inputs: [after], config })
  return { spec: ordered({ ...base, steps }), id }
}

export function duplicateStep(s: SpecShape, id: string): { spec: SpecShape; id: string } {
  const copy = freeName(s, id)
  return { spec: { ...s, steps: stepsOf(s).flatMap((x) => (x.id === id ? [x, { ...x, id: copy }] : [x])) }, id: copy }
}

export function setStep(s: SpecShape, step: Step): SpecShape {
  return ordered({ ...s, steps: stepsOf(s).map((x) => (x.id === step.id ? step : x)) })
}

/** The tables a check names, renamed; used when a step gets another name or goes away. */
function renameInCheck(c: Obj, from: string, to: string): Obj {
  const side = (v: unknown) => (isObj(v) && v.table === from ? { ...v, table: to } : v)
  return {
    ...c, ...(c.table === from && { table: to }), ...(c.ref_table === from && { ref_table: to }),
    ...(c.left !== undefined && { left: side(c.left) }), ...(c.right !== undefined && { right: side(c.right) }),
  }
}
const checkReads = (c: Obj, table: string) => stable(renameInCheck(c, table, '')) !== stable(c)
const checkColumns = (c: Obj): string[] =>
  [c.column, c.columns, c.ref_column, ...[c.left, c.right].flatMap((x) => (isObj(x) ? [x.column] : []))].flat().filter((x): x is string => typeof x === 'string')

/** Takes a step out; what read it now reads what the step read. A check on it moves along when the table before
 *  still has its columns, and is dropped (and named) when it cannot. */
export function removeStep(s: SpecShape, id: string, columns: Columns): { spec: SpecShape; dropped: string[] } {
  const to = stepOf(s, id)?.inputs[0]
  if (!to) return { spec: s, dropped: [] }
  const have = new Set(columns[to]?.map((c) => c.name) ?? [])
  const dropped: string[] = []
  const checks = s.checks && Object.fromEntries(Object.entries(s.checks).flatMap(([name, c]) => {
    if (!checkReads(c, id)) return [[name, c]]
    if (checkColumns(c).every((x) => have.has(x))) return [[name, renameInCheck(c, id, to)]]
    dropped.push(name)
    return []
  }))
  const next = repoint(s, id, to)
  return { spec: { ...next, steps: stepsOf(next).filter((x) => x.id !== id), ...(checks && { checks }) }, dropped }
}

export function renameStep(s: SpecShape, from: string, to: string): SpecShape {
  const next = repoint(s, from, to)
  return { ...next, steps: stepsOf(next).map((x) => (x.id === from ? { ...x, id: to } : x)), ...(s.checks && { checks: mapValues(s.checks, (c) => renameInCheck(c, from, to)) }) }
}

export function addOutput(s: SpecShape, table: string): { spec: SpecShape; name: string } {
  const name = freeName(s, `${table}_hasil`)
  return { spec: { ...s, outputs: { ...s.outputs, [name]: { input: table, format: 'parquet' } } }, name }
}
export const setOutput = (s: SpecShape, name: string, value: Obj): SpecShape => ({ ...s, outputs: { ...s.outputs, [name]: value } })
export const removeOutput = (s: SpecShape, name: string): SpecShape => ({ ...s, outputs: without(s.outputs, name) })
export const renameOutput = (s: SpecShape, from: string, to: string): SpecShape =>
  ({ ...s, outputs: Object.fromEntries(Object.entries(s.outputs ?? {}).map(([k, v]) => [k === from ? to : k, v])) })

export function addSource(s: SpecShape, wanted: string, source: Obj): { spec: SpecShape; name: string } {
  const name = freeName(s, wanted)
  return { spec: { ...s, sources: { ...s.sources, [name]: source } }, name }
}
/** Only for a source nothing reads; its checks and exclusions go with it. */
export const removeSource = (s: SpecShape, name: string): SpecShape => ({
  ...s, sources: without(s.sources, name), ...(s.excluded && { excluded: without(s.excluded, name) }),
  ...(s.checks && { checks: Object.fromEntries(Object.entries(s.checks).filter(([, c]) => !checkReads(c, name))) }),
})

/** A patch as `PATCH /spec` takes it (steps, sources, outputs), applied here instead. */
export function applyPatch(s: SpecShape, patch: Obj): SpecShape {
  let next = { ...s }
  for (const key of ['sources', 'outputs'] as const) if (isObj(patch[key])) next = { ...next, [key]: { ...next[key], ...(patch[key] as Record<string, Obj>) } }
  for (const st of (patch.steps as Step[] | undefined) ?? []) next = stepOf(next, st.id) ? setStep(next, st) : ordered({ ...next, steps: [...stepsOf(next), st] })
  return next
}

/* ---------- drawing it ---------- */

/** The same nodes and edges the server derives from a saved spec (graph.py), so a draft is drawn at once. */
export function specGraph(s: SpecShape): FlowGraph {
  const nodes: FlowNode[] = [], edges: FlowGraph['edges'] = []
  const node = new Map<string, string>()
  const link = (table: unknown, target: string) => {
    const source = typeof table === 'string' ? node.get(table) : undefined
    if (source) edges.push({ id: `e${edges.length}`, source, target, table: table as string })
  }
  for (const [name, data] of Object.entries(s.sources ?? {})) {
    node.set(name, `src:${name}`)
    nodes.push({ id: `src:${name}`, zone: 'ingest', kind: 'source', label: name, data })
  }
  for (const st of stepsOf(s)) {
    node.set(st.id, `step:${st.id}`)
    nodes.push({ id: `step:${st.id}`, zone: 'transform', kind: st.node, label: st.id, data: st.config })
    st.inputs.forEach((t) => link(t, `step:${st.id}`))
  }
  for (const [name, c] of Object.entries(s.checks ?? {})) {
    nodes.push({ id: `check:${name}`, zone: 'quality', kind: 'check', label: name, data: c })
    for (const t of [c.table, c.ref_table, ...[c.left, c.right].map((x) => (isObj(x) ? x.table : undefined))]) link(t, `check:${name}`)
  }
  if (s.ml) {
    nodes.push({ id: 'ml', zone: 'ml', kind: 'ml', label: 'ml', data: s.ml })
    link(s.ml.input, 'ml')
  }
  for (const [name, { load, ...data }] of Object.entries(s.outputs ?? {})) {
    nodes.push({ id: `out:${name}`, zone: 'output', kind: 'output', label: name, data })
    link(data.input, `out:${name}`)
    if (!isObj(load)) continue
    nodes.push({ id: `load:${name}`, zone: 'load', kind: 'load', label: String(load.table), data: load })
    edges.push({ id: `e${edges.length}`, source: `out:${name}`, target: `load:${name}`, table: name })
  }
  return { nodes, edges }
}

/** Table -> everything its rows depend on, as one short text. Two equal ones give the same rows from the same files. */
export function recipes(s: SpecShape): Map<string, string> {
  const out = new Map<string, string>()
  for (const [name, src] of Object.entries(s.sources ?? {})) out.set(name, hash(stable(src)))
  for (const st of stepsOf(s)) out.set(st.id, hash(stable([st.node, st.config, st.inputs.map((i) => out.get(i) ?? i)])))
  return out
}
function hash(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677) }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

export type DraftMarks = {
  /** Node id -> 'own' when it was edited, 'below' when only something before it was. */
  changed: Map<string, 'own' | 'below'>
  /** Tables whose rows are not the ones of the last run. */
  tables: Set<string>
}

export function compareDraft(saved: SpecShape, now: SpecShape): DraftMarks {
  const was = recipes(saved), is = recipes(now)
  const tables = new Set([...is].filter(([t, r]) => was.get(t) !== r).map(([t]) => t))
  const changed: DraftMarks['changed'] = new Map()
  const mark = (id: string, own: boolean, below: boolean) => { if (own || below) changed.set(id, own ? 'own' : 'below') }
  for (const [n, v] of Object.entries(now.sources ?? {})) mark(`src:${n}`, stable(v) !== stable(saved.sources?.[n]), false)
  // Reading from another table is not an edit of the thing itself: a step put in front of it does that.
  const own = (v: Obj | Step | undefined) => v && stable({ ...v, inputs: 0, input: 0 })
  for (const st of stepsOf(now)) mark(`step:${st.id}`, own(st) !== own(stepOf(saved, st.id)), tables.has(st.id))
  for (const [n, o] of Object.entries(now.outputs ?? {})) mark(`out:${n}`, own(o) !== own(saved.outputs?.[n]), o.input !== saved.outputs?.[n]?.input || tables.has(String(o.input)))
  for (const [n, c] of Object.entries(now.checks ?? {})) mark(`check:${n}`, stable(c) !== stable(saved.checks?.[n]), [...tables].some((t) => checkReads(c, t)))
  if (now.ml) mark('ml', stable(now.ml) !== stable(saved.ml), tables.has(String(now.ml.input)))
  return { changed, tables }
}

const NOTHING_RUN: RunReport = {
  status: 'ok', issues: [], warnings: [], nodes: [], outputs: [], seconds: 0, checks: [], ref: null, spec_sha256: '', engine_version: '', blocked: {}, verify: null,
}

/** The last run without what the draft made untrue, plus the row counts its previews reported. */
export function draftReport(report: RunReport | null, marks: DraftMarks, previewed: NodeStat[]): RunReport | null {
  if (!report && !previewed.length) return null
  const base = report ?? NOTHING_RUN
  const old = (kind: string) => (x: { name: string }) => !marks.changed.has(`${kind}:${x.name}`)
  return {
    ...base,
    nodes: [...base.nodes.filter((n) => !marks.tables.has(n.id)), ...previewed],
    outputs: base.outputs.filter(old('out')),
    checks: base.checks.filter(old('check')),
    blocked: Object.fromEntries(Object.entries(base.blocked).filter(([n]) => !marks.changed.has(`out:${n}`))),
  }
}
