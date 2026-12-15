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
import { TABS, parseHash, type JobCtx, type Tab } from './route'
import { FadeIn } from '@/components/fx'
import { WorkflowActionsSlot, WorkflowBar, WorkflowStatus } from '@/components/flow/WorkflowBar'
import { summaryLevel } from './runModel'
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

function Nav({ user, job, tab, settings }: { user?: string; job?: string; tab?: Tab; settings?: boolean }) {
  const iconBtn = 'inline-flex size-8 items-center justify-center rounded-lg text-t2 no-underline transition-colors hover:bg-surface hover:text-t1 hover:no-underline aria-[current=page]:bg-surface aria-[current=page]:text-t1'
  return (
    <header className="relative z-20 flex min-h-12 flex-none flex-wrap items-center gap-x-3 border-b bg-surface px-4 md:h-12 md:flex-nowrap">
      <BrandMark />
      {job ? <ProjectSwitcher current={job} /> : (
        <a href="#" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-t2 no-underline hover:bg-surface hover:text-t1 hover:no-underline aria-[current=page]:bg-surface aria-[current=page]:text-t1" aria-current={settings ? undefined : 'page'}><Boxes />Proyek</a>
      )}
      {job && (
        <nav className="scrollbar-none order-last -mx-4 flex h-10 min-w-0 basis-[calc(100%+2rem)] items-stretch gap-0.5 overflow-x-auto border-t px-2 md:order-none md:mx-0 md:h-full md:flex-1 md:basis-auto md:border-t-0 md:px-0" aria-label="Halaman proyek">
          {TABS.map(([t, label]) => {
            const Icon = TAB_ICON[t]
            const on = t === tab
            return (
              <a key={t} ref={on ? (el) => el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }) : undefined} href={`#/${encodeURIComponent(job)}/${t}`} className="group relative flex flex-none items-center gap-1.5 px-2.5 text-body font-medium whitespace-nowrap text-t3 no-underline transition-colors hover:text-t1 hover:no-underline aria-[current=page]:text-t1 [&[aria-current=page]>svg]:text-[var(--primary)]" aria-current={on ? 'page' : undefined}>
                <span className="absolute inset-x-0.5 inset-y-2 rounded-control bg-raised opacity-0 transition-opacity duration-150 group-hover:opacity-100" aria-hidden />
                {on && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-primary" aria-hidden />}
                <Icon className="relative" /><span className="relative">{label}</span>
              </a>
            )
          })}
        </nav>
      )}
      <div className="ml-auto flex h-12 flex-none items-center gap-1">
        <ThemeToggle />
        <Tip content="Pengaturan"><a href="#/settings" className={iconBtn} aria-label="Pengaturan" aria-current={settings ? 'page' : undefined}><Settings /></a></Tip>
        {user && <Tip content={`Masuk sebagai ${user}`}><span tabIndex={0} className="ml-1.5 grid size-7 place-items-center rounded-full bg-agent/25 text-caption font-semibold text-t1" role="img" aria-label={`Masuk sebagai ${user}`}>{user.slice(0, 1).toUpperCase()}</span></Tip>}
      </div>
    </header>
  )
}

/** Replaceable brand mark: the final logo is not approved yet, swap this component only. */
function BrandMark() {
  return (
    <a className="flex flex-none items-center gap-2 font-semibold tracking-tight text-t1 no-underline hover:no-underline" href="#" aria-label="Moyung Flow, ke daftar proyek">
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
    <button onClick={armed ? undefined : () => show(true)} className="inline-flex h-8 max-w-[min(320px,calc(100vw-210px))] min-w-0 shrink cursor-pointer items-center gap-2 rounded-lg border bg-surface pr-2 pl-[5px] text-xs font-medium text-t1 transition-colors hover:border-input hover:bg-raised data-[state=open]:border-input data-[state=open]:bg-raised focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none [&>svg]:text-t3" aria-label={`Proyek: ${current}. Ganti proyek`} aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}>
          <span className="grid size-5 flex-none place-items-center rounded-control bg-success/20 text-caption font-semibold text-t1">{current.slice(0, 1).toUpperCase()}</span>
          <span className="min-w-0 truncate font-mono text-xs" title={current}>{current}</span>
          <KbdGroup className="hidden md:inline-flex">{IS_MAC ? <Kbd>⌘K</Kbd> : <><Kbd>Ctrl</Kbd><Kbd>K</Kbd></>}</KbdGroup>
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
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null)
  const ctx = useMemo(() => (d ? { job: optimistic && !d.job.running ? { ...d.job, running: true } : d.job, gates: d.gates, reload: refresh } : null), [d, refresh, optimistic])
  return (
    <RunningContext.Provider value={setOptimistic}>
      <Nav user={user} job={id} tab={tab} />
      {!!data.error && d && (
        <Callout tone="error" icon={CircleAlert} role="alert" className="mx-4 mt-2 flex-none py-2">
          <div className="flex items-center gap-3 text-xs">
            <span className="flex-1"><span className="font-semibold text-error">Gagal menyegarkan data.</span> Yang tampil mungkin sudah usang: {String((data.error as Error)?.message ?? data.error)}</span>
            <Button variant="outline" size="md" onClick={data.reload}><RotateCw />Coba lagi</Button>
          </div>
        </Callout>
      )}
      {ctx && (
        <WorkflowBar actions={<span ref={setActionsSlot} className="contents" />}>
          <WorkflowStatus job={ctx.job} gates={ctx.gates} level={ctx.job.runs.length ? summaryLevel(ctx.job.runs.at(-1)!) : undefined} />
        </WorkflowBar>
      )}
      <WorkflowActionsSlot.Provider value={actionsSlot}>
      <div className="flex min-h-0 flex-1">
        {data.error && !d ? <ErrorBox error={data.error} onRetry={data.reload} />
          : !ctx ? <Loading />
          : kept.map((t) => (
            <Activity key={`${id}:${t}`} mode={t === tab ? 'visible' : 'hidden'}>
              <ErrorBoundary><Suspense fallback={<Loading />}>{renderTab(t, ctx)}</Suspense></ErrorBoundary>
            </Activity>
          ))}
      </div>
      </WorkflowActionsSlot.Provider>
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
