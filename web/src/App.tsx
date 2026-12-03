import { Activity, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { clearAgentProgress, pushAgentEvent } from './agentProgress'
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
import { Callout, ErrorBoundary, ErrorBox, Loading, Toaster } from './ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmHost } from '@/components/confirm'
import {
  BookOpen, Boxes, ChevronsUpDown, CircleAlert, RotateCw, DatabaseZap, FileSearch, FolderSync, History, Search, Settings, ShieldCheck, Workflow,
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
          <ErrorBoundary key={route.page}><Suspense fallback={<Loading />}>{route.page === 'settings' ? <SettingsPage /> : <ProjectsPage />}</Suspense></ErrorBoundary>
        </>
      )}
      <Toaster />
      <ConfirmHost />
    </div>
    </TooltipProvider>
  )
}

function Nav({ user, job, tab, pending = 0, settings }: { user?: string; job?: string; tab?: Tab; pending?: number; settings?: boolean }) {
  return (
    <>
      <header className="flex h-12 flex-none items-center gap-3 bg-canvas px-4">
        <a className="flex items-center gap-2 font-semibold text-t1 no-underline hover:no-underline" href="#" aria-label="Moyung Flow, ke daftar proyek">
          <span className="grid size-[22px] place-items-center rounded-control bg-primary text-xs text-primary-foreground">M</span>Moyung Flow
        </a>
        <span className="h-5 w-px rotate-[15deg] bg-border" aria-hidden />
        {job ? <ProjectSwitcher current={job} /> : (
          <a href="#" className="inline-flex h-[30px] items-center gap-1.5 rounded-control px-2 text-xs font-medium text-t2 no-underline hover:bg-surface hover:text-t1 hover:no-underline aria-[current=page]:text-t1" aria-current={settings ? undefined : 'page'}><Boxes />Proyek</a>
        )}
        <div className="ml-auto flex items-center gap-2">
          {job && (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event('open-switcher'))}
              aria-label="Cari proyek"
              aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
              className="mr-1 inline-flex h-[30px] w-56 cursor-pointer items-center gap-2 rounded-md border bg-surface pr-1.5 pl-2.5 text-xs text-t3 transition-colors hover:border-input hover:bg-raised hover:text-t2 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
            >
              <Search className="size-3.5" />
              <span className="flex-1 text-left">Cari proyek...</span>
              <KbdGroup>{IS_MAC ? <Kbd>⌘K</Kbd> : <><Kbd>Ctrl</Kbd><Kbd>K</Kbd></>}</KbdGroup>
            </button>
          )}
          <a href="#/settings" className="inline-flex h-[30px] items-center gap-1.5 rounded-control px-2 text-xs font-medium text-t2 no-underline hover:bg-surface hover:text-t1 hover:no-underline aria-[current=page]:text-t1" aria-current={settings ? 'page' : undefined}><Settings />Pengaturan</a>
          {user && <span className="ml-1 grid size-6 place-items-center rounded-full bg-agent/25 text-caption font-semibold text-t1" role="img" aria-label={`Masuk sebagai ${user}`}>{user.slice(0, 1).toUpperCase()}</span>}
        </div>
      </header>
      {job && (
        <nav className="flex h-10 flex-none gap-1 border-b bg-canvas px-3" aria-label="Halaman proyek">
          {TABS.map(([t, label]) => {
            const Icon = TAB_ICON[t]
            return (
              <a key={t} href={`#/${encodeURIComponent(job)}/${t}`} className="relative flex items-center gap-1.5 border-b-2 border-transparent px-2 text-xs font-medium text-t3 no-underline transition-colors hover:text-t1 hover:no-underline aria-[current=page]:border-link aria-[current=page]:text-t1 [&[aria-current=page]>svg]:text-link" aria-current={t === tab ? 'page' : undefined}>
                <Icon />{label}
                {t === 'approvals' && pending > 0 && <Badge variant="warning" className="h-[18px] px-1.5 font-mono text-caption" aria-label={`${pending} menunggu`}>{pending}</Badge>}
              </a>
            )
          })}
        </nav>
      )}
    </>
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
    <button onClick={armed ? undefined : () => show(true)} className="inline-flex h-[30px] cursor-pointer items-center gap-2 rounded-lg border bg-surface pr-2 pl-[5px] text-xs font-medium text-t1 transition-colors hover:border-input hover:bg-raised data-[state=open]:border-input data-[state=open]:bg-raised focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none [&>svg]:text-t3" aria-label={`Proyek: ${current}. Ganti proyek`}>
          <span className="grid size-5 flex-none place-items-center rounded-control bg-success/20 text-caption font-semibold text-t1">{current.slice(0, 1).toUpperCase()}</span>
          <span className="font-mono text-xs">{current}</span>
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
    const es = api.events(id)
    let t: number | undefined
    // The event says what the view token is now: if we already hold it, nothing changed for us.
    const onAny = (ev?: Event) => {
      let token: string | undefined
      try { token = JSON.parse((ev as MessageEvent | undefined)?.data ?? '{}').vtoken } catch { /* no hint */ }
      if (token && token === known.current) return
      window.clearTimeout(t)
      t = window.setTimeout(reload, 50)
    }
    for (const k of ['run_finished', 'approved', 'agent_turn', 'spec_saved', 'job_changed', 'resync']) es.addEventListener(k, onAny)
    const onAgent = (kind: 'agent_step' | 'agent_text') => (ev: Event) => {
      try { pushAgentEvent(id, kind, JSON.parse((ev as MessageEvent).data ?? '{}')) } catch { /* malformed */ }
    }
    es.addEventListener('agent_step', onAgent('agent_step'))
    es.addEventListener('agent_text', onAgent('agent_text'))
    es.onerror = () => { api.health().catch(() => {}) }
    return () => { window.clearTimeout(t); es.close(); clearAgentProgress() }
  }, [id, reload])
  const [optimistic, setOptimistic] = useState(false)
  const refresh = useCallback(() => reload(), [reload])
  const d = data.data?.job.id === id ? data.data : undefined
  useEffect(() => { setOptimistic(false) }, [data.data])
  const kept = useKeptTabs(id, tab)
  const ctx = useMemo(() => (d ? { job: optimistic && !d.job.running ? { ...d.job, running: true } : d.job, gates: d.gates, reload: refresh } : null), [d, refresh, optimistic])
  return (
    <RunningContext.Provider value={setOptimistic}>
      <Nav user={user} job={id} tab={tab} pending={d ? countDecisions(d.job, d.gates) : 0} />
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
