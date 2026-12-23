import type { Edge, NodeChangeset } from '@xyflow/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { cn } from '@/utils'
import { buildAdjacency, lineageSplit } from '../../lineage'
import type { FlowNodeType } from '../FlowNode'

export type PlacedNode = FlowNodeType & { selected: boolean }
type XY = { x: number; y: number }
type Size = { width: number; height: number }

/**
 * What React Flow draws: the layout plus moved nodes, selection and lineage. Unchanged nodes and
 * edges keep their object, so memoized FlowNode/FlowEdge skip rendering on a click or a drag.
 */
export function useCanvasGraph(jobId: string, laid: { nodes: FlowNodeType[]; edges: Edge[] }, selected: string | null, lite: boolean) {
  // "2": positions saved for the previous, larger node shapes would scatter these.
  const posKey = `flow-pos2:${jobId}`
  const [moved, setMoved] = useState<Record<string, XY>>(() => {
    try { return JSON.parse(localStorage.getItem(posKey) ?? '{}') } catch { return {} }
  })
  useEffect(() => { localStorage.setItem(posKey, JSON.stringify(moved)) }, [posKey, moved])
  const [live, setLive] = useState<Record<string, XY>>({})
  const [dims, setDims] = useState<Record<string, Size>>({})

  const adjacency = useMemo(() => buildAdjacency(laid.edges), [laid.edges])
  const lineage = useMemo(() => (selected ? lineageSplit(adjacency, selected) : null), [selected, adjacency])
  const [nodeCache] = useState(() => new Map<string, { key: string; src: FlowNodeType; node: PlacedNode }>())
  const [edgeCache] = useState(() => new Map<string, { key: string; src: Edge; edge: Edge }>())

  const placed = useMemo(
    () => laid.nodes.map((n) => {
      const d = dims[n.id]
      const pos = moved[n.id] ?? n.position
      const sel = n.id === selected
      const rel = !lineage || sel ? undefined : lineage.up.has(n.id) ? 'up' as const : lineage.down.has(n.id) ? 'down' as const : undefined
      const dim = !!lineage && !sel && !rel
      const key = `${pos.x},${pos.y}|${d?.width},${d?.height}|${+dim}|${+sel}|${rel}`
      const hit = nodeCache.get(n.id)
      if (hit && hit.src === n && hit.key === key) return hit.node
      const node: PlacedNode = {
        ...n, position: pos, selected: sel,
        data: dim ? { ...n.data, dim: true } : rel ? { ...n.data, rel } : n.data,
        ...(d ? { measured: d } : {}),
      }
      nodeCache.set(n.id, { key, src: n, node })
      return node
    }),
    [laid, moved, dims, selected, lineage, nodeCache],
  )
  // While dragging only the dragged nodes get new objects.
  const nodes = useMemo(
    () => (Object.keys(live).length ? placed.map((n) => (live[n.id] ? { ...n, position: live[n.id] } : n)) : placed),
    [placed, live],
  )
  const edges = useMemo(
    () => laid.edges.map((raw) => {
      const e = lite && raw.animated ? { ...raw, animated: false } : raw
      if (!lineage || !selected) return e
      const up = lineage.up.has(e.source) && (e.target === selected || lineage.up.has(e.target))
      const down = lineage.down.has(e.target) && (e.source === selected || lineage.down.has(e.source))
      const key = up ? 'e-active e-up' : down ? 'e-active e-down' : 'e-dim'
      const hit = edgeCache.get(e.id)
      if (hit && hit.src === e && hit.key === key) return hit.edge
      const edge = { ...e, className: cn(e.className, key) }
      edgeCache.set(e.id, { key, src: e, edge })
      return edge
    }),
    [laid.edges, lineage, selected, edgeCache, lite],
  )
  const onNodesChange = useCallback((changes: NodeChangeset<PlacedNode>) => {
    const dim = changes.getByType('dimensions').filter((c) => c.dimensions)
    if (dim.length) setDims((d) => ({ ...d, ...Object.fromEntries(dim.map((c) => [c.id, c.dimensions!])) }))
    const pos = changes.getByType('position').filter((c) => c.position)
    const dragging = pos.filter((c) => c.dragging !== false)
    const done = pos.filter((c) => c.dragging === false)
    if (dragging.length) setLive((l) => ({ ...l, ...Object.fromEntries(dragging.map((c) => [c.id, c.position!])) }))
    if (done.length) {
      setMoved((m) => ({ ...m, ...Object.fromEntries(done.map((c) => [c.id, c.position!])) }))
      setLive((l) => { const r = { ...l }; done.forEach((c) => delete r[c.id]); return r })
    }
  }, [])
  const resetPositions = useCallback(() => setMoved({}), [])
  return { nodes, edges, onNodesChange, resetPositions, isMoved: Object.keys(moved).length > 0 }
}
