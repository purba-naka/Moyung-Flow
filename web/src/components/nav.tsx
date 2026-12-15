import { Suspense, lazy, useCallback, useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import { ChevronsUpDown, Moon, Search, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { useTheme } from '@/theme'
import { cn } from '@/utils'

const SwitcherMenu = lazy(() => import('./SwitcherMenu'))
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

export function ThemeToggle({ className }: { className?: string } = {}) {
  const [theme, toggle] = useTheme()
  const dark = theme === 'dark'
  return (
    <Button variant="ghost" size="icon-md" className={cn('relative size-8 overflow-hidden rounded-lg text-t2', className)} onClick={toggle} aria-label={dark ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'}>
      <AnimatePresence initial={false} mode="wait">
        <motion.span key={theme} className="grid place-items-center" initial={{ y: -14, rotate: -90, opacity: 0 }} animate={{ y: 0, rotate: 0, opacity: 1 }} exit={{ y: 14, rotate: 90, opacity: 0 }} transition={{ duration: 0.2 }}>
          {dark ? <Moon /> : <Sun />}
        </motion.span>
      </AnimatePresence>
    </Button>
  )
}


/** Linear/Vercel-style project switcher: pill trigger now, the Command palette (cmdk + popover) loads on first open (Ctrl/Cmd+K or click). */
export function ProjectSwitcher({ current, search }: { current: string; search?: boolean }) {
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
  const kbd = <KbdGroup className="hidden md:inline-flex">{IS_MAC ? <Kbd>⌘K</Kbd> : <><Kbd>Ctrl</Kbd><Kbd>K</Kbd></>}</KbdGroup>
  if (search) {
    const pill = (
      <button onClick={armed ? undefined : () => show(true)} aria-label="Cari proyek" aria-keyshortcuts="Control+K Meta+K"
        className="flex h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-full border border-[var(--dash-border)] bg-[var(--dash-glass)] px-3.5 text-left text-body text-[var(--dash-muted)] backdrop-blur-md transition-colors hover:border-[var(--dash-border-hover)] focus-visible:ring-2 focus-visible:ring-[var(--dash-accent)] focus-visible:outline-none">
        <Search className="size-4 flex-none" /><span className="min-w-0 flex-1 truncate">Cari proyek, file, run…</span>{kbd}
      </button>
    )
    if (!armed) return pill
    return <Suspense fallback={pill}><SwitcherMenu current={current} open={open} onOpenChange={setOpen} trigger={pill} /></Suspense>
  }
  const trigger = (
    <button onClick={armed ? undefined : () => show(true)} className="inline-flex h-8 flex-none cursor-pointer items-center gap-2 rounded-lg border bg-surface pr-2 pl-[5px] text-xs font-medium text-t1 transition-colors hover:border-input hover:bg-raised data-[state=open]:border-input data-[state=open]:bg-raised focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none [&>svg]:text-t3" aria-label={`Proyek: ${current}. Ganti proyek`} aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}>
          <span className="grid size-5 flex-none place-items-center rounded-control bg-success/20 text-caption font-semibold text-t1">{current.slice(0, 1).toUpperCase()}</span>
          <span className="font-mono text-xs">{current}</span>
          <KbdGroup className="hidden md:inline-flex">{IS_MAC ? <Kbd>⌘K</Kbd> : <><Kbd>Ctrl</Kbd><Kbd>K</Kbd></>}</KbdGroup>
          <ChevronsUpDown />
        </button>
  )
  if (!armed) return trigger
  return <Suspense fallback={trigger}><SwitcherMenu current={current} open={open} onOpenChange={setOpen} trigger={trigger} /></Suspense>
}

