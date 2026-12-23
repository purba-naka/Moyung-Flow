import { FIELD_LABEL } from './labels'

export type Section = 'sources' | 'steps' | 'checks' | 'outputs' | 'other'
export type Change = 'added' | 'changed' | 'removed' | 'same'
/** One setting of a part. `before` is absent when it was added, `after` when it was removed. */
export type ChangeField = { key: string; label: string; before?: string; after?: string }
/** `raw` holds every setting of the part as it is now, or as it was when it is removed. */
export type SpecItem = { section: Section; name: string; kind: string; change: Change; fields: ChangeField[]; inputs: string[]; raw: Obj }

type Obj = Record<string, unknown>
type Part = { kind: string; inputs: string[]; fields: Map<string, unknown> }

const LABEL: Record<string, string> = {
  ...FIELD_LABEL, inputs: 'dari', input: 'dari', table: 'tabel', aggs: 'hitung', expr: 'rumus', name: 'nama', type: 'tipe',
  file_role: 'peran file', sheet: 'lembar', severity: 'tingkat', load: 'muat', kind: 'jenis', node: 'operasi', values: 'nilai',
}
const SECTIONS = ['sources', 'steps', 'checks', 'outputs'] as const

const isObj = (v: unknown): v is Obj => v != null && typeof v === 'object' && !Array.isArray(v)
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : [])

/** JSON with sorted keys, so the order the keys were written in is not a change. */
function stable(v: unknown): string {
  return JSON.stringify(v, (_, x) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? ''
}

function isAgg(v: unknown): v is { name: string; fn: string; column: string } {
  return isObj(v) && Object.keys(v).length === 3 && [v.name, v.fn, v.column].every((x) => typeof x === 'string')
}

export function fmtValue(v: unknown): string {
  if (typeof v === 'string') return v || '""'
  if (Array.isArray(v)) return v.length ? v.map(fmtValue).join(', ') : '(kosong)'
  if (isAgg(v)) return `${v.name} = ${v.fn}(${v.column})`
  if (isObj(v)) return Object.entries(v).map(([k, x]) => `${k} ${isObj(x) || Array.isArray(x) ? JSON.stringify(x) : String(x)}`).join(', ') || '(kosong)'
  return String(v)
}

function partOf(section: Section, raw: unknown): Part {
  if (!isObj(raw) || section === 'other') return { kind: '', inputs: [], fields: new Map([['isi', raw]]) }
  if (section === 'steps') {
    const { id: _id, node, config, ...rest } = raw
    const fields = new Map<string, unknown>(Object.entries(rest))
    if (isObj(config)) for (const [k, v] of Object.entries(config)) fields.set(fields.has(k) ? `config.${k}` : k, v)
    else if (config !== undefined) fields.set('config', config)
    return { kind: String(node ?? ''), inputs: strs(raw.inputs), fields }
  }
  const { kind, ...rest } = raw
  return {
    kind: String((section === 'outputs' ? raw.format : kind) ?? ''),
    inputs: section === 'checks' ? strs(raw.table) : section === 'outputs' ? strs(raw.input) : [],
    fields: new Map(Object.entries(section === 'outputs' ? raw : rest)),
  }
}

function partsOf(spec: Obj | null): Map<string, { section: Section; name: string; raw: unknown }> {
  const out = new Map<string, { section: Section; name: string; raw: unknown }>()
  const put = (section: Section, name: string, raw: unknown) => out.set(`${section}:${name}`, { section, name, raw })
  if (!spec) return out
  for (const s of SECTIONS) {
    const v = spec[s]
    if (Array.isArray(v)) v.forEach((x, i) => put(s, isObj(x) && typeof x.id === 'string' ? x.id : `#${i + 1}`, x))
    else if (isObj(v)) for (const [name, x] of Object.entries(v)) put(s, name, x)
    else if (v != null) put('other', s, v)
  }
  for (const [k, v] of Object.entries(spec)) if (!(SECTIONS as readonly string[]).includes(k)) put('other', k, v)
  return out
}

/** `by` groups in a group step and orders in a sort; the word must not claim the wrong one. */
const label = (k: string, kind = '') => (k === 'by' && kind !== 'group_by' && kind !== 'aggregate' ? 'menurut' : LABEL[k] ?? k)

function fieldsOf(before: Part | null, after: Part | null): ChangeField[] {
  const keys = [...new Set([...(after?.fields.keys() ?? []), ...(before?.fields.keys() ?? [])])]
  const out: ChangeField[] = []
  if (before && after && before.kind !== after.kind && !before.fields.has('format') && !after.fields.has('format')) {
    out.push({ key: 'kind', label: label('kind'), before: before.kind, after: after.kind })
  }
  for (const k of keys) {
    const b = before?.fields.get(k), a = after?.fields.get(k)
    if (before && after && stable(b) === stable(a)) continue
    let bt = b === undefined ? undefined : fmtValue(b), at = a === undefined ? undefined : fmtValue(a)
    // Different values that read the same (1 and "1") are shown as they are written.
    if (bt !== undefined && bt === at) { bt = JSON.stringify(b); at = JSON.stringify(a) }
    out.push({ key: k, label: label(k, (after ?? before)?.kind), before: bt, after: at })
  }
  return out
}

/**
 * Every part of `after` and what happened to it since `before`; `null` means there is nothing to compare
 * with, so all parts are "added". Removed parts follow the rest of their section. Anything the UI has no
 * word for is still listed, under "other": an approval must never hide a change.
 */
export function compareSpecs(before: Obj | null, after: Obj): SpecItem[] {
  const was = partsOf(before), now = partsOf(after)
  const items: SpecItem[] = []
  for (const key of new Set([...now.keys(), ...was.keys()])) {
    const b = was.get(key), a = now.get(key)
    const { section, name } = (a ?? b)!
    const bp = b ? partOf(section, b.raw) : null, ap = a ? partOf(section, a.raw) : null
    const change: Change = !b ? 'added' : !a ? 'removed' : stable(b.raw) === stable(a.raw) ? 'same' : 'changed'
    items.push({ section, name, change, kind: (ap ?? bp)!.kind, inputs: (ap ?? bp)!.inputs, raw: Object.fromEntries((ap ?? bp)!.fields), fields: change === 'same' ? [] : fieldsOf(bp, ap) })
  }
  const order: Section[] = [...SECTIONS, 'other']
  return items.sort((x, y) => order.indexOf(x.section) - order.indexOf(y.section))
}

export type ChangeGraph = { nodes: (SpecItem & { id: string })[]; edges: { source: string; target: string }[] }

/** The changed parts and the parts right next to them, as a graph. Unchanged checks are left out. */
export function changeGraph(items: SpecItem[]): ChangeGraph {
  const parts = items.filter((i) => i.section !== 'other').map((i) => ({ ...i, id: `${i.section}:${i.name}` }))
  const table = new Map(parts.filter((p) => p.section === 'sources' || p.section === 'steps').map((p) => [p.name, p.id]))
  const edges = parts.flatMap((p) => p.inputs.flatMap((t) => (table.has(t) ? [{ source: table.get(t)!, target: p.id }] : [])))
  const touched = new Set(parts.filter((p) => p.change !== 'same').map((p) => p.id))
  const keep = new Set(touched)
  for (const e of edges) {
    if (touched.has(e.source)) keep.add(e.target)
    if (touched.has(e.target)) keep.add(e.source)
  }
  const nodes = parts.filter((p) => keep.has(p.id) && (p.section !== 'checks' || p.change !== 'same'))
  const shown = new Set(nodes.map((n) => n.id))
  return { nodes, edges: edges.filter((e) => shown.has(e.source) && shown.has(e.target)) }
}

/** Every setting of a part, exactly as written in the spec, for whoever wants the rule itself. */
export function exactRule(i: Pick<SpecItem, 'kind' | 'raw'>): ChangeField[] {
  return Object.entries(i.raw).map(([k, v]) => ({ key: k, label: label(k, i.kind), after: fmtValue(v) }))
}

/** "v3" -> 3; anything else (a drift ref, a run ref) -> null. */
export function versionOf(ref: string | null | undefined): number | null {
  const m = /^v(\d+)$/.exec(ref ?? '')
  return m ? Number(m[1]) : null
}
