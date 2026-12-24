import { CircleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type NodeStat } from '../../api'
import type { SpecShape } from '../../draft'
import { fmtNum, useAsync } from '../../lib'
import DockGrid from './DockGrid'

const WAIT_MS = 350

/** Rows of a table that no run has made yet, computed for looking only. Follows the draft as it is edited. */
export default function DraftRows({ jobId, spec, table, recipe, problem, onStats }: {
  jobId: string; spec: SpecShape; table: string
  /** Changes exactly when the rows would. */
  recipe: string
  problem?: string
  onStats: (spec: SpecShape, nodes: NodeStat[]) => void
}) {
  const [ask, setAsk] = useState<{ recipe: string; spec: SpecShape } | null>(null)
  useEffect(() => {
    if (problem) return
    const t = window.setTimeout(() => setAsk({ recipe, spec }), WAIT_MS)
    return () => window.clearTimeout(t)
  // The same recipe means the same rows, whatever else changed in the draft.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipe, problem])
  const res = useAsync(async () => {
    if (!ask) return null
    const got = await api.draftTable(jobId, JSON.stringify(ask.spec), table)
    onStats(ask.spec, got.nodes)
    return got
  }, [jobId, table, ask?.recipe])
  const got = res.data
  const wrong = problem ?? (res.error ? (res.error as Error).message : undefined)
  if (wrong) {
    return (
      <p className="m-0 flex items-start gap-2.5 px-4 py-1.5 text-body text-t2">
        <CircleAlert className="mt-0.5 size-4 flex-none text-warning" aria-hidden /><span className="min-w-0 break-words">{wrong}</span>
      </p>
    )
  }
  if (!got) return <p className="m-0 px-4 py-1.5 text-body text-t2" role="status">Menghitung pratinjau…</p>
  const late = ask?.recipe !== recipe || res.loading
  const shown = got.rows.length
  return (
    <DockGrid table={got} label={`Pratinjau ${table}`}>
      <span className="font-medium text-t2">Pratinjau, belum dijalankan.</span> {shown < got.total ? `${fmtNum(shown)} dari ${fmtNum(got.total)} baris` : `${fmtNum(got.total)} baris`}{late ? ', menghitung ulang…' : ''}
    </DockGrid>
  )
}
