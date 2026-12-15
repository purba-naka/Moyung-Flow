import { Handle, NodeToolbar, Position } from '@xyflow/react'
import { ArrowRight, Bot, ListTree, SlidersHorizontal, Timer } from 'lucide-react'
import { memo, useContext } from 'react'
import { fmtDur, fmtNum } from '../../lib'
import { NodeIcon, StatusIcon } from './icons'
import { KIND_LABEL } from '../../labels'
import { CATEGORY_LABEL, NodeActions, STATUS_LABEL } from './meta'
import type { FlowNodeProps } from './types'

const INPUT_TOP: Record<0 | 1 | 2, readonly string[]> = { 0: [], 1: ['50%'], 2: ['38%', '66%'] }


/**
 * FlowNode
 *
 * One table of the pipeline. Compact: identity + state. Detailed: adds the config summary and,
 * when a run reported them, rows in/out, columns and duration. Below ~55% zoom the canvas hides the
 * secondary text (flow.css `.lod`); node size never changes, so nothing jumps.
 */
function FlowNodeImpl({ id, data, selected }: FlowNodeProps) {
  const { label, detail, rows, inputs = 1, outputs = 1, metrics, dim, rel, lines = [], delta } = data
  const category = data.category ?? 'step'
  const subkind = (data.subkind ?? '').toLowerCase()
  const status = data.status ?? 'idle'
  const detailed = data.density === 'detailed'
  const act = useContext(NodeActions)
  const rowsText = fmtNum(rows)
  const kindText = `${CATEGORY_LABEL[category]}${subkind && subkind !== category ? ` · ${subkind}` : ''}`
  const shortKind = category === 'step' && subkind ? (KIND_LABEL[subkind] ?? subkind.replace(/_/g, ' ')) : CATEGORY_LABEL[category]
  const issue = lines.find((l) => l.tone === 'error' || l.tone === 'warn')
  const summaryLine = lines.find((l) => l !== issue && l.tone !== 'ok')
  const relText = rel === 'up' ? 'hulu' : rel === 'down' ? 'hilir' : ''
  const summary = [kindText, label, STATUS_LABEL[status], rowsText && `${rowsText} baris`].filter(Boolean).join(', ')

  return (
    <div
      className={`fnode c-${category} st-${status}${selected ? ' sel' : ''}${dim && !selected ? ' st-dim' : ''}${rel ? ` r-${rel}` : ''}`}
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
      <div className="row1">
        <span className="ico"><NodeIcon category={category} subkind={subkind} /></span>
        <div className="titles">
          <div className="head">
            <span className="kind">{shortKind}</span>
            {relText && <span className="rel">{relText}</span>}
            <span className="badge" aria-hidden={!rowsText}>
              {rowsText && !detailed && <span className="n">{rowsText}</span>}
              <StatusIcon status={status} label={STATUS_LABEL[status]} />
              {detailed && status !== 'idle' && <span className="st">{STATUS_LABEL[status]}</span>}
            </span>
          </div>
          <div className="id" title={label}>{label}</div>
        </div>
      </div>
      {detailed && (
        <div className="more">
          {summaryLine && <div className="line" title={summaryLine.text}>{summaryLine.text}</div>}
          {issue && <div className={`line t-${issue.tone}`} title={issue.text}>{issue.text}</div>}
          {delta ? (
            <div className="delta" title={`${fmtNum(delta.from)} → ${fmtNum(delta.to)}${delta.dropped ? ` (${delta.dropped})` : ''}`}>
              <span>{fmtNum(delta.from)}</span><ArrowRight className="arrow" aria-hidden /><span>{fmtNum(delta.to)}</span>
              {delta.dropped && <span className="drop">{delta.dropped}</span>}
            </div>
          ) : rowsText ? (
            <div className="delta"><span>{rowsText}</span><span className="unit">baris</span></div>
          ) : null}
          <div className="foot">
            {metrics?.columns != null && <span>{metrics.columns} kolom</span>}
            {metrics?.seconds != null && <span className="inline-flex items-center gap-1"><Timer className="size-3" aria-hidden />{fmtDur(metrics.seconds)}</span>}
            {metrics?.columns == null && metrics?.seconds == null && <span>belum ada data run</span>}
          </div>
        </div>
      )}
      {outputs > 0 && <Handle id="out" type="source" position={Position.Right} />}
    </div>
  )
}

export const FlowNode = memo(FlowNodeImpl)
FlowNode.displayName = 'FlowNode'
