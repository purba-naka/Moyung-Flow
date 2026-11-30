import type { Gate, Job } from './api'

export type Tab = 'flow' | 'discovery' | 'runs' | 'approvals' | 'knowledge' | 'automation' | 'load'
export const TABS: [Tab, string][] = [
  ['flow', 'Alur'], ['discovery', 'Eksplorasi'], ['runs', 'Eksekusi'], ['approvals', 'Persetujuan'],
  ['knowledge', 'Pengetahuan'], ['automation', 'Otomasi'], ['load', 'Muat & ML'],
]

export type JobCtx = { job: Job; gates: Gate[]; reload: () => void }

export type Route = { page: 'projects' } | { page: 'settings' } | { page: 'job'; job: string; tab: Tab }

export function parseHash(): Route {
  const [, a, b] = location.hash.replace(/^#/, '').split('/')
  if (!a) return { page: 'projects' }
  if (a === 'settings') return { page: 'settings' }
  return { page: 'job', job: decodeURIComponent(a), tab: (TABS.some(([t]) => t === b) ? b : 'flow') as Tab }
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
