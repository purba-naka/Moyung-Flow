import { Activity, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { RunningContext, useAsync, useConnectivityDown, useNarrow } from './lib'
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
import { countDecisions, parseHash, type JobCtx, type Tab } from './route'
import { FadeIn } from '@/components/fx'
import { Callout, ErrorBoundary, ErrorBox, Loading, Toaster } from './ui'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmHost } from '@/components/confirm'
import { PageRow, Rail } from '@/components/shell/Rail'
import { HomeLine, TopLine } from '@/components/shell/TopLine'
import { TopActionsSlot } from '@/components/shell/slot'
import { CircleAlert, RotateCw } from 'lucide-react'

export default function App() {
  const [route, setRoute] = useState(parseHash)
  useEffect(() => {
    const h = () => setRoute(parseHash())
    window.addEventListener('hashchange', h)
    return () => window.removeEventListener('hashchange', h)
  }, [])
  const health = useAsync(() => api.health(), [])
  const user = health.data?.user
  const narrow = useNarrow()
  return (
    <TooltipProvider delayDuration={300}>
    <div className="flex h-full flex-col">
      <ConnectivityBanner />
      {route.page === 'job' ? <JobShell id={route.job} tab={route.tab} user={user} /> : (
        <div className="flex min-h-0 flex-1 max-md:flex-col">
          {narrow ? <HomeLine settings={route.page === 'settings'} /> : <Rail user={user} settings={route.page === 'settings'} />}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            <ErrorBoundary key={route.page}><Suspense fallback={<Loading />}><FadeIn k={route.page} className="flex min-h-0 flex-1 flex-col">{route.page === 'settings' ? <SettingsPage /> : <ProjectsPage />}</FadeIn></Suspense></ErrorBoundary>
          </main>
        </div>
      )}
      <Toaster />
      <ConfirmHost />
    </div>
    </TooltipProvider>
  )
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
  const narrow = useNarrow()
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const pending = d ? countDecisions(d.job, d.gates) : 0
  const ctx = useMemo(() => (d ? { job: optimistic && !d.job.running ? { ...d.job, running: true } : d.job, gates: d.gates, reload: refresh } : null), [d, refresh, optimistic])
  return (
    <RunningContext.Provider value={setOptimistic}>
      <TopActionsSlot.Provider value={slot}>
        <div className="flex min-h-0 flex-1">
          {!narrow && <Rail user={user} job={id} tab={tab} pending={pending} />}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <TopLine id={id} job={ctx?.job} tab={tab} slotRef={setSlot} />
            {narrow && <PageRow job={id} tab={tab} pending={pending} />}
            {!!data.error && d && (
              <Callout tone="error" icon={CircleAlert} role="alert" className="mx-4 mt-2 flex-none py-2">
                <div className="flex items-center gap-3 text-xs">
                  <span className="flex-1"><span className="font-semibold text-error">Gagal menyegarkan data.</span> Yang tampil mungkin sudah usang: {String((data.error as Error)?.message ?? data.error)}</span>
                  <Button variant="outline" size="md" onClick={data.reload}><RotateCw />Coba lagi</Button>
                </div>
              </Callout>
            )}
            <main className="flex min-h-0 flex-1">
              {data.error && !d ? <ErrorBox error={data.error} onRetry={data.reload} />
                : !ctx ? <Loading />
                : kept.map((t) => (
                  <Activity key={`${id}:${t}`} mode={t === tab ? 'visible' : 'hidden'}>
                    <ErrorBoundary><Suspense fallback={<Loading />}>{renderTab(t, ctx)}</Suspense></ErrorBoundary>
                  </Activity>
                ))}
            </main>
          </div>
        </div>
      </TopActionsSlot.Provider>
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
