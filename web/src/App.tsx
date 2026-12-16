import { Activity, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { RunningContext, useAsync, useConnectivityDown } from './lib'
import { ProjectsPage } from './pages/Projects'

// Job tabs load on demand: Flow pulls in React Flow + dagre, the others are small.
const ApprovalsPage = lazy(() => import('./pages/Approvals').then((m) => ({ default: m.ApprovalsPage })))
const AutomationPage = lazy(() => import('./pages/Automation').then((m) => ({ default: m.AutomationPage })))
const DiscoveryPage = lazy(() => import('./pages/Discovery').then((m) => ({ default: m.DiscoveryPage })))
const FlowPage = lazy(() => import('./pages/Flow').then((m) => ({ default: m.FlowPage })))
const KnowledgePage = lazy(() => import('./pages/Knowledge').then((m) => ({ default: m.KnowledgePage })))
const LoadPage = lazy(() => import('./pages/Load').then((m) => ({ default: m.LoadPage })))
const RunsPage = lazy(() => import('./pages/Runs').then((m) => ({ default: m.RunsPage })))
const SwitcherMenu = lazy(() => import('./components/SwitcherMenu'))
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })))
import { nextKept } from './keepTabs'
import { TABS, countDecisions, parseHash, type JobCtx, type Tab } from './route'
import { FadeIn } from '@/components/fx'
import { Callout, ErrorBoundary, ErrorBox, Loading, Toaster } from './ui'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmHost } from '@/components/confirm'
import { AnimatePresence, motion } from 'motion/react'
import { useTheme } from './theme'
import {
  BookOpen, Boxes, Moon, Sun, ChevronsUpDown, CircleAlert, RotateCw, DatabaseZap, FileSearch, FolderSync, History, Settings, ShieldCheck, Workflow,
  type LucideIcon,
} from 'lucide-react'

export default function App() {
  const [route, setRoute] = useState(parseHash)
  useEffect(() => {
    const h = () => setRoute(parseHash())
    window.addEventListener('hashchange', h)
    return () => window.removeEventListener('hashchange', h)
  }, [])
  const health = useAsync(() => api.health(), [])
  const user = health.data?.user
  return (
    <TooltipProvider delayDuration={300}>
    <div className="flex h-full flex-col">
      <ConnectivityBanner />
      {route.page === 'job' ? <JobShell id={route.job} tab={route.tab} user={user} /> : (
        <>
          <Nav user={user} settings={route.page === 'settings'} />
          <ErrorBoundary key={route.page}><Suspense fallback={<Loading />}><FadeIn k={route.page} className="flex min-h-0 flex-1 flex-col">{route.page === 'settings' ? <SettingsPage /> : <ProjectsPage />}</FadeIn></Suspense></ErrorBoundary>
        </>
      )}
      <Toaster />
      <ConfirmHost />
    </div>
    </TooltipProvider>
  )
}

function Nav({ user, job, tab, settings, pending = 0 }: { user?: string; job?: string; tab?: Tab; settings?: boolean; pending?: number }) {
  const navRef = useRef<HTMLElement>(null)
  const markEdges = useCallback(() => {
    const el = navRef.current
    if (!el) return
    el.toggleAttribute('data-more-left', el.scrollLeft > 1)
    el.toggleAttribute('data-more-right', el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
  }, [])
  useEffect(() => {
    navRef.current?.querySelector('[aria-current=page]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    markEdges()
  }, [tab, pending, markEdges])
  useEffect(() => {
    window.addEventListener('resize', markEdges)
    document.fonts?.ready.then(markEdges)
    return () => window.removeEventListener('resize', markEdges)
  }, [markEdges])
  const iconBtn = 'tap inline-flex size-8 items-center justify-center rounded-lg text-t2 no-underline transition-colors hover:bg-raised hover:text-t1 hover:no-underline aria-[current=page]:bg-raised aria-[current=page]:text-t1'
  return (
    <header className="relative z-20 flex min-h-12 flex-none flex-wrap items-center gap-x-2 border-b bg-surface px-3 md:h-12 md:flex-nowrap md:gap-3 md:px-4">
      <BrandMark />
      {job ? <ProjectSwitcher current={job} /> : (
        <a href="#" className="tap inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-t2 no-underline hover:bg-surface hover:text-t1 hover:no-underline aria-[current=page]:bg-surface aria-[current=page]:text-t1" aria-current={settings ? undefined : 'page'}><Boxes />Proyek</a>
      )}
      {job && (
        <nav ref={navRef} onScroll={markEdges} className="nav-scroll scrollbar-none flex h-full min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto max-md:order-last max-md:-mx-3 max-md:h-[45px] max-md:flex-none max-md:basis-[calc(100%+1.5rem)] max-md:border-t max-md:px-1" aria-label="Halaman proyek">
          {TABS.map(([t, label]) => {
            const Icon = TAB_ICON[t]
            const on = t === tab
            return (
              <a key={t} href={`#/${encodeURIComponent(job)}/${t}`} aria-describedby={t === 'approvals' && pending > 0 ? 'nav-pending' : undefined} className="group relative flex flex-none scroll-mx-8 items-center justify-center gap-1.5 px-2 text-body max-md:min-w-11 font-medium whitespace-nowrap text-t3 no-underline transition-colors hover:text-t1 hover:no-underline aria-[current=page]:text-t1 lg:px-2.5 [&[aria-current=page]>svg]:text-[var(--primary)]" aria-current={on ? 'page' : undefined}>
                <span className="absolute inset-x-0.5 inset-y-2 rounded-control bg-raised opacity-0 transition-opacity duration-150 group-hover:opacity-100" aria-hidden />
                {on && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" aria-hidden />}
                <Icon className="relative max-md:hidden" /><span className="relative md:max-xl:sr-only">{label}</span>
                {t === 'approvals' && pending > 0 && (
                  <span className="relative grid h-4 min-w-4 place-items-center rounded-full bg-warning px-1 font-mono text-micro leading-none font-semibold text-surface tabular-nums md:max-xl:absolute md:max-xl:top-2 md:max-xl:right-0.5" aria-hidden>{pending}</span>
                )}
              </a>
            )
          })}
          {pending > 0 && <span id="nav-pending" className="sr-only">Menunggu {pending} persetujuan</span>}
        </nav>
      )}
      <div className="ml-auto flex h-full max-md:h-12 flex-none items-center gap-0.5">
        <span className="max-sm:hidden"><ThemeToggle /></span>
        <Tip content="Pengaturan"><a href="#/settings" className={iconBtn} aria-label="Pengaturan" aria-current={settings ? 'page' : undefined}><Settings /></a></Tip>
        {user && <Tip content={`Masuk sebagai ${user}`}><span tabIndex={0} className="ml-1 grid size-7 place-items-center rounded-full bg-agent/25 text-caption font-semibold text-t1" role="img" aria-label={`Masuk sebagai ${user}`}>{user.slice(0, 1).toUpperCase()}</span></Tip>}
      </div>
    </header>
  )
}

/** Replaceable brand mark: the final logo is not approved yet, swap this component only. */
function BrandMark() {
  return (
    <a className="tap flex flex-none items-center gap-2 font-semibold tracking-tight text-t1 no-underline hover:no-underline" href="#" aria-label="Moyung Flow, ke daftar proyek">
      <span className="grid size-6 place-items-center rounded-control bg-primary text-caption font-semibold text-primary-foreground" aria-hidden>M</span>
      <span className="hidden text-sm lg:inline">Moyung Flow</span>
    </a>
  )
}

function ThemeToggle() {
  const [theme, toggle] = useTheme()
  const dark = theme === 'dark'
  return (
    <Button variant="ghost" size="icon-md" className="relative size-8 overflow-hidden rounded-lg text-t2" onClick={toggle} aria-label={dark ? 'Ganti ke tema terang' : 'Ganti ke tema gelap'}>
      <AnimatePresence initial={false} mode="wait">
        <motion.span key={theme} className="grid place-items-center" initial={{ y: -14, rotate: -90, opacity: 0 }} animate={{ y: 0, rotate: 0, opacity: 1 }} exit={{ y: 14, rotate: 90, opacity: 0 }} transition={{ duration: 0.2 }}>
          {dark ? <Moon /> : <Sun />}
        </motion.span>
      </AnimatePresence>
    </Button>
  )
}

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const TAB_ICON: Record<Tab, LucideIcon> = {
  flow: Workflow, discovery: FileSearch, runs: History, approvals: ShieldCheck,
  knowledge: BookOpen, automation: FolderSync, load: DatabaseZap,
}

/** Linear/Vercel-style project switcher: pill trigger now, the Command palette (cmdk + popover) loads on first open (Ctrl/Cmd+K or click). */
function ProjectSwitcher({ current }: { current: string }) {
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
    <button onClick={armed ? undefined : () => show(true)} className="inline-flex h-8 max-w-[clamp(72px,22vw,260px)] min-w-0 flex-none max-md:max-w-[calc(100vw-200px)] cursor-pointer items-center gap-2 rounded-lg border bg-surface pr-2 pl-[5px] text-xs font-medium text-t1 transition-colors hover:border-input hover:bg-raised data-[state=open]:border-input data-[state=open]:bg-raised focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none [&>svg]:text-t3" aria-label={`Proyek: ${current}. Ganti proyek`} aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}>
          <span className="grid size-5 flex-none place-items-center rounded-control bg-success/20 text-caption font-semibold text-t1">{current.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 truncate font-mono text-xs" title={current}>{current}</span>
          <KbdGroup className="hidden xl:inline-flex">{IS_MAC ? <Kbd>⌘K</Kbd> : <><Kbd>Ctrl</Kbd><Kbd>K</Kbd></>}</KbdGroup>
          <ChevronsUpDown />
        </button>
  )
  if (!armed) return trigger
  return <Suspense fallback={trigger}><SwitcherMenu current={current} open={open} onOpenChange={setOpen} trigger={trigger} /></Suspense>
}

/** Shown while the server cannot be reached; mutations are refused until it is back. */
export function ConnectivityBanner() {
  const down = useConnectivityDown()
  const [trying, setTrying] = useState(false)
  const probe = useCallback(() => { setTrying(true); api.health().catch(() => {}).finally(() => setTrying(false)) }, [])
  useEffect(() => {
    if (!down) return
    const t = window.setInterval(probe, 5000)
    return () => window.clearInterval(t)
  }, [down, probe])
  if (!down) return null
  return (
    <Callout tone="error" icon={CircleAlert} role="alert" className="mx-4 mt-2 flex-none py-2">
      <div className="flex items-center gap-3 text-xs">
        <span className="flex-1"><span className="font-semibold text-error">Tidak terhubung ke server.</span> Perubahan dinonaktifkan sampai koneksi pulih.</span>
        <Button variant="outline" size="md" onClick={probe} disabled={trying}><RotateCw />Coba lagi</Button>
      </div>
    </Callout>
  )
}

function JobShell({ id, tab, user }: { id: string; tab: Tab; user?: string }) {
  const data = useAsync(async () => {
    const v = await api.view(id)
    return { job: v.job, gates: v.gates, vtoken: v.vtoken }
  }, [id])
  const reload = data.reload
  const known = useRef<string | undefined>(undefined)
  useEffect(() => { known.current = data.data?.vtoken }, [data.data])
  useEffect(() => {
    const stop = import('./jobEvents').then((m) => m.watchJob(api, id, known, reload))
    return () => { stop.then((f) => f()) }
  }, [id, reload])
  const [optimistic, setOptimistic] = useState(false)
  const refresh = useCallback(() => reload(), [reload])
  const d = data.data?.job.id === id ? data.data : undefined
  useEffect(() => { setOptimistic(false) }, [data.data])
  const kept = useKeptTabs(id, tab)
  const ctx = useMemo(() => (d ? { job: optimistic && !d.job.running ? { ...d.job, running: true } : d.job, gates: d.gates, reload: refresh } : null), [d, refresh, optimistic])
  return (
    <RunningContext.Provider value={setOptimistic}>
      <Nav user={user} job={id} tab={tab} pending={ctx ? countDecisions(ctx.job, ctx.gates) : 0} />
      {!!data.error && d && (
        <Callout tone="error" icon={CircleAlert} role="alert" className="mx-4 mt-2 flex-none py-2">
          <div className="flex items-center gap-3 text-xs">
            <span className="flex-1"><span className="font-semibold text-error">Gagal menyegarkan data.</span> Yang tampil mungkin sudah usang: {String((data.error as Error)?.message ?? data.error)}</span>
            <Button variant="outline" size="md" onClick={data.reload}><RotateCw />Coba lagi</Button>
          </div>
        </Callout>
      )}
      <div className="flex min-h-0 flex-1">
        {data.error && !d ? <ErrorBox error={data.error} onRetry={data.reload} />
          : !ctx ? <Loading />
          : kept.map((t) => (
            <Activity key={`${id}:${t}`} mode={t === tab ? 'visible' : 'hidden'}>
              <ErrorBoundary><Suspense fallback={<Loading />}>{renderTab(t, ctx)}</Suspense></ErrorBoundary>
            </Activity>
          ))}
      </div>
    </RunningContext.Provider>
  )
}

function useKeptTabs(id: string, tab: Tab) {
  const [kept, setKept] = useState({ id, tabs: [tab] })
  
  const next = nextKept(kept, id, tab)
  if (next !== kept) setKept(next)
  return next.tabs
}

function renderTab(t: Tab, ctx: JobCtx) {
  switch (t) {
    case 'flow': return <FlowPage {...ctx} />
    case 'runs': return <RunsPage {...ctx} />
    case 'approvals': return <ApprovalsPage {...ctx} />
    case 'knowledge': return <KnowledgePage {...ctx} />
    case 'automation': return <AutomationPage {...ctx} />
    case 'load': return <LoadPage {...ctx} />
    default: return <DiscoveryPage {...ctx} />
  }
}
