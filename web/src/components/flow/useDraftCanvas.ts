import { useCallback, useMemo, useState } from 'react'
import type { FlowGraph, NodeStat, RunReport } from '../../api'
import { compareDraft, draftReport, recipes, specGraph, stepOf, type DraftMarks, type SpecShape } from '../../draft'
import type { DraftLook } from '../../flowLayout'
import { plainIssue, todoOf } from '../../operations'
import { plain, summarizeChanges } from '../../plainSpec'
import { compareSpecs } from '../../specChanges'
import type { Preview } from './DataDock'
import { useDraft, useDraftCheck } from './useDraft'

export type Loaded = { graph: FlowGraph; report: RunReport | null; version: number; spec: SpecShape }
/** A saved version nobody approved yet, against the one that was. */
export type Review = { marks: DraftMarks; words: Map<string, string> }
export type NodeProblem = { text: string; detail?: string }

const NO_MARKS: DraftMarks = { changed: new Map(), tables: new Set() }
const PREFIX: Record<string, string> = { steps: 'step', sources: 'src', checks: 'check', outputs: 'out' }
const VERB = { added: 'Baru', changed: 'Diubah', removed: 'Dihapus', same: '' }
const MAX_NOTE = 480

/** Everything the canvas shows while there is a draft: its graph, what changed, what is missing, and rows to look at. */
export function useDraftCanvas(jobId: string, loaded: Loaded | undefined, wantColumns: boolean, waiting?: Review) {
  const draft = useDraft(jobId, loaded)
  const { spec } = draft
  const drafting = draft.active || draft.settling
  const review = drafting ? undefined : waiting
  const check = useDraftCheck(jobId, spec, drafting || wantColumns || !!review)
  const columns = useMemo(() => check.data?.columns ?? {}, [check.data])

  const graph = useMemo(() => (drafting && spec ? specGraph(spec) : loaded?.graph), [drafting, spec, loaded?.graph])
  const marks = useMemo(() => (drafting && spec && loaded ? compareDraft(loaded.spec, spec) : review?.marks ?? NO_MARKS), [drafting, spec, loaded, review])
  const recipe = useMemo(() => (spec ? recipes(spec) : new Map<string, string>()), [spec])

  const problems = useMemo(() => {
    const found = new Map<string, NodeProblem>()
    if (!drafting || !spec) return found
    const known = new Set(graph?.nodes.map((n) => n.id))
    for (const st of spec.steps ?? []) { const text = todoOf(st); if (text) found.set(`step:${st.id}`, { text }) }
    for (const { where, message } of check.data?.issues ?? []) {
      const [part, name] = where.split('.')
      const id = PREFIX[part] ? `${PREFIX[part]}:${name}` : part
      if (!found.has(id) && (known.has(id) || !PREFIX[part])) found.set(id, plainIssue(message))
    }
    if (check.error) found.set('server', { text: 'Draf belum bisa diperiksa', detail: check.error })
    return found
  }, [drafting, spec, graph, check.data, check.error])

  /* Row counts the previews reported, kept by what the rows depend on: undoing an edit brings its numbers back. */
  const [stats, setStats] = useState<Record<string, NodeStat>>({})
  const onStats = useCallback((from: SpecShape, nodes: NodeStat[]) => {
    const r = recipes(from)
    setStats((s) => ({ ...s, ...Object.fromEntries(nodes.flatMap((n) => (r.has(n.id) ? [[r.get(n.id)!, n]] : []))) }))
  }, [])
  const lastRun = loaded?.report ?? null
  const report = useMemo(() => {
    if (!drafting && !review) return lastRun
    return draftReport(lastRun, marks, [...marks.tables].flatMap((t) => { const n = stats[recipe.get(t) ?? '']; return n ? [{ ...n, id: t }] : [] }))
  }, [drafting, review, lastRun, marks, stats, recipe])

  const look = useMemo<DraftLook | undefined>(() => (drafting || review ? { marks, problems, columns, words: review?.words } : undefined), [drafting, review, marks, problems, columns])
  const preview = useMemo<Preview>(() => {
    const ran = new Set(lastRun?.nodes.map((n) => n.id))
    return {
      spec: spec ?? {}, columns, onStats,
      recipe: (t) => (marks.tables.has(t) || !ran.has(t) ? recipe.get(t) : undefined),
      changed: (id) => marks.changed.has(id),
      problem: (table, node) => {
        for (const todo = [table], seen = new Set<string>(); todo.length;) {
          const t = todo.shift()!
          if (seen.has(t)) continue
          seen.add(t)
          const p = problems.get(`step:${t}`) ?? problems.get(`src:${t}`)
          if (p) return t === node ? `${p.text}. Setelah itu barisnya tampil di sini.` : `Lengkapi dulu ${t}: ${p.text.charAt(0).toLowerCase()}${p.text.slice(1)}.`
          todo.push(...(stepOf(spec ?? {}, t)?.inputs ?? []))
        }
      },
    }
  }, [spec, columns, onStats, marks, recipe, problems, lastRun])

  const changes = useMemo(() => {
    if (!drafting || !spec || !loaded) return []
    const all = compareSpecs(loaded.version ? loaded.spec : null, spec).filter((c) => c.change !== 'same')
    // A table that only reads from somewhere else now follows from the real edit.
    const own = all.filter((c) => c.change !== 'changed' || c.fields.some((f) => f.key !== 'inputs' && f.key !== 'input'))
    return own.length ? own : all
  }, [drafting, spec, loaded])

  return {
    draft, spec, drafting, graph, report, look, problems, columns, preview,
    checked: !!check.data?.ok && !check.busy,
    summary: summarizeChanges(changes, true),
    note: () => changes.map((c) => `${VERB[c.change]}: ${plain(c)}`).join('. ').slice(0, MAX_NOTE),
  }
}
