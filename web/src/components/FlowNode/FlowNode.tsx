import { Handle, Position } from '@xyflow/react'
import { Copy, Plus, Trash2 } from 'lucide-react'
import { memo, useContext, type MouseEvent } from 'react'
import { fmtNum } from '../../lib'
import { KIND_LABEL, TXT } from '../../labels'
import { bareRule } from '../../nodeSummary'
import { cn } from '@/utils'
import { NodeIcon, StatusIcon } from './icons'
import { FlowActions } from './actions'
import { CATEGORY_LABEL, STATUS_LABEL, stateOf } from './meta'
import { typeMark } from './typeMark'
import type { FlowNodeCategory, FlowNodeData, FlowNodeProps, FlowNodeStatus } from './types'

/** Lines meet every node at this distance from its top, so neighbours are joined by a straight line. */
export const HANDLE_TOP = 15
const INPUT_TOP: Record<0 | 1 | 2, readonly number[]> = { 0: [], 1: [HANDLE_TOP], 2: [HANDLE_TOP - 6, HANDLE_TOP + 6] }

const SHAPE: Record<FlowNodeCategory, 'k-sheet' | 'k-step' | 'k-check' | 'k-tag'> = {
  source: 'k-sheet', ml: 'k-sheet', step: 'k-step', check: 'k-check', output: 'k-tag', load: 'k-tag',
}

/** States said in words on the drawing. A result needs no word: its row count is there. */
const stateWord = (d: FlowNodeData, s: FlowNodeStatus) => d.word ?? (s === 'ok' ? '' : STATUS_LABEL[s])

type PartProps = { data: FlowNodeData; status: FlowNodeStatus; detailed: boolean }

const problemOf = (d: FlowNodeData) => d.lines?.find((l) => l.tone === 'error' || l.tone === 'warn')
/** What the node does, or its problem, without words the drawing already says. */
const whatOf = (d: FlowNodeData) => {
  const text = (problemOf(d) ?? d.lines?.find((l) => l.tone !== 'ok'))?.text
  return text && bareRule(text).replace(new RegExp(`^(${TXT.skipped}:|${TXT.written} →|→) `), '')
}

/** The operation of a step: a stamp on the line, with its rule and what it did to the row count under it. */
function Operation({ data, detailed }: PartProps) {
  const kind = (data.subkind ?? '').toLowerCase()
  const what = whatOf(data)
  // With two inputs "rows in" is their sum, so a difference would say nothing true about the join.
  const diff = data.delta && data.inputs !== 2 ? data.delta.to - data.delta.from : 0
  return (
    <div className="op">
      <svg className="op-line" aria-hidden><line x1="0" y1="1" x2="100%" y2="1" /></svg>
      <span className="op-mark"><NodeIcon category="step" subkind={kind} /></span>
      {detailed && (
        <div className="op-text">
          <span className="op-name">{KIND_LABEL[kind] ?? data.subkind ?? CATEGORY_LABEL.step}</span>
          {what && <span className={cn('op-rule', problemOf(data) && 't-warn')} title={what}>{what}</span>}
          {diff !== 0 && <span className="op-diff">{diff < 0 ? '−' : '+'}{fmtNum(Math.abs(diff))} {TXT.rowsUnit}</span>}
        </div>
      )}
    </div>
  )
}

/** A table, drawn as the corner of a spreadsheet: name, first columns, row count. */
function Sheet({ data, status, detailed }: PartProps) {
  const cols = data.metrics?.columns
  const word = stateWord(data, status)
  return (
    <div className="sheet">
      <div className="nhead"><span className="nname" title={data.label}>{data.label}</span>{status !== 'ok' && status !== 'idle' && !data.word && <StatusIcon status={status} className="nstatus" />}</div>
      {detailed && (
        <div className="more">
          {data.columns?.map(([name, type]) => (
            <div key={name} className="ncol"><span className="ncol-name" title={name}>{name}</span><span className="ncol-type" title={type}>{typeMark(type)}</span></div>
          ))}
          <div className="nfoot">
            {data.rows != null && <span className="nrows">{fmtNum(data.rows)} {TXT.rowsUnit}</span>}
            {word ? <span className={cn('nstate', data.own ? 's-own' : `s-${status}`)}>{word}</span> : cols != null && <span>{cols} kolom</span>}
          </div>
          {data.category === 'source' && <div className="ntab" title={whatOf(data)}><span>{whatOf(data) ?? data.subkind}</span></div>}
        </div>
      )}
    </div>
  )
}

/** A check, stamped under the table it tests. */
function Stamp({ data, status, detailed }: PartProps) {
  const problem = problemOf(data)
  return (
    <div className="stamp">
      <div className="stamp-line"><StatusIcon status={status} className="nstatus" /><span className="nname" title={data.label}>{data.label}</span></div>
      {detailed && status === 'failed' && <div className="stamp-why" title={problem?.text}>{problem?.text ?? (data.rows != null ? TXT.badRows(fmtNum(data.rows)) : STATUS_LABEL.failed)}</div>}
    </div>
  )
}

/** Where data leaves the pipeline. Solid ink once it is really written; an outline until then. */
function Tag({ data, status, detailed }: PartProps) {
  const what = whatOf(data)
  const word = stateWord(data, status)
  return (
    <div className="tag">
      <div className="nhead"><NodeIcon category={data.category ?? 'output'} subkind="" className="tag-icon" /><span className="nname" title={data.label}>{data.label}</span></div>
      {detailed && (
        <div className="more">
          {what && <div className="tag-what" title={what}>{what}</div>}
          <div className="nfoot">
            {data.rows != null && <span className="nrows">{fmtNum(data.rows)} {TXT.rowsUnit}</span>}
            {word && <span className={cn('nstate', data.own ? 's-own' : `s-${status}`)}>{word}</span>}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * One item of the spec on the canvas. Data and operations look different: tables are sheets, a step is
 * a stamp on the line plus the sheet it makes, checks hang under their table, outputs are tags.
 * Status is never identity: only what failed is red, and it always has an icon or a word too.
 */
function FlowNodeImpl({ id, data, selected }: FlowNodeProps) {
  const act = useContext(FlowActions)
  const { label, detail, rows, inputs = 1, outputs = 1, dim, rel, size } = data
  const category = data.category ?? 'step'
  const subkind = (data.subkind ?? '').toLowerCase()
  const status = data.status ?? 'idle'
  const density = data.density === 'compact' ? 'compact' : 'detailed'
  const shape = SHAPE[category]
  const kindText = `${CATEGORY_LABEL[category]}${subkind && subkind !== category ? ` · ${subkind}` : ''}`
  const rowsText = rows != null && (category === 'check' ? TXT.badRows(fmtNum(rows)) : `${fmtNum(rows)} ${TXT.rowsUnit}`)
  const isTable = category === 'source' || category === 'step'
  const doing = (fn: (el: Element) => void) => (e: MouseEvent) => { e.stopPropagation(); fn(e.currentTarget) }
  const part: PartProps = { data, status, detailed: density === 'detailed' }

  return (
    <div
      className={cn('fnode', shape, density, `st-${status}`, selected && 'sel', data.loose && 'loose', data.own && 'own', dim && !selected && 'st-dim', rel && `r-${rel}`)}
      style={size && { width: size.w, height: size.h }}
      data-category={category}
      role="group"
      aria-label={[kindText, label, stateOf({ ...data, status }), rowsText].filter(Boolean).join(', ')}
      title={detail ? `${label}: ${detail}` : label}
    >
      {INPUT_TOP[inputs].map((top, i) => <Handle key={i} id={`in-${i}`} type="target" position={Position.Left} style={{ top }} />)}
      {rel && shape !== 'k-check' && <span className="rel">{rel === 'up' ? 'hulu' : 'hilir'}</span>}
      {shape === 'k-step' && <Operation {...part} />}
      {shape === 'k-check' ? <Stamp {...part} /> : shape === 'k-tag' ? <Tag {...part} /> : <Sheet {...part} />}
      {outputs > 0 && <Handle id="out" type="source" position={Position.Right} style={{ top: HANDLE_TOP }} />}
      {act && isTable && (
        <button type="button" className="nadd nodrag nopan tap-inset" aria-label="Tambah langkah" title="Tambah langkah" onClick={doing((el) => act.add(label, el))}><Plus aria-hidden /></button>
      )}
      {act && selected && (isTable || category === 'output') && (
        <div className="nacts nodrag nopan">
          {category === 'step' && <button type="button" className="tap-inset" aria-label="Gandakan" title="Gandakan" onClick={doing(() => act.duplicate(id))}><Copy aria-hidden /></button>}
          <button type="button" className="tap-inset" aria-label="Hapus" title="Hapus" onClick={doing(() => act.remove(id))}><Trash2 aria-hidden /></button>
        </div>
      )}
    </div>
  )
}

export const FlowNode = memo(FlowNodeImpl)
FlowNode.displayName = 'FlowNode'
