import { Handle, NodeToolbar, Position } from '@xyflow/react'
import { Bot, ListTree, SlidersHorizontal } from 'lucide-react'
import { memo, useContext } from 'react'
import { fmtDur, fmtNum } from '../../lib'
import { TXT } from '../../labels'
import { BaseNode, NodeStatusIndicator } from './BaseNode'
import { NodeIcon } from './icons'
import { CATEGORY_LABEL, NodeActions, STATUS_LABEL } from './meta'
import type { FlowNodeProps } from './types'

/** Handles sit at a fixed distance from the top, so edges between aligned nodes stay straight. */
export const HANDLE_TOP = 15
const INPUT_TOP: Record<0 | 1 | 2, readonly number[]> = { 0: [], 1: [HANDLE_TOP], 2: [HANDLE_TOP - 6, HANDLE_TOP + 6] }

/** Only these states are spelled out on the node; a finished node is just its icon. */
const SPELLED = new Set(['failed', 'running', 'blocked', 'waiting', 'idle'])

/**
 * FlowNode: at most three lines.
 *   1. icon, name, status icon
 *   2. what it does (config rule, or the problem when there is one)
 *   3. rows, rows dropped, duration; or the state when there is no result
 * Everything else (columns, percentages, file names) lives in the Detail panel.
 * Below ~55% zoom the canvas hides lines 2 and 3 (flow.css `.lod`); node size never changes.
 */
function FlowNodeImpl({ id, data, selected }: FlowNodeProps) {
  const { label, detail, rows, inputs = 1, outputs = 1, metrics, dim, rel, lines = [], delta } = data
  const category = data.category ?? 'step'
  const subkind = (data.subkind ?? '').toLowerCase()
  const status = data.status ?? 'idle'
  const density = data.density === 'compact' ? 'compact' : 'detailed'
  const act = useContext(NodeActions)
  const issue = lines.find((l) => l.tone === 'error' || l.tone === 'warn')
  const what = (issue ?? lines.find((l) => l.tone !== 'ok'))?.text.replace(new RegExp(`^${TXT.condition}: `), '')
  const dropped = delta && delta.from > delta.to ? `-${fmtNum(delta.from - delta.to)}` : ''
  const facts = [rows != null && (category === 'check' ? TXT.badRows(fmtNum(rows)) : `${fmtNum(rows)} ${TXT.rowsUnit}`), dropped, metrics?.seconds != null && fmtDur(metrics.seconds)].filter(Boolean)
  const spelled = SPELLED.has(status) ? STATUS_LABEL[status] : ''
  const relText = rel === 'up' ? 'hulu' : rel === 'down' ? 'hilir' : ''
  const kindText = `${CATEGORY_LABEL[category]}${subkind && subkind !== category ? ` · ${subkind}` : ''}`
  const summary = [kindText, label, STATUS_LABEL[status], rows != null && `${fmtNum(rows)} ${TXT.rowsUnit}`].filter(Boolean).join(', ')

  return (
    <BaseNode
      status={status}
      density={density}
      selected={selected}
      dim={dim}
      rel={rel}
      data-category={category}
      role="group"
      aria-label={summary}
      title={detail ? `${label}: ${detail}` : label}
    >
      {act && (
        <NodeToolbar isVisible={selected} position={Position.Top} offset={8}>
          <div className="ntool nodrag nopan" onClick={(e) => e.stopPropagation()} role="toolbar" aria-label={`Aksi ${label}`}>
            <button type="button" onClick={() => act('properties', id)}><SlidersHorizontal aria-hidden />Konfigurasi</button>
            <button type="button" onClick={() => act('execution', id)}><ListTree aria-hidden />Eksekusi terakhir</button>
            <button type="button" onClick={() => act('copilot', id)}><Bot aria-hidden />Tanya co-pilot</button>
          </div>
        </NodeToolbar>
      )}
      {INPUT_TOP[inputs].map((top, i) => (
        <Handle key={i} id={`in-${i}`} type="target" position={Position.Left} style={{ top }} />
      ))}
      <div className="nhead">
        <span className="nico"><NodeIcon category={category} subkind={subkind} /></span>
        <span className="nname" title={label}>{label}</span>
        {relText && <span className="rel">{relText}</span>}
        <NodeStatusIndicator status={status} />
      </div>
      {density === 'detailed' && (
        <div className="more">
          <div className={issue?.tone === 'error' ? 'nline t-error' : issue ? 'nline t-warn' : 'nline'} title={what}>{what ?? CATEGORY_LABEL[category]}</div>
          <div className="nline nfacts">
            {spelled && <span className={`nstate s-${status}`}>{spelled}</span>}
            {facts.map((f, i) => <span key={i} className="num">{f}</span>)}
          </div>
        </div>
      )}
      {outputs > 0 && <Handle id="out" type="source" position={Position.Right} style={{ top: HANDLE_TOP }} />}
    </BaseNode>
  )
}

export const FlowNode = memo(FlowNodeImpl)
FlowNode.displayName = 'FlowNode'
