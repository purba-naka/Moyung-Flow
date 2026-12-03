import { fetchMetrics } from './metricsApi'

/** Web vitals and unhandled errors go to /api/_client-log, but only if /api/metrics exists (probed once). */
let started = false
export async function startClientLog() {
  if (started || typeof window === 'undefined') return
  started = true
  let on = false
  try { on = (await fetchMetrics()) !== null } catch { on = false }
  if (!on) return
  const route = () => (location.hash.split('/')[2] ?? location.hash.slice(2)) || 'projects'
  const queue: Record<string, unknown>[] = []
  let timer: number | undefined
  const flush = () => {
    timer = undefined
    if (!queue.length) return
    const body = JSON.stringify(queue.splice(0, 50))
    fetch('/api/_client-log', { method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true }).catch(() => {})
  }
  const send = (ev: Record<string, unknown>) => {
    if (queue.length < 100) queue.push({ route: route(), ...ev })
    timer ??= window.setTimeout(flush, 2000)
  }
  window.addEventListener('error', (e) => send({ kind: 'onerror', message: e.message }))
  window.addEventListener('unhandledrejection', (e) => send({ kind: 'rejection', message: String((e.reason as Error)?.message ?? e.reason) }))
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { window.clearTimeout(timer); flush() } })
  const observe = (type: string, fn: (e: PerformanceEntry) => void) => {
    try { new PerformanceObserver((l) => l.getEntries().forEach(fn)).observe({ type, buffered: true } as PerformanceObserverInit) } catch { /* unsupported */ }
  }
  let lcp = 0, cls = 0, inp = 0
  observe('largest-contentful-paint', (e) => { lcp = e.startTime })
  observe('layout-shift', (e) => { const l = e as PerformanceEntry & { value: number; hadRecentInput: boolean }; if (!l.hadRecentInput) cls += l.value })
  observe('event', (e) => { inp = Math.max(inp, e.duration) })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return
    if (lcp) send({ kind: 'lcp', value: Math.round(lcp) })
    if (inp) send({ kind: 'inp', value: Math.round(inp) })
    if (cls) send({ kind: 'cls', value: cls })
    window.clearTimeout(timer); flush()
  }, { once: true })
}
