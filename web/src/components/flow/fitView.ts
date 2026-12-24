import type { FlowNodeType } from '../FlowNode'
import { absolutePosition } from '../../flowLayout'
import { uiScale } from '../../uiStyle'

/** "Muat semua": the whole pipeline, however small it gets. */
export const fitAll = () => ({ padding: '6%', maxZoom: MAX_ZOOM * uiScale() }) as const
/** The page never opens smaller than this: below it the 12px text on a sheet stops being readable. */
export const READABLE_ZOOM = 0.85
const MAX_ZOOM = 1.1
const PAD = 40

type Box = { x: number; y: number; w: number; h: number }
type View = { x: number; y: number; zoom: number }

export function boxOfNode(n: FlowNodeType, byId: (id: string) => FlowNodeType | undefined): Box {
  return { ...absolutePosition(n, byId), w: n.data.size?.w ?? 0, h: n.data.size?.h ?? 0 }
}

/** Offset along one axis: centred when it fits, else at the start, or on the focus when it would be out of sight there. */
function offset(size: number, from: number, length: number, zoom: number, focus?: [number, number]): number {
  const drawn = length * zoom
  if (drawn <= size - 2 * PAD) return (size - drawn) / 2 - from * zoom
  const start = PAD - from * zoom
  if (!focus || (focus[0] + focus[1]) * zoom + start <= size - PAD) return start
  const end = size - PAD - (from + length) * zoom
  return Math.min(start, Math.max(end, size / 2 - (focus[0] + focus[1] / 2) * zoom))
}

/**
 * How the canvas opens: the whole pipeline when it stays readable, else at a readable zoom showing
 * the start, or the node that needs attention.
 */
export function openingView(nodes: FlowNodeType[], size: { w: number; h: number }, focusId?: string | null): View | null {
  if (!nodes.length || !size.w || !size.h) return null
  const map = new Map(nodes.map((n) => [n.id, n]))
  const boxes = nodes.map((n) => boxOfNode(n, (id) => map.get(id)))
  const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y))
  const w = Math.max(...boxes.map((b) => b.x + b.w)) - x0, h = Math.max(...boxes.map((b) => b.y + b.h)) - y0
  const zoom = Math.min(MAX_ZOOM * uiScale(), Math.max(READABLE_ZOOM * uiScale(), Math.min((size.w - 2 * PAD) / w, (size.h - 2 * PAD) / h)))
  const f = focusId ? boxes[nodes.findIndex((n) => n.id === focusId)] : undefined
  return { zoom, x: offset(size.w, x0, w, zoom, f && [f.x, f.w]), y: offset(size.h, y0, h, zoom, f && [f.y, f.h]) }
}

/** The smallest pan that brings `box` fully into view, or null when it already is. */
export function panInto(box: Box, view: View, size: { w: number; h: number }): View | null {
  const shift = (from: number, length: number, at: number, room: number) => {
    const a = from * view.zoom + at, b = a + length * view.zoom
    if (b > room - 16) return Math.max(room - 16 - b, 16 - a)
    return a < 16 ? 16 - a : 0
  }
  const dx = shift(box.x, box.w, view.x, size.w), dy = shift(box.y, box.h, view.y, size.h)
  return dx || dy ? { zoom: view.zoom, x: view.x + dx, y: view.y + dy } : null
}
