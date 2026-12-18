import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, connectivity } from './api'

/** A true/false the user chose, remembered per browser. `undefined` until they choose, so a page can have its own default. */
export function useStoredFlag(key: string): [boolean | undefined, (v: boolean) => void] {
  const k = `mf-flag:${key}`
  const [v, setV] = useState<boolean | undefined>(() => {
    const raw = localStorage.getItem(k)
    return raw == null ? undefined : raw === '1'
  })
  const set = useCallback((next: boolean) => { localStorage.setItem(k, next ? '1' : '0'); setV(next) }, [k])
  return [v, set]
}

/** A number the user chose (a panel width), remembered per browser. */
export function useStoredNumber(key: string, initial: number): [number, (v: number) => void] {
  const k = `mf-num:${key}`
  const [v, setV] = useState(() => {
    const n = Number(localStorage.getItem(k))
    return Number.isFinite(n) && n > 0 ? n : initial
  })
  const set = useCallback((next: number) => { localStorage.setItem(k, String(next)); setV(next) }, [k])
  return [v, set]
}

function sameJson(a: unknown, b: unknown) {
  try { return a === b || JSON.stringify(a) === JSON.stringify(b) } catch { return false }
}

/**
 * Load data for `deps`; `reload()` fetches again. A late answer for old deps is dropped.
 * Stale-while-revalidate: answers are kept per deps key, so coming back to a loaded key shows
 * its data at once (`refreshing` is true while it is re-fetched) instead of a skeleton.
 */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [tick, setTick] = useState(0)
  const key = JSON.stringify(deps)
  const want = `${key}#${tick}`
  const [state, setState] = useState<{ data?: T; error?: unknown; for?: string }>({})
  const [seen] = useState(() => new Map<string, T>())
  useEffect(() => {
    let live = true
    fn().then(
      (fresh) => {
        // Same answer as before: keep the old object, so memoized consumers (layout, canvas nodes) see no change.
        const prev = seen.get(key)
        const data = prev !== undefined && sameJson(prev, fresh) ? prev : fresh
        seen.set(key, data)
        if (live) setState({ data, for: want })
      },
      (error) => live && setState((s) => ({ data: s.data, error, for: want })),
    )
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want])
  const reload = useCallback(() => setTick((t) => t + 1), [])
  const settled = state.for === want
  const cached = seen.has(key)
  return {
    data: !settled && cached ? seen.get(key) : state.data,
    error: settled ? state.error : undefined,
    loading: !settled && !cached,
    refreshing: !settled && cached,
    reload,
  }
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
  const inFlight = useRef(false)
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    if (inFlight.current) return false
    inFlight.current = true
    setBusy(true)
    try { await fn(); return true } catch (e) { toastError(e); return false } finally { inFlight.current = false; setBusy(false) }
  }, [])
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

const ID_NUM = new Intl.NumberFormat('id-ID')
const ID_PCT = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
const ID_SEC = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** The one number formatter: Indonesian grouping (1.747), comma decimals. */
export function fmtNum(n: number | undefined | null) {
  return n == null ? '' : ID_NUM.format(n)
}

/** Percentage of a whole given as a fraction in 0..1 or as a ratio of two numbers: fmtPct(5, 163) -> "3,1%". */
export function fmtPct(part: number, whole: number) {
  return whole > 0 ? `${ID_PCT.format((part / whole) * 100)}%` : ''
}

export function fmtDur(s: number) {
  return `${ID_SEC.format(s)} s`
}

export function riskOf(checkpoint: string) {
  if (checkpoint === 'on_rebind_drift' || checkpoint === 'before_load') return 'tinggi'
  if (checkpoint === 'after_spec' || checkpoint === 'after_run') return 'sedang'
  return 'info'
}

/** JobShell provides this so a Run click can show "running" before the server answers. */
export const RunningContext = createContext<(on: boolean) => void>(() => {})

/** The one way to start a run: optimistic "running" at once, undone if the request fails. */
export function useRun(job: { id: string; spec_version: number | null }, reload: () => void, text?: string) {
  const mark = useContext(RunningContext)
  const [busy, act] = useAction()
  const start = useCallback(
    () => act(async () => {
      mark(true)
      try { await api.run(job.id) } catch (e) { mark(false); throw e }
      toast(text ?? `eksekusi v${job.spec_version} dimulai`)
      reload()
    }),
    [act, mark, job.id, job.spec_version, reload, text],
  )
  return [busy, start] as const
}

export function useConnectivityDown() {
  return useSyncExternalStore(connectivity.subscribe, connectivity.isDown)
}

const NARROW = '(max-width: 767px)'

/** Phones and narrow tablets: side columns become drawers over the content instead of squeezing it. */
export function useNarrow() {
  return useSyncExternalStore(
    (cb) => {
      if (typeof matchMedia === 'undefined') return () => {}
      const m = matchMedia(NARROW)
      m.addEventListener?.('change', cb)
      return () => m.removeEventListener?.('change', cb)
    },
    () => typeof matchMedia !== 'undefined' && !!matchMedia(NARROW)?.matches,
    () => false,
  )
}

/** "Penjualan Bulanan 2026" -> "penjualan-bulanan-2026" (same rule the ID field enforces). */
export function suggestId(title: string) {
  return title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}
