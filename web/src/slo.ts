import budgets from '../../src/moyung_flow/perf_budgets.json'
import type { Metrics } from './api'

export const SLO = budgets.slo as Record<string, { thresholdMs?: number; objective: number }>
export const SYMPTOMS = budgets.symptoms
/** Min samples before a percentile can raise a banner (one slow call out of three is noise). */
export const MIN_SAMPLES = 5

export interface SloWarning { key: string; text: string }

/** Compare live p95 numbers with perf_budgets.json: endpoint p95 > symptoms.endpointP95Ms, LLM p95 > llmP95Ms, run duration > run_pipeline. */
export function sloWarnings(m: Metrics): SloWarning[] {
  const out: SloWarning[] = []
  for (const e of m.endpoints) {
    if (e.count >= MIN_SAMPLES && e.p95_ms != null && e.p95_ms > SYMPTOMS.endpointP95Ms) out.push({ key: e.endpoint, text: `${e.endpoint}: p95 ${Math.round(e.p95_ms)} ms melewati batas ${SYMPTOMS.endpointP95Ms} ms` })
  }
  if (m.llm.calls >= MIN_SAMPLES && m.llm.p95_s != null && m.llm.p95_s * 1000 > SYMPTOMS.llmP95Ms) out.push({ key: 'llm', text: `LLM: p95 ${m.llm.p95_s.toFixed(1)} d melewati batas ${SYMPTOMS.llmP95Ms / 1000} d` })
  const lim = (SLO.run_pipeline.thresholdMs ?? 0) / 1000
  const slow = m.runs.filter((r) => r.seconds > lim).length
  if (slow > 0) out.push({ key: 'runs', text: `${slow} run melewati ${lim} d` })
  return out
}
