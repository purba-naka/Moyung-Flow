import type { Gate, Job } from './api'

export type Tab = 'flow' | 'discovery' | 'runs' | 'approvals' | 'knowledge' | 'automation' | 'load'
export const TABS: [Tab, string][] = [
  ['flow', 'Alur'], ['discovery', 'Eksplorasi'], ['runs', 'Eksekusi'], ['approvals', 'Persetujuan'],
  ['knowledge', 'Pengetahuan'], ['automation', 'Otomasi'], ['load', 'Muat & ML'],
]

/** The same pages in the order of the work, for the rail. */
export const TAB_GROUPS: [string, Tab[]][] = [
  ['Data', ['discovery', 'knowledge']], ['Susun', ['flow']], ['Jalankan', ['runs', 'approvals']], ['Kirim', ['load', 'automation']],
]

export type JobCtx = { job: Job; gates: Gate[]; reload: () => void }

export type Route = { page: 'projects' } | { page: 'settings' } | { page: 'job'; job: string; tab: Tab }

/** A hand-edited or truncated link can hold a broken %-escape; use the raw text then, not a crash. */
function safeDecode(part: string): string {
  try { return decodeURIComponent(part) } catch { return part }
}

export function parseHash(): Route {
  const [, a, b] = location.hash.replace(/^#/, '').split('/')
  if (!a) return { page: 'projects' }
  if (a === 'settings') return { page: 'settings' }
  return { page: 'job', job: safeDecode(a), tab: (TABS.some(([t]) => t === b) ? b : 'flow') as Tab }
}

export function go(job?: string, tab: Tab = 'flow') {
  location.hash = job ? `/${encodeURIComponent(job)}/${tab}` : ''
}

/** Gates moyung would refuse a run on right now. */
export function runBlockers(gates: Gate[]) {
  return gates.filter((g) => g.blocking && g.blocks === 'run')
}

export function countDecisions(j: Job, gates: Gate[]) {
  return j.pending.length + j.run_requests.length + gates.filter((g) => g.blocking).length
}
