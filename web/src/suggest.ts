import type { Notice } from './api'

const KEY = 'mf-suggestion'

/** A fix proposed by a run warning, carried from the Eksekusi page to the Alur page. */
/** Without `notice` it only asks Alur to open that node (e.g. "Buka node" from a failed run). */
export type StagedSuggestion = { job: string; nodeId: string; notice?: Notice }

export function stageSuggestion(s: StagedSuggestion) {
  sessionStorage.setItem(KEY, JSON.stringify(s))
}

/** The staged fix for this job, if any. Reading does not clear it: call clearSuggestion once it is shown. */
export function peekSuggestion(job: string): StagedSuggestion | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as StagedSuggestion | null
    return s && s.job === job ? s : null
  } catch { return null }
}

export function clearSuggestion() {
  sessionStorage.removeItem(KEY)
}
