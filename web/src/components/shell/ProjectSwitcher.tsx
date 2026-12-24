import { ChevronsUpDown } from 'lucide-react'
import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { Kbd, KbdGroup } from '@/components/ui/kbd'

const SwitcherMenu = lazy(() => import('../SwitcherMenu'))
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** Project name in the top line; the command palette (cmdk + popover) loads on first open (Ctrl/Cmd+K or click). */
export function ProjectSwitcher({ current }: { current: string }) {
  const [open, setOpen] = useState(false)
  const [armed, setArmed] = useState(false)
  const show = useCallback((v: boolean | ((o: boolean) => boolean)) => { setArmed(true); setOpen(v) }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('input, textarea, [contenteditable]:not([contenteditable="false"])') && !t.closest('[cmdk-root]')) return
      e.preventDefault()
      show((o) => !o)
    }
    const onOpen = () => show(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener('open-switcher', onOpen)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('open-switcher', onOpen) }
  }, [show])
  const trigger = (
    <button type="button" onClick={armed ? undefined : () => show(true)} aria-label={`Proyek: ${current}. Ganti proyek`} aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
      className="inline-flex h-8 max-w-[clamp(7.5rem,26vw,18.75rem)] min-w-0 flex-none cursor-pointer items-center gap-1.5 rounded-control border-0 bg-transparent px-2 text-sm font-bold text-t1 transition-colors hover:bg-accent data-[state=open]:bg-accent [&>svg]:size-3.5 [&>svg]:text-t3">
      <span className="min-w-0 truncate" title={current}>{current}</span>
      <ChevronsUpDown aria-hidden />
      <KbdGroup className="hidden xl:inline-flex">{IS_MAC ? <Kbd>⌘K</Kbd> : <><Kbd>Ctrl</Kbd><Kbd>K</Kbd></>}</KbdGroup>
    </button>
  )
  if (!armed) return trigger
  return <Suspense fallback={trigger}><SwitcherMenu current={current} open={open} onOpenChange={setOpen} trigger={trigger} /></Suspense>
}
