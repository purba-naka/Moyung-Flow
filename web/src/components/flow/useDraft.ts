import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type DraftCheck } from '../../api'
import { stable, type SpecShape } from '../../draft'

type Saved = { version: number; spec: SpecShape }
type State = {
  /** The saved version the edits started from. */
  base: number
  past: SpecShape[]
  now: SpecShape | null
  future: SpecShape[]
  /** Saved as a new version; kept on screen until that version is loaded. */
  settling?: boolean
}

const MAX_UNDO = 100
/** Typing in one field is one step back, not one per letter. */
const SAME_EDIT_MS = 1500
const EMPTY: State = { base: 0, past: [], now: null, future: [] }

function restore(key: string): State {
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as { base: number; now: SpecShape } | null
    return kept?.now ? { base: kept.base, past: [], now: kept.now, future: [] } : EMPTY
  } catch { return EMPTY }
}

/**
 * Edits to the pipeline that are not a version yet. They stay in this browser, survive leaving the page,
 * and can be undone one by one until they are saved together or thrown away.
 */
export function useDraft(jobId: string, saved: Saved | undefined) {
  const key = `flow-draft:${jobId}`
  const [state, setState] = useState<State>(() => restore(key))
  const last = useRef<{ tag?: string; at: number }>({ at: 0 })

  const version = saved?.version
  // The version it was saved as has arrived: from here on that is what the page shows.
  if (state.settling && version !== undefined && version !== state.base) setState(EMPTY)
  const active = useMemo(() => !!saved && !!state.now && stable(state.now) !== stable(saved.spec), [saved, state.now])
  const spec = (saved && (state.now ?? saved.spec)) as SpecShape | undefined

  useEffect(() => {
    if (!saved) return
    if (active && !state.settling) localStorage.setItem(key, JSON.stringify({ base: state.base, now: state.now }))
    else localStorage.removeItem(key)
  }, [key, saved, active, state])

  /** `tag` names the field being typed in, so a run of letters is undone together. */
  const set = useCallback((next: SpecShape, tag?: string) => {
    if (!saved) return
    const at = Date.now()
    const same = !!tag && last.current.tag === tag && at - last.current.at < SAME_EDIT_MS
    last.current = { tag, at }
    setState((s) => {
      if (s.settling) return s
      const from = s.now ?? saved.spec
      if (stable(from) === stable(next)) return s
      const fresh = !s.now || stable(s.now) === stable(saved.spec)
      return { base: fresh ? saved.version : s.base, now: next, past: same && s.past.length ? s.past : [...s.past, from].slice(-MAX_UNDO), future: [] }
    })
  }, [saved])
  const undo = useCallback(() => {
    last.current = { at: 0 }
    setState((s) => (s.past.length && s.now ? { ...s, now: s.past.at(-1)!, past: s.past.slice(0, -1), future: [s.now, ...s.future] } : s))
  }, [])
  const redo = useCallback(() => {
    last.current = { at: 0 }
    setState((s) => (s.future.length && s.now ? { ...s, now: s.future[0], past: [...s.past, s.now], future: s.future.slice(1) } : s))
  }, [])
  const discard = useCallback(() => setState(EMPTY), [])
  const settle = useCallback(() => setState((s) => ({ ...s, base: version ?? s.base, past: [], future: [], settling: true })), [version])

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.target as HTMLElement).closest('input, textarea, select, [contenteditable], [role="dialog"]')) return
      const k = e.key.toLowerCase()
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo() }
      else if (k === 'y' || k === 'z') { e.preventDefault(); redo() }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [undo, redo])

  return {
    spec, active, set, undo, redo, discard, settle,
    base: state.base, settling: !!state.settling, canUndo: state.past.length > 0 && !state.settling, canRedo: state.future.length > 0 && !state.settling,
    /** Someone (often the co-pilot) saved another version while this draft was open. */
    stale: active && !state.settling && version !== undefined && version !== state.base,
  }
}
export type Draft = ReturnType<typeof useDraft>

const CHECK_MS = 300

/** The columns of every table and what is still wrong, asked again a moment after the last edit. */
export function useDraftCheck(jobId: string, spec: SpecShape | undefined, on: boolean) {
  const [state, setState] = useState<{ data?: DraftCheck; error?: string; for?: SpecShape }>({})
  useEffect(() => {
    if (!on || !spec) return
    let live = true
    const t = window.setTimeout(() => {
      api.draftCheck(jobId, JSON.stringify(spec)).then(
        (data) => { if (live) setState({ data, for: spec }) },
        (e) => { if (live) setState((s) => ({ ...s, error: (e as Error).message, for: spec })) },
      )
    }, CHECK_MS)
    return () => { live = false; window.clearTimeout(t) }
  }, [jobId, spec, on])
  /** `busy`: the answer on hand is about an earlier state of the draft. */
  return { data: state.data, error: state.error, busy: on && state.for !== spec }
}
