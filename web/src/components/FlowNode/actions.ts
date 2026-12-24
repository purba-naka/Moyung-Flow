import { createContext } from 'react'

/** What a node on the canvas can start. Absent where the drawing is only looked at. */
export type NodeActions = {
  add: (table: string, from: Element) => void
  duplicate: (nodeId: string) => void
  remove: (nodeId: string) => void
}
export const FlowActions = createContext<NodeActions | null>(null)
