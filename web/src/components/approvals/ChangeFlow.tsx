import dagre from '@dagrejs/dagre'
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/utils'
import type { ChangeGraph } from '@/specChanges'
import { uiScale } from '@/uiStyle'
import { CHANGE, kindLabel } from './change'

const PAD = 2, GAP = 28

function place({ nodes, edges }: ChangeGraph, W: number, H: number) {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: 'LR', nodesep: 12, ranksep: GAP })
  g.setDefaultEdgeLabel(() => ({}))
  for (const n of nodes) g.setNode(n.id, { width: W, height: H })
  for (const e of edges) g.setEdge(e.source, e.target)
  dagre.layout(g)
  const at = new Map(nodes.map((n) => { const p = g.node(n.id); return [n.id, { x: p.x - W / 2 + PAD, y: p.y - H / 2 + PAD }] }))
  const xs = [...at.values()]
  return { at, columns: new Set(xs.map((p) => Math.round(p.x))).size, w: Math.max(...xs.map((p) => p.x)) + W + PAD, h: Math.max(...xs.map((p) => p.y)) + H + PAD }
}

/** Where the changes sit in the pipeline: the changed parts and what is right next to them. */
export default function ChangeFlow({ graph, compared }: { graph: ChangeGraph; compared: boolean }) {
  // Box sizes follow the text, which is larger on a wide screen.
  const k = uiScale(), MIN_W = 150 * k, MAX_W = 300 * k, LINE = 46 * k, TWO_LINES = 64 * k
  const box = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => { const s = getComputedStyle(el); setRoom(el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)) }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const columns = useMemo(() => place(graph, MIN_W, LINE).columns, [graph, MIN_W, LINE])
  // Boxes grow until the longest name fits, but never past the room there is; then names take a second line.
  const wanted = Math.min(MAX_W, Math.max(...graph.nodes.map((n) => n.name.length)) * 9 * k + LINE)
  const W = Math.max(MIN_W, Math.min(wanted, Math.floor((room - 2 * PAD - (columns - 1) * GAP) / columns) || 0))
  const H = W < wanted ? TWO_LINES : LINE
  const { at, w, h } = useMemo(() => place(graph, W, H), [graph, W, H])
  const change = new Map(graph.nodes.map((n) => [n.id, n.change]))
  return (
      <div ref={box} role="group" aria-label="Letak perubahan di alur" tabIndex={0} className="overflow-x-auto rounded-control bg-canvas p-3">
        <div className="relative" style={{ width: w, height: h }}>
          <svg width={w} height={h} className="absolute inset-0" aria-hidden>
            {graph.edges.map((e) => {
              const a = at.get(e.source)!, b = at.get(e.target)!
              const x1 = a.x + W, y1 = a.y + H / 2, x2 = b.x, y2 = b.y + H / 2, mid = (x1 + x2) / 2
              const gone = change.get(e.source) === 'removed' || change.get(e.target) === 'removed'
              return <path key={`${e.source}>${e.target}`} d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`} fill="none" stroke="var(--border-strong)" strokeWidth={1.5} strokeDasharray={gone ? '4 4' : undefined} />
            })}
          </svg>
          {graph.nodes.map((n) => {
            const mark = compared && n.change !== 'same' ? CHANGE[n.change] : null
            const p = at.get(n.id)!
            return (
              <div
                key={n.id}
                title={n.name}
                style={{ left: p.x, top: p.y, width: W, height: H }}
                className={cn('absolute flex items-center gap-2 rounded-control border bg-surface px-2', mark ? 'border-t1' : 'border-border-strong', n.change === 'removed' && 'border-dashed bg-transparent')}
              >
                {mark && <mark.icon className={cn('size-3.5 flex-none', mark.tone)} aria-hidden />}
                <span className="min-w-0 leading-tight">
                  <span className={cn('line-clamp-2 text-body wrap-anywhere', mark || !compared ? 'font-medium text-t1' : 'text-t2', n.change === 'removed' && 'line-through')}>{n.name.split(/(?<=_)/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>)}</span>
                  <span className="block truncate text-caption text-t3">{kindLabel(n)}{mark && <span className="sr-only"> {mark.label}</span>}</span>
                </span>
              </div>
            )
          })}
        </div>
      </div>
  )
}
