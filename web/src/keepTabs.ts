import type { Tab } from './route'

/** Most recently visited tabs that stay mounted (hidden, effects paused) so coming back is instant. */
export const KEEP_TABS = 3

/** Visited tabs of one job, oldest first, never more than KEEP_TABS and always including the current one. A new job id starts over. */
export function nextKept(prev: { id: string; tabs: Tab[] }, id: string, tab: Tab) {
  if (prev.id !== id) return { id, tabs: [tab] }
  if (prev.tabs.includes(tab)) return prev
  const tabs = [...prev.tabs, tab]
  while (tabs.length > KEEP_TABS) tabs.shift()
  return { id, tabs }
}

