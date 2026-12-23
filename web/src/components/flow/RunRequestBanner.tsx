import { Lock, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { confirm } from '@/confirm'
import { requestReason } from '@/gates'
import { api } from '../../api'
import { toast, useAction, useRun } from '../../lib'
import { go, type JobCtx } from '../../route'
import { TITLE } from '../approvals/model'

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
    <div className="flex flex-none items-center gap-3 border-b border-l-[3px] border-l-agent bg-surface px-4 py-2 text-body max-md:flex-wrap" role="region" aria-label="Permintaan eksekusi">
      <div className="min-w-0 flex-1">
        <span className="font-bold">{req.by === 'watch' ? 'Folder pantauan meminta eksekusi' : `Agent meminta eksekusi${req.spec_version ? ` v${req.spec_version}` : ''}`}</span>
        <span className="block truncate text-t2" title={requestReason(req.reason)}>{requestReason(req.reason)}</span>
      </div>
      <Button variant="ghost" size="md" className="text-error" onClick={decline} disabled={busy || runBusy}>{n > 1 ? `Tolak semua (${n})` : 'Tolak'}</Button>
      {gates.length > 0
        ? <Button variant="blocked" size="md" onClick={() => go(job.id, 'approvals')}><Lock />Setujui dulu: {gates.map((g) => TITLE[g] ?? g).join(', ')}</Button>
        : <Button size="md" onClick={run} disabled={busy || runBusy || job.running}><Play />{busy || runBusy ? 'Memulai...' : 'Jalankan'}</Button>}
    </div>
  )
}
