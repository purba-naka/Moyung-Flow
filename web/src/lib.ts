import { useCallback, useEffect, useState } from 'react'

/** Load data for `deps`; `reload()` fetches again. A late answer for old deps is dropped. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [tick, setTick] = useState(0)
  const want = `${JSON.stringify(deps)}#${tick}`
  const [state, setState] = useState<{ data?: T; error?: unknown; for?: string }>({})
  useEffect(() => {
    let live = true
    fn().then(
      (data) => live && setState({ data, for: want }),
      (error) => live && setState((s) => ({ data: s.data, error, for: want })),
    )
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  return { data: state.data, error: state.for === want ? state.error : undefined, loading: state.for !== want, reload }
}

export type ToastMsg = { text: string; error?: boolean }
let toastSet: ((s: ToastMsg | null) => void) | null = null
let toastTimer: number | undefined
export function setToastSink(fn: ((s: ToastMsg | null) => void) | null) {
  toastSet = fn
}
/** Info toasts close after `ms`; error toasts stay until dismissed. */
export function toast(text: string, opts: { error?: boolean; ms?: number } = {}) {
  window.clearTimeout(toastTimer)
  toastSet?.({ text, error: opts.error })
  if (!opts.error) toastTimer = window.setTimeout(() => toastSet?.(null), opts.ms ?? 3200)
}
export function toastError(e: unknown) {
  toast(String((e as Error)?.message ?? e), { error: true })
}

/** Run a mutation once at a time; failures become an error toast. Returns true on success. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    if (busy) return false
    setBusy(true)
    try { await fn(); return true } catch (e) { toastError(e); return false } finally { setBusy(false) }
  }, [busy])
  return [busy, run] as const
}

export function useDebounced<T>(value: T, ms = 350) {
  const [v, setV] = useState(value)
  useEffect(() => { const t = window.setTimeout(() => setV(value), ms); return () => window.clearTimeout(t) }, [value, ms])
  return v
}

export function useKey(key: string, fn: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest('input, textarea, select, [contenteditable], [role="dialog"]') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key.toLowerCase() === key) { e.preventDefault(); fn() }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [key, fn, enabled])
}

export function fmtTime(iso?: string) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/** "baru saja", "3 mnt lalu", "2 jam lalu", "kemarin", else the absolute time. */
export function fmtRel(iso: string | undefined, now: number) {
  if (!iso || Number.isNaN(new Date(iso).getTime())) return ''
  const s = Math.round((now - new Date(iso).getTime()) / 1000)
  if (s < 45) return 'baru saja'
  if (s < 3600) return `${Math.round(s / 60)} mnt lalu`
  if (s < 86400) return `${Math.round(s / 3600)} jam lalu`
  if (s < 172800) return 'kemarin'
  return fmtTime(iso)
}

/** Current time, refreshed every `ms` (for relative timestamps). */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(t) }, [ms])
  return now
}

export function fmtNum(n: number | undefined | null) {
  return n == null ? '' : n.toLocaleString('id-ID').replace(/\./g, ' ')
}

export function riskOf(checkpoint: string) {
  if (checkpoint === 'on_rebind_drift' || checkpoint === 'before_load') return 'tinggi'
  if (checkpoint === 'after_spec' || checkpoint === 'after_run') return 'sedang'
  return 'info'
}
