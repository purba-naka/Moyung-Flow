import type { Edge } from '@xyflow/react'
import { useMemo } from 'react'
import { cn } from '@/utils'
import { absolutePosition } from '../../flowLayout'
import { TXT } from '../../labels'
import { fmtNum } from '../../lib'
import { CATEGORY_LABEL, STATUS_LABEL } from '../FlowNode/meta'
import { StatusIcon } from '../FlowNode/icons'
import { KindMark } from '../FlowNode/KindMark'
import type { FlowNodeType } from '../FlowNode'

/**
 * "Daftar langkah": the pipeline as an ordered table (left-to-right order of the diagram). The
 * accessible alternative to the diagram, and the default on phones where sheets would be tiny.
 */
export function StepList({ nodes, edges, selected, onPick }: { nodes: FlowNodeType[]; edges: Edge[]; selected: string | null; onPick: (id: string) => void }) {
  const ordered = useMemo(() => {
    const byId = new Map(nodes.map((n) => [n.id, n]))
    const at = new Map(nodes.map((n) => [n.id, absolutePosition(byId.get(n.parentId ?? '') ?? n, (id) => byId.get(id))]))
    // A check follows the table it hangs under.
    return [...nodes].sort((a, b) => at.get(a.id)!.x - at.get(b.id)!.x || at.get(a.id)!.y - at.get(b.id)!.y || +!!a.parentId - +!!b.parentId)
  }, [nodes])
  const from = useMemo(() => {
    const label = new Map(nodes.map((n) => [n.id, n.data.label]))
    const m = new Map<string, string[]>()
    for (const e of edges) m.set(e.target, [...(m.get(e.target) ?? []), label.get(e.source) ?? e.source])
    return m
  }, [nodes, edges])
  return (
    <div className="h-full overflow-auto p-4 max-md:p-3">
      <ol className="m-0 list-none border border-border-strong bg-surface p-0" aria-label="Daftar langkah pipeline">
        {ordered.map((n, i) => {
          const d = n.data
          const cat = d.category ?? 'step'
          const status = d.status ?? 'idle'
          const inputs = from.get(n.id)
          const bad = status === 'failed'
          return (
            <li key={n.id} className="border-t first:border-t-0">
              <button type="button" onClick={() => onPick(n.id)} aria-current={n.id === selected ? 'true' : undefined}
                className={cn('grid w-full cursor-pointer grid-cols-[24px_24px_minmax(0,1fr)_auto] items-center gap-x-3 border-0 bg-transparent px-3 py-2 text-left text-body hover:bg-raised md:min-h-10 md:grid-cols-[24px_24px_minmax(140px,1.2fr)_minmax(160px,2fr)_minmax(110px,1fr)_150px_180px] md:py-1',
                  bad && 'shadow-[inset_3px_0_0_var(--error)]', n.id === selected && 'bg-link/10 shadow-[inset_3px_0_0_var(--link)]')}>
                <span className="text-right text-caption text-t3 tabular-nums">{i + 1}</span>
                <KindMark category={cat} kind={d.subkind} />
                <span className="min-w-0"><span className="block truncate font-bold text-t1" title={d.label}>{d.label}</span><span className="block truncate text-caption text-t3 md:hidden">{CATEGORY_LABEL[cat]}</span></span>
                <span className="min-w-0 truncate text-t2 max-md:col-start-3 max-md:row-start-2" title={d.detail}>{d.detail}</span>
                <span className="min-w-0 truncate text-caption text-t3 max-md:col-start-3 max-md:row-start-3">{inputs && `dari ${inputs.join(', ')}`}</span>
                <span className={cn('text-t1 tabular-nums max-md:col-start-3 max-md:row-start-4 md:text-right', bad && cat === 'check' && 'text-error')}>{d.rows != null && (cat === 'check' ? TXT.badRows(fmtNum(d.rows)) : `${fmtNum(d.rows)} ${TXT.rowsUnit}`)}</span>
                <span className={cn('inline-flex items-center gap-1.5 text-caption max-md:col-start-4 max-md:row-start-1', bad ? 'font-semibold text-error' : status === 'waiting' ? 'text-warning' : status === 'ok' ? 'text-success' : 'text-t2')}>
                  <StatusIcon status={status} className="size-3.5" />{STATUS_LABEL[status]}
                </span>
              </button>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
