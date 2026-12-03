import { PanelLeftClose, PanelRightClose, type LucideIcon } from 'lucide-react'
import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import { useStoredFlag, useStoredNumber } from '../lib'
import { PanelHeader } from '../ui'
import { SIDE_PX } from '../uiStyle'

export type SideBarCtx = { close: () => void }

const MIN_W = 240
const MAX_W = 720
const STEP = 20

/**
 * The one side column of the app, on every page. It can be dragged to any width (or nudged with the
 * arrow keys; double-click resets it) and closed into a narrow rail that brings it back. Width and
 * open/closed are remembered per `id`; until the user chooses, `defaultOpen` and `defaultWidth` apply.
 */
export function SideBar({
  id, label, side = 'left', title, subtitle, count, actions, icon: Icon, railCount, defaultWidth = 'md', defaultOpen = true,
  ariaLabel, className, onLayout, children,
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
  children: ReactNode | ((ctx: SideBarCtx) => ReactNode)
}) {
  const [stored, setStored] = useStoredFlag(`side:${id}`)
  const open = stored ?? defaultOpen
  const [storedWidth, setWidth] = useStoredNumber(`side-w:${id}`, SIDE_PX[defaultWidth])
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
    else if (e.key === 'Home') resize(SIDE_PX[defaultWidth])
  }

  if (!open) {
    return (
      <aside className={cn('flex w-11 flex-none flex-col items-center gap-2 bg-surface py-3', side === 'left' ? 'border-r' : 'border-l', className)} aria-label={`${label} (tertutup)`}>
        <Tip content={`Buka ${label}`} side={side === 'left' ? 'right' : 'left'}>
          <Button variant="ghost" size="icon-md" className="text-t2" aria-label={`Buka ${label}`} onClick={() => toggle(true)}><Icon /></Button>
        </Tip>
        {railCount != null && <span className="font-mono text-caption text-t3" aria-hidden>{railCount}</span>}
      </aside>
    )
  }

  const CloseIcon = side === 'left' ? PanelLeftClose : PanelRightClose
  const closeButton = (
    <Button variant="ghost" size="icon-md" className="text-t3" aria-label={`Tutup ${label}`} onClick={() => toggle(false)}><CloseIcon /></Button>
  )
  return (
    <aside
      className={cn('relative flex flex-none flex-col overflow-hidden bg-surface', side === 'left' ? 'border-r' : 'border-l', className)}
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
        onDoubleClick={() => resize(SIDE_PX[defaultWidth])}
        className={cn(
          'absolute inset-y-0 z-10 w-1.5 cursor-col-resize hover:bg-link/40 focus-visible:bg-link/60 focus-visible:outline-none',
          side === 'left' ? 'right-0' : 'left-0',
        )}
      />
      {title != null && (
        <PanelHeader title={title} subtitle={subtitle} count={count} actions={<>{actions}{closeButton}</>} />
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {typeof children === 'function' ? children({ close: () => toggle(false) }) : children}
      </div>
    </aside>
  )
}
