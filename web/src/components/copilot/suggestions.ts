import type { Notice, RunReport } from '../../api'
import { COPILOT_TEXT as T } from '../../labels'
import { fmtNum } from '../../lib'
import { describeNotice } from '../../runModel'

export type SuggestionKind = 'node' | 'fix' | 'warning' | 'lost' | 'explain' | 'build' | 'files' | 'check'
export type Suggestion = { id: string; kind: SuggestionKind; title: string; prompt: string }

export type SuggestionInput = {
  /** The project has a saved spec. */
  hasSpec: boolean
  files: number
  report: RunReport | null
  /** The last run's warnings, already normalised (runModel.normalizeNotices). */
  notices: Notice[]
  /** Columns of the sources that reached no output (report.verify.lost). */
  lost: string[]
  selectedNode?: { id: string; label: string } | null
}

/** Cards on the empty state; more would push the composer off small screens. */
export const MAX_SUGGESTIONS = 5

const sentence = (n: Notice) => describeNotice(n).title

/** A short card title for a warning that has a fix; none for the rest (the fix-all card covers them). */
function warningCard(n: Notice, i: number): Suggestion | null {
  const p = n.params
  if (n.code === 'output_total_label') {
    return { id: `warn-${i}`, kind: 'warning', title: T.dropTotals(fmtNum(Number(p.rows)), n.node), prompt: T.dropTotalsPrompt(n.node, String(p.column), fmtNum(Number(p.rows))) }
  }
  if (n.code === 'source_rows_unread') {
    return { id: `warn-${i}`, kind: 'warning', title: T.readBelow(fmtNum(Number(p.unread_rows)), n.node), prompt: T.readBelowPrompt(n.node, fmtNum(Number(p.unread_rows))) }
  }
  return null
}

/**
 * Which prompts to offer, from what the project actually has: a selected node, the warnings and
 * lost columns of the last run, or an empty pipeline. Pure: same input, same cards.
 */
export function pickSuggestions(i: SuggestionInput): Suggestion[] {
  const out: Suggestion[] = []
  if (i.selectedNode && i.hasSpec) {
    out.push({ id: 'node', kind: 'node', title: T.explainNode(i.selectedNode.label), prompt: T.explainNodePrompt(i.selectedNode.label) })
  }
  if (!i.hasSpec) {
    if (i.files > 0) {
      out.push({ id: 'build', kind: 'build', title: T.buildFromFiles, prompt: T.buildFromFilesPrompt })
      out.push({ id: 'files', kind: 'files', title: T.explainFiles, prompt: T.explainFilesPrompt })
    } else {
      out.push({ id: 'start', kind: 'files', title: T.whatToUpload, prompt: T.whatToUploadPrompt })
    }
    return out.slice(0, MAX_SUGGESTIONS)
  }

  const n = i.notices.length
  if (i.report && n > 0) {
    out.push({ id: 'fix-all', kind: 'fix', title: T.fixWarnings(n), prompt: T.fixWarningsPrompt(n, i.notices.map(sentence)) })
  }
  const perWarning = i.notices.map(warningCard).filter((x): x is Suggestion => x !== null)
  const lost = i.lost.length
    ? [{ id: 'lost', kind: 'lost' as const, title: T.whyLost(fmtNum(i.lost.length)), prompt: T.whyLostPrompt(fmtNum(i.lost.length), i.lost.slice(0, 5)) }]
    : []
  const explain: Suggestion = { id: 'explain', kind: 'explain', title: T.explainPipeline, prompt: T.explainPipelinePrompt }
  const rest = [...out, ...perWarning, ...lost]
  if (!i.report) {
    rest.push({ id: 'validate', kind: 'check', title: T.checkBeforeRun, prompt: T.checkBeforeRunPrompt })
    if (i.files > 0) rest.push({ id: 'files', kind: 'files', title: T.explainFiles, prompt: T.explainFilesPrompt })
  }
  return [...rest.slice(0, MAX_SUGGESTIONS - 1), explain]
}
