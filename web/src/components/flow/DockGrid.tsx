import { useMemo, useState, type ReactNode } from 'react'
import type { ColumnProfile, TableSample } from '../../api'
import { DockBar } from './DockBar'
import { NEW_VIEW, SourceGrid, type GridColumn, type GridView } from '../explore/SourceGrid'

export type DockTable = Pick<TableSample, 'columns' | 'rows' | 'total'> & { profile?: ColumnProfile[] }

/** The rows of a table in the panel under the canvas: as wide as the panel, with the shape of each column in its heading. */
export default function DockGrid({ table, label, children }: { table: DockTable; label: string; /** Where the rows come from. */ children: ReactNode }) {
  const [view, setView] = useState<GridView>(NEW_VIEW)
  const [selected, setSelected] = useState<string | null>(null)
  const columns = useMemo<GridColumn[]>(() => {
    const shape = new Map(table.profile?.map((c) => [c.name, { ...c, rows: table.total }]))
    return table.columns.map((c, i) => ({ id: `c${i}`, name: c.name, type: c.type, profile: shape.get(c.name), issues: [] }))
  }, [table])
  const rows = useMemo(() => table.rows.map((cells, i) => ({ n: i + 1, cells })), [table])
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <DockBar><p className="m-0 w-full truncate text-caption leading-7 text-t3" role="status">{children}</p></DockBar>
      <SourceGrid flush columns={columns} rows={rows} selected={selected} onSelect={setSelected} view={view} onView={setView} label={label} />
    </div>
  )
}
