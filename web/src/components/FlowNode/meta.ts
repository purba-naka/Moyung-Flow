import { createContext } from 'react'

export { CATEGORY_LABEL, STATUS_LABEL } from '../../labels'

/** What the selected-node toolbar can do. Provided by the page; the node itself stays presentational. */
export type NodeAction = 'properties' | 'execution' | 'copilot'
export const NodeActions = createContext<((action: NodeAction, nodeId: string) => void) | null>(null)
