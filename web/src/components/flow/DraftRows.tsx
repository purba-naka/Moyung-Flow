import { CircleAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api, type NodeStat } from '../../api'
import type { SpecShape } from '../../draft'
import { fmtNum, useAsync } from '../../lib'
import { NEW_VIEW, SourceGrid, type GridColumn, type GridView } from '../explore/SourceGrid'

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
  const [view, setView] = useState<GridView>(NEW_VIEW)
  const [selected, setSelected] = useState<string | null>(null)
  const got = res.data
  const columns = useMemo<GridColumn[]>(() => {
    const shape = new Map(got?.profile.map((c) => [c.name, { ...c, rows: got.total }]))
    return (got?.columns ?? []).map((c, i) => ({ id: `c${i}`, name: c.name, type: c.type, profile: shape.get(c.name), issues: [] }))
  }, [got])
  const rows = useMemo(() => (got?.rows ?? []).map((cells, i) => ({ n: i + 1, cells })), [got])

  const wrong = problem ?? (res.error ? (res.error as Error).message : undefined)
  if (wrong) {
    return (
      <p className="m-0 flex items-start gap-2.5 px-4 py-3 text-body text-t2">
        <CircleAlert className="mt-0.5 size-4 flex-none text-warning" aria-hidden /><span className="min-w-0 break-words">{wrong}</span>
      </p>
    )
  }
  if (!got) return <p className="m-0 px-4 py-3 text-body text-t2" role="status">Menghitung pratinjau…</p>
  const late = ask?.recipe !== recipe || res.loading
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="m-0 flex-none truncate px-4 pb-1.5 text-caption text-t3" role="status">
        <span className="font-medium text-t2">Pratinjau, belum dijalankan.</span> {rows.length < got.total ? `${fmtNum(rows.length)} dari ${fmtNum(got.total)} baris` : `${fmtNum(got.total)} baris`}{late ? ', menghitung ulang…' : ''}
      </p>
      <SourceGrid flush columns={columns} rows={rows} selected={selected} onSelect={setSelected} view={view} onView={setView} label={`Pratinjau ${table}`} />
    </div>
  )
}
