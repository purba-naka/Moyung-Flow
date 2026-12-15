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
const SettingsPage = lazy(() => import('./pages/Settings').then((m) => ({ default: m.SettingsPage })))
import { nextKept } from './keepTabs'
import { TABS, parseHash, type JobCtx, type Tab } from './route'
import { FadeIn } from '@/components/fx'
import { WorkflowActionsSlot, WorkflowBar, WorkflowStatus } from '@/components/flow/WorkflowBar'
import { summaryLevel } from './runModel'
import { Callout, ErrorBoundary, ErrorBox, Loading, Toaster } from './ui'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmHost } from '@/components/confirm'
import { motion } from 'motion/react'
import { ProjectSwitcher, ThemeToggle } from '@/components/nav'
import {
  BookOpen, Boxes, CircleAlert, RotateCw, DatabaseZap, FileSearch, FolderSync, History, Settings, ShieldCheck, Workflow,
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
          {route.page === 'settings' && <Nav user={user} settings />}
          <ErrorBoundary key={route.page}><Suspense fallback={<Loading />}><FadeIn k={route.page} className="flex min-h-0 flex-1 flex-col">{route.page === 'settings' ? <SettingsPage /> : <ProjectsPage user={user} model={health.data?.model} />}</FadeIn></Suspense></ErrorBoundary>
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
    <header className="relative z-20 flex h-12 flex-none items-center gap-3 border-b bg-canvas/80 px-4 backdrop-blur-md">
      <a className="group flex flex-none items-center gap-2 font-semibold tracking-tight text-t1 no-underline hover:no-underline" href="#" aria-label="Moyung Flow, ke daftar proyek">
        <span className="grid size-6 place-items-center rounded-md bg-gradient-to-br from-[#3b6ff5] to-[#8b5cf6] text-xs text-white shadow-[0_2px_10px_-2px_#3b6ff5] transition-transform duration-300 group-hover:rotate-[-8deg] group-hover:scale-105">M</span>
        <span className="hidden lg:inline">Moyung Flow</span>
      </a>
      {job ? <ProjectSwitcher current={job} /> : (
        <a href="#" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-t2 no-underline hover:bg-surface hover:text-t1 hover:no-underline aria-[current=page]:bg-surface aria-[current=page]:text-t1" aria-current={settings ? undefined : 'page'}><Boxes />Proyek</a>
      )}
      {job && (
        <nav className="scrollbar-none flex h-full min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto" aria-label="Halaman proyek">
          {TABS.map(([t, label]) => {
            const Icon = TAB_ICON[t]
            const on = t === tab
            return (
              <a key={t} href={`#/${encodeURIComponent(job)}/${t}`} className="group relative flex flex-none items-center gap-1.5 px-2.5 text-xs font-medium whitespace-nowrap text-t3 no-underline transition-colors hover:text-t1 hover:no-underline aria-[current=page]:text-t1 [&[aria-current=page]>svg]:text-link" aria-current={on ? 'page' : undefined}>
                <span className="absolute inset-x-0.5 inset-y-2 rounded-lg bg-surface opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                {on && <motion.span layoutId="tab-ind" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-link" transition={{ type: 'spring', stiffness: 500, damping: 38 }} aria-hidden />}
                <Icon className="relative" /><span className="relative">{label}</span>
              </a>
            )
          })}
        </nav>
      )}
      <div className="ml-auto flex flex-none items-center gap-1">
        <ThemeToggle />
        <Tip content="Pengaturan"><a href="#/settings" className={iconBtn} aria-label="Pengaturan" aria-current={settings ? 'page' : undefined}><Settings /></a></Tip>
        {user && <Tip content={`Masuk sebagai ${user}`}><span tabIndex={0} className="ml-1.5 grid size-7 place-items-center rounded-full bg-agent/25 text-caption font-semibold text-t1" role="img" aria-label={`Masuk sebagai ${user}`}>{user.slice(0, 1).toUpperCase()}</span></Tip>}
      </div>
    </header>
  )
}

const TAB_ICON: Record<Tab, LucideIcon> = {
  flow: Workflow, discovery: FileSearch, runs: History, approvals: ShieldCheck,
  knowledge: BookOpen, automation: FolderSync, load: DatabaseZap,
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
