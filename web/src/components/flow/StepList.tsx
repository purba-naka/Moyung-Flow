import type { Edge } from '@xyflow/react'
import { useMemo } from 'react'
import { cn } from '@/utils'
import { fmtNum } from '../../lib'
import { CATEGORY_LABEL, STATUS_LABEL } from '../FlowNode/meta'
import { NodeIcon, StatusIcon } from '../FlowNode/icons'
import type { FlowNodeType } from '../FlowNode'

/**
 * "Daftar langkah": the pipeline as an ordered, readable list (left-to-right layout order). The
 * accessible alternative to the diagram, and the default on phones where nodes would be tiny.
 */
export function StepList({ nodes, edges, selected, onPick }: { nodes: FlowNodeType[]; edges: Edge[]; selected: string | null; onPick: (id: string) => void }) {
  const ordered = useMemo(() => [...nodes].sort((a, b) => a.position.x - b.position.x || a.position.y - b.position.y), [nodes])
  const from = useMemo(() => {
    const label = new Map(nodes.map((n) => [n.id, n.data.label]))
    const m = new Map<string, string[]>()
    for (const e of edges) m.set(e.target, [...(m.get(e.target) ?? []), label.get(e.source) ?? e.source])
    return m
  }, [nodes, edges])
  return (
    <ol className="m-0 flex h-full list-none flex-col gap-1.5 overflow-auto p-3 pt-14" aria-label="Daftar langkah pipeline">
      {ordered.map((n, i) => {
        const d = n.data
        const cat = d.category ?? 'step'
        const status = d.status ?? 'idle'
        const inputs = from.get(n.id)
        return (
          <li key={n.id}>
            <button type="button" onClick={() => onPick(n.id)} aria-current={n.id === selected ? 'true' : undefined}
              className={cn('flex w-full items-start gap-3 rounded-panel border bg-surface px-3 py-2.5 text-left transition-colors hover:border-border-strong',
                n.id === selected ? 'border-link shadow-[0_0_0_1px_var(--link)]' : 'border-border',
                (status === 'failed' || status === 'blocked') && n.id !== selected && 'border-error/60')}>
              <span className="w-5 flex-none pt-0.5 text-right font-mono text-caption text-t3 tabular-nums">{i + 1}</span>
              <span className="grid size-6 flex-none place-items-center rounded-sm" style={{ color: `var(--cat-${cat})`, background: `color-mix(in srgb, var(--cat-${cat}) 14%, transparent)` }}>
                <NodeIcon category={cat} subkind={d.subkind} className="size-3.5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="text-micro font-semibold tracking-wide text-t2 uppercase">{CATEGORY_LABEL[cat]}</span>
                  <span className="ml-auto inline-flex items-center gap-1 text-caption font-medium" style={{ color: `var(--state-${status})` }}>
                    <StatusIcon status={status} className="size-3.5" />{STATUS_LABEL[status]}
                  </span>
                </span>
                <span className="block truncate text-body font-semibold text-t1">{d.label}</span>
                {d.detail && <span className="block truncate text-caption text-t2">{d.detail}</span>}
                <span className="mt-0.5 flex flex-wrap gap-x-3 font-mono text-caption text-t3 tabular-nums">
                  {d.rows != null && <span>{fmtNum(d.rows)} baris</span>}
                  {inputs && <span className="truncate">dari {inputs.join(', ')}</span>}
                </span>
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}
