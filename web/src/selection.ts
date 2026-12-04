import { useSyncExternalStore } from 'react'

export type SelectedNode = { id: string; label: string; kind: string }

/** The node the Copilot talks about. A store, so a node click re-renders only its consumers, not Flow's memoized Copilot element. */
let cur: SelectedNode | null = null
const subs = new Set<() => void>()
export function setCopilotSelection(s: SelectedNode | null) {
  if (cur?.id === s?.id && cur?.label === s?.label && cur?.kind === s?.kind) return
  cur = s
  subs.forEach((f) => f())
}
export const getCopilotSelection = () => cur
export const useCopilotSelection = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => cur)
