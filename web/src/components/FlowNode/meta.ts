import { STATUS_LABEL } from '../../labels'
import type { FlowNodeData } from './types'

export { CATEGORY_LABEL, STATUS_LABEL } from '../../labels'

/** The state of a node in words; a draft has its own. */
export const stateOf = (d: FlowNodeData) => d.word ?? STATUS_LABEL[d.status ?? 'idle']
