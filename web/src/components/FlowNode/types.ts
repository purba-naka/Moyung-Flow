import type { Node, NodeProps } from '@xyflow/react'
import type { NodeDelta, SummaryLine } from '../../nodeSummary'

export type FlowNodeStatus = 'ok' | 'blocked' | 'waiting' | 'failed' | 'running' | 'idle'

export type FlowNodeCategory = 'source' | 'step' | 'check' | 'output' | 'load' | 'ml'

export type FlowNodeDensity = 'compact' | 'detailed'

/** Only what the last run actually reported for this table; absent fields are never shown. */
export type FlowNodeMetrics = { rowsIn?: number; rowsOut?: number; columns?: number; seconds?: number; badRows?: number }

export type FlowNodeData = {
  /** Drives the icon and accent colour. */
  category?: FlowNodeCategory
  /** Node kind inside the category (csv, filter, group_by, ...), picks a specific icon. */
  subkind?: string
  /** Overline: node family and kind, e.g. "source excel", "step unpivot". */
  kind: string
  /** Table id, shown in mono. */
  label: string
  /** One-line summary: range, config, path. */
  detail?: string
  /** Run state of this table. Defaults to "idle" (not run). */
  status?: FlowNodeStatus
  /** Rows out from the last run. */
  rows?: number
  /** Input ports on the left: 0 for sources, 2 for join/union. Default 1. */
  inputs?: 0 | 1 | 2
  /** Output port on the right: 0 for outputs and loads. Default 1. */
  outputs?: 0 | 1
  metrics?: FlowNodeMetrics
  /** Readable config / rule / destination lines, already formatted. */
  lines?: SummaryLine[]
  /** Rows in -> out when the count changed. */
  delta?: NodeDelta
  /** Writes somewhere (output): rows are "written", not "out". */
  sink?: boolean
  density?: FlowNodeDensity
  /** Not on the path of the selected node: drawn dimmed. */
  dim?: boolean
  /** Relation to the selected node: feeds it (up) or is fed by it (down). Independent of status. */
  rel?: 'up' | 'down'
}

export type FlowNodeType = Node<FlowNodeData, 'flow'>

export type FlowNodeProps = NodeProps<FlowNodeType>
