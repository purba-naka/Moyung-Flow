import { useCallback, useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light'
const KEY = 'mf-theme'
const listeners = new Set<() => void>()

function read(): Theme {
  const v = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
  if (v === 'light' || v === 'dark') return v
  return typeof matchMedia !== 'undefined' && matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function applyTheme(t: Theme = read()) {
  document.documentElement.dataset.theme = t
}

export function setTheme(t: Theme) {
  const root = document.documentElement
  root.classList.add('theme-anim')
  localStorage.setItem(KEY, t)
  applyTheme(t)
  window.setTimeout(() => root.classList.remove('theme-anim'), 300)
  listeners.forEach((l) => l())
}

/** Global display density (independent of the pipeline node detail control). */
export type Density = 'compact' | 'standard' | 'comfortable'
const DKEY = 'mf-density'
const dListeners = new Set<() => void>()

function readDensity(): Density {
  const v = typeof localStorage !== 'undefined' ? localStorage.getItem(DKEY) : null
  return v === 'compact' || v === 'comfortable' ? v : 'standard'
}

export function applyDensity(d: Density = readDensity()) {
  if (d === 'standard') delete document.documentElement.dataset.density
  else document.documentElement.dataset.density = d
}

export function setDensity(d: Density) {
  localStorage.setItem(DKEY, d)
  applyDensity(d)
  dListeners.forEach((l) => l())
}

export function useDensity(): [Density, (d: Density) => void] {
  const d = useSyncExternalStore((l) => { dListeners.add(l); return () => dListeners.delete(l) }, readDensity, () => 'standard' as Density)
  return [d, setDensity]
}

export function useTheme(): [Theme, () => void] {
  const theme = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, read, () => 'dark' as Theme)
  const toggle = useCallback(() => setTheme(read() === 'dark' ? 'light' : 'dark'), [])
  return [theme, toggle]
}
