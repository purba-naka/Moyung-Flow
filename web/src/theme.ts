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

export function useTheme(): [Theme, () => void] {
  const theme = useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, read, () => 'dark' as Theme)
  const toggle = useCallback(() => setTheme(read() === 'dark' ? 'light' : 'dark'), [])
  return [theme, toggle]
}
