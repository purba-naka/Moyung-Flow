import type { Metrics } from './api'

/** GET /api/metrics; null when the server runs without MOYUNG_FLOW_METRICS=1 (404) or answers something else. */
export async function fetchMetrics(): Promise<Metrics | null> {
  try {
    const r = await fetch('/api/metrics')
    if (!r.ok) return null
    const m = (await r.json()) as Metrics | null
    return m && Array.isArray(m.endpoints) ? m : null
  } catch { return null }
}
