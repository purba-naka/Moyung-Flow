import { Clock, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { confirm } from '@/confirm'
import { api } from '../../api'
import { toast, useAction, useRun } from '../../lib'
import type { JobCtx } from '../../route'

export function RunRequestBanner({ job, reload, blockers: gates }: { job: JobCtx['job']; reload: () => void; blockers: string[] }) {
  const req = job.run_requests.at(-1)!
  const n = job.run_requests.length
  const [busy, act] = useAction()
  const decline = async () => {
    if (!(await confirm({
      title: n > 1 ? `Tolak semua ${n} permintaan eksekusi?` : 'Tolak permintaan eksekusi ini?',
      description: 'Agent atau folder pantauan perlu meminta lagi kalau Anda berubah pikiran.',
      confirmLabel: n > 1 ? `Tolak ${n}` : 'Tolak',
      tone: 'danger',
    }))) return
    act(async () => { await api.declineRuns(job.id); toast('permintaan eksekusi ditolak'); reload() })
  }
  const [runBusy, run] = useRun(job, reload, 'eksekusi dimulai')
  return (
    <div className="absolute top-16 right-3 left-3 z-[5] md:left-6 flex max-md:flex-wrap items-center gap-3 rounded-lg border border-agent/35 bg-surface p-3 text-body shadow-[var(--shadow-pop)] duration-300 animate-in fade-in slide-in-from-top-2" role="region" aria-label="Permintaan eksekusi">
      <span className="size-2 flex-none rounded-full bg-agent" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{req.by === 'watch' ? 'Folder pantauan meminta eksekusi' : `Agent meminta eksekusi${req.spec_version ? ` v${req.spec_version}` : ''}`}</div>
        <div className="text-t2">{req.reason}</div>
        {gates.length > 0 && <div className="mt-0.5 flex items-center gap-1 text-xs text-warning"><Clock className="size-3" />Setujui dulu: <span className="font-mono">{gates.join(', ')}</span></div>}
      </div>
      <Button variant="destructive" size="md" onClick={decline} disabled={busy || runBusy}>{n > 1 ? `Tolak semua (${n})` : 'Tolak'}</Button>
      <Button size="md" className="ml-2" onClick={run} disabled={busy || runBusy || job.running || gates.length > 0}><Play />{busy || runBusy ? 'Memulai...' : 'Jalankan'}</Button>
    </div>
  )
}
