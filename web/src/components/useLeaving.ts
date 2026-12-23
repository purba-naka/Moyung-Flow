import { useEffect, useState } from 'react'

/** As long as `panel-out` in index.css. */
const LEAVE_MS = 170
/** Someone who asked for less motion, or an environment that draws nothing, gets the end state at once. */
const still = () => typeof matchMedia === 'undefined' || !!matchMedia('(prefers-reduced-motion: reduce)')?.matches

/** True for the short while after `open` became false, so what closes can be drawn on its way out. */
export function useLeaving(open: boolean): boolean {
  const [gone, setGone] = useState(!open)
  if (open && gone) setGone(false)
  useEffect(() => {
    if (open) return
    const t = window.setTimeout(() => setGone(true), LEAVE_MS)
    return () => window.clearTimeout(t)
  }, [open])
  return !open && !gone && !still()
}
