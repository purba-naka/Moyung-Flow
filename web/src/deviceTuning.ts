import { useSyncExternalStore } from 'react'
import { LITE_EVENT, LITE_KEY, isLite, readLiteSetting, type LiteSetting } from './device'

export function setLiteSetting(v: LiteSetting) {
  try { if (v === 'auto') localStorage.removeItem(LITE_KEY); else localStorage.setItem(LITE_KEY, v) } catch { /* private mode */ }
  window.dispatchEvent(new Event(LITE_EVENT))
}

export const useLiteSetting = () => useSyncExternalStore(
  (f) => { window.addEventListener(LITE_EVENT, f); return () => window.removeEventListener(LITE_EVENT, f) },
  readLiteSetting,
)

/** Zoom below which nodes are simplified, and the node count above which only visible elements render. */
export const lodZoom = (lite: boolean) => (lite ? 0.8 : 0.55)
export const virtualizeAbove = (lite: boolean) => (lite ? 60 : 150)

export const useLite = () => useSyncExternalStore(
  (f) => { window.addEventListener(LITE_EVENT, f); return () => window.removeEventListener(LITE_EVENT, f) },
  () => isLite(),
)
