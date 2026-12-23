import { PanelLeftClose, PanelRightClose, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import { useNarrow, useStoredFlag, useStoredNumber } from '../lib'
import { useLeaving } from './useLeaving'
import { PanelHeader } from '../ui'
import { SIDE_PX, uiScale } from '../uiStyle'

export type SideBarCtx = { close: () => void }

const MIN_W = 240
const MAX_W = 720
const STEP = 20
/** Room between the sheet and the edge of the window. */
const EDGE = 12
const NOOP = () => {}

/**
 * The one side column of the app, on every page. It can be dragged to any width (or nudged with the
 * arrow keys; double-click resets it) and closed into a narrow rail that brings it back. Width and
 * open/closed are remembered per `id`; until the user chooses, `defaultOpen` and `defaultWidth` apply.
 */
export function SideBar({
  id, label, side = 'left', title, subtitle, count, actions, icon: Icon, railCount, defaultWidth = 'md', defaultOpen = true,
  ariaLabel, className, onLayout, openSignal, open: controlled, onOpenChange, children,
}: {
  id: string
  /** Lowercase noun for buttons and the rail: "daftar file" gives "Tutup daftar file". */
  label: string
  side?: 'left' | 'right'
  /** Without a title there is no header row: put the close control in the content via the render prop. */
  title?: ReactNode
  subtitle?: ReactNode
  count?: ReactNode
  actions?: ReactNode
  icon: LucideIcon
  railCount?: ReactNode
  defaultWidth?: keyof typeof SIDE_PX
  defaultOpen?: boolean
  ariaLabel?: string
  className?: string
  /** Called after the width or the open state changed (the neighbour may need to re-fit). */
  onLayout?: () => void
  /** Bump to reveal the panel (an explicit action needs it, e.g. "Konfigurasi" on a node). */
  openSignal?: number
  /** Controlled: the page decides when it is open. Closed, it takes no room at all (no rail). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode | ((ctx: SideBarCtx) => ReactNode)
}) {
  const narrow = useNarrow()
  const [storedWide, setStoredWide] = useStoredFlag(`side:${id}`)
  // Narrow screens keep their own open state and start closed, so the workspace stays visible.
  const [storedNarrow, setStoredNarrow] = useStoredFlag(`side:${id}:m`)
  const stored = narrow ? storedNarrow : storedWide
  const setStored = controlled === undefined ? (narrow ? setStoredNarrow : setStoredWide) : (onOpenChange ?? NOOP)
  const open = controlled ?? stored ?? (narrow ? false : defaultOpen)
  const lastSignal = useRef(openSignal)
  useEffect(() => {
    if (openSignal === lastSignal.current) return
    lastSignal.current = openSignal
    if (openSignal && !open) { setStored(true); onLayout?.() }
  }, [openSignal, open, setStored, onLayout])
  useEffect(() => {
    if (!narrow || !open) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape' && !(e.target as HTMLElement).closest?.('[role="dialog"]')) setStored(false) }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrow, open])
  const normal = Math.round(SIDE_PX[defaultWidth] * uiScale())
  const [storedWidth, setWidth] = useStoredNumber(`side-w:${id}`, normal)
  const [drag, setDrag] = useState<number | null>(null)
  const width = drag ?? storedWidth
  const dragging = useRef(false)
  const sign = side === 'left' ? 1 : -1

  const maxW = Math.max(MIN_W, Math.min(MAX_W, window.innerWidth - 360))
  const clamp = (v: number) => Math.min(Math.max(MIN_W, Math.round(v)), maxW)
  const resize = (v: number) => { setWidth(clamp(v)); onLayout?.() }
  const toggle = (next: boolean) => { setStored(next); onLayout?.() }

  const onPointerDown = (e: ReactPointerEvent) => {
    e.preventDefault()
    const x0 = e.clientX
    const w0 = width
    dragging.current = true
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture?.(e.pointerId)
    let last = w0
    const move = (ev: PointerEvent) => { last = clamp(w0 + sign * (ev.clientX - x0)); setDrag(last) }
    const up = () => {
      dragging.current = false
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId)
      setDrag(null)
      if (last !== w0) resize(last)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === 'ArrowLeft') resize(width - sign * STEP)
    else if (e.key === 'ArrowRight') resize(width + sign * STEP)
    else if (e.key === 'Home') resize(normal)
  }

  const leaving = useLeaving(open) && controlled !== undefined
  // What it showed is usually gone by the time it closes, so the way out draws the last content again.
  const last = useRef(children)
  useEffect(() => { if (open) last.current = children })
  const shown = leaving ? last.current : children
  if (!open && controlled !== undefined && !leaving) return null
  if (!open && !leaving) {
    return (
      <aside className={cn('flex w-11 flex-none flex-col items-center gap-2 py-3 max-md:w-12', className)} aria-label={`${label} (tertutup)`}>
        <Tip content={`Buka ${label}`} side={side === 'left' ? 'right' : 'left'}>
          <Button variant="ghost" size="icon-md" className="text-t2" aria-label={`Buka ${label}`} onClick={() => toggle(true)}><Icon /></Button>
        </Tip>
        {railCount != null && <span className="tabular-nums text-caption text-t3" aria-hidden>{railCount}</span>}
      </aside>
    )
  }

  const CloseIcon = side === 'left' ? PanelLeftClose : PanelRightClose
  const closeButton = (
    <Button variant="ghost" size="icon-md" className="text-t3" aria-label={`Tutup ${label}`} onClick={() => toggle(false)}><CloseIcon /></Button>
  )
  const body = (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      {typeof shown === 'function' ? shown({ close: () => toggle(false) }) : shown}
    </div>
  )
  if (narrow) {
    // Drawer: a rail keeps its place in the layout; the panel floats over the workspace.
    return (
      <div className={cn('relative flex flex-none flex-col', controlled === undefined && 'w-11 items-center gap-2 py-3 max-md:w-12', className)}>
        <aside
          inert={leaving} aria-hidden={leaving || undefined}
          className={cn('absolute inset-y-0 z-30 flex w-[min(26.25rem,calc(100vw-24px))] flex-col overflow-hidden bg-surface shadow-[var(--shadow-pop)]',
            side === 'left' ? 'page-in left-0 rounded-r-2xl' : ['right-0 rounded-l-2xl', leaving ? 'panel-out' : 'panel-in'])}
          aria-label={ariaLabel ?? label}
        >
          {title != null && <PanelHeader title={title} subtitle={subtitle} count={count} actions={<>{actions}{closeButton}</>} />}
          {body}
        </aside>
      </div>
    )
  }
  // The outer box gives the page its room (and takes it back at once); the sheet itself moves inside it.
  return (
    <div className={cn('relative flex-none', className)} style={{ width: leaving ? 0 : width + EDGE }}>
    <aside
      inert={leaving} aria-hidden={leaving || undefined}
      className={cn('paper absolute top-1 bottom-3 flex flex-col', side === 'left' ? 'left-3' : 'right-3', controlled !== undefined && (leaving ? 'panel-out' : 'panel-in'))}
      style={{ width }}
      aria-label={ariaLabel}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={`Ubah lebar ${label}`}
        aria-valuenow={width}
        aria-valuemin={MIN_W}
        aria-valuemax={maxW}
        tabIndex={0}
        title="Seret untuk mengubah lebar; klik dua kali untuk mengembalikan"
        onPointerDown={onPointerDown}
        onKeyDown={onKeyDown}
        onDoubleClick={() => resize(normal)}
        className={cn(
          'absolute inset-y-0 z-10 w-1.5 cursor-col-resize hover:bg-link/40 focus-visible:bg-link/60 focus-visible:outline-none',
          side === 'left' ? 'right-0' : 'left-0',
        )}
      />
      {title != null && (
        <PanelHeader title={title} subtitle={subtitle} count={count} actions={<>{actions}{closeButton}</>} />
      )}
      {body}
    </aside>
    </div>
  )
}
