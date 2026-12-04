import type { api as Api } from './api'
import { isLite } from './device'
import { KEEP_TABS, keep } from './keepTabs'

/** Lite mode keeps only the current tab mounted. */
export const LITE_KEEP_TABS = 1
/** Tabs to keep mounted: 1 in lite mode. */
keep.max = isLite() ? LITE_KEEP_TABS : KEEP_TABS
import { clearAgentProgress, pushAgentDelta, pushAgentEvent } from './agentProgress'
import { manageStream } from './useStreamLifecycle'

/** Subscribes a job view to its SSE stream (closed in hidden tabs after 60 s, resynced on return). Returns the unsubscribe. */
export function watchJob(api: typeof Api, id: string, known: { current: string | undefined }, reload: () => void): () => void {
  let t: number | undefined
  // The event says what the view token is now: if we already hold it, nothing changed for us.
  const onAny = (ev?: Event) => {
    let token: string | undefined
    try { token = JSON.parse((ev as MessageEvent | undefined)?.data ?? '{}').vtoken } catch { /* no hint */ }
    if (token && token === known.current) return
    window.clearTimeout(t)
    t = window.setTimeout(reload, 50)
  }
  const onAgent = (kind: 'agent_step' | 'agent_text') => (ev: Event) => {
    try { pushAgentEvent(id, kind, JSON.parse((ev as MessageEvent).data ?? '{}')) } catch { /* malformed */ }
  }
  const stop = manageStream(() => api.events(id), (es) => {
    for (const k of ['run_finished', 'approved', 'agent_turn', 'spec_saved', 'job_changed', 'resync']) es.addEventListener(k, onAny)
    es.addEventListener('agent_step', onAgent('agent_step'))
    es.addEventListener('agent_text', onAgent('agent_text'))
    // Live tokens only feed the bubble: no reload hint, never touches `known`.
    es.addEventListener('agent_delta', (ev) => { try { pushAgentDelta(id, JSON.parse((ev as MessageEvent).data ?? '{}')) } catch { /* malformed */ } })
    es.onerror = () => { api.health().catch(() => {}) }
  }, () => { window.clearTimeout(t); t = window.setTimeout(reload, 0) })
  return () => { window.clearTimeout(t); stop(); clearAgentProgress() }
}
