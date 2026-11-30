import { Handle, Position } from '@xyflow/react'
import {
  ArrowDownUp, ArrowUpRight, Brain, Columns3, Combine, Database, DatabaseZap, FileJson, FileSpreadsheet, Filter, Group,
  Merge, Rows3, ShieldCheck, Shuffle, Sigma, type LucideIcon,
} from 'lucide-react'
import { memo } from 'react'
import { fmtNum } from '../../lib'
import { Status } from '../../ui'
import type { FlowNodeCategory, FlowNodeProps, FlowNodeStatus } from './types'

const STATUS_LABEL: Record<FlowNodeStatus, string> = {
  ok: 'ok',
  blocked: 'ditahan',
  waiting: 'menunggu persetujuan',
  failed: 'gagal',
  idle: 'belum dijalankan',
}

const CATEGORY_LABEL: Record<FlowNodeCategory, string> = {
  source: 'Sumber', step: 'Transformasi', check: 'Pemeriksaan', output: 'Output', load: 'Muat', ml: 'ML',
}

const CATEGORY_ICON: Record<FlowNodeCategory, LucideIcon> = {
  source: Database, step: Shuffle, check: ShieldCheck, output: ArrowUpRight, load: DatabaseZap, ml: Brain,
}

/** More specific icons for common kinds; anything else falls back to the category icon. */
const KIND_ICON: Record<string, LucideIcon> = {
  csv: FileSpreadsheet, tsv: FileSpreadsheet, xlsx: FileSpreadsheet, excel: FileSpreadsheet, parquet: Database, json: FileJson, jsonl: FileJson,
  filter: Filter, group_by: Group, aggregate: Sigma, join: Merge, union: Combine, unpivot: Rows3, pivot: Columns3,
  select: Columns3, rename: Columns3, sort: ArrowDownUp,
}

const INPUT_TOP: Record<0 | 1 | 2, readonly string[]> = { 0: [], 1: ['50%'], 2: ['38%', '66%'] }

/**
 * FlowNode
 *
 * One table of the pipeline: category icon + accent, id, detail, run state and rows.
 * Stateless: everything comes from `data`; selection comes from React Flow.
 */
function FlowNodeImpl({ data, selected }: FlowNodeProps) {
  const { label, detail, rows, inputs = 1, outputs = 1 } = data
  const category = data.category ?? 'step'
  const subkind = (data.subkind ?? '').toLowerCase()
  const status = data.status ?? 'idle'
  const Icon = KIND_ICON[subkind] ?? CATEGORY_ICON[category]
  const rowsText = fmtNum(rows)
  const kindText = `${CATEGORY_LABEL[category]}${subkind && subkind !== category ? ` · ${subkind}` : ''}`
  const summary = [kindText, label, STATUS_LABEL[status], rowsText && `${rowsText} baris`].filter(Boolean).join(', ')

  return (
    <div
      className={`fnode c-${category} st-${status}${selected ? ' sel' : ''}`}
      role="group"
      aria-label={summary}
      title={detail ? `${label}: ${detail}` : label}
    >
      {INPUT_TOP[inputs].map((top, i) => (
        <Handle key={i} id={`in-${i}`} type="target" position={Position.Left} style={{ top }} />
      ))}
      <div className="body">
        <div className="head-row">
          <span className="ico"><Icon aria-hidden /></span>
          <span className="kind">{kindText}</span>
        </div>
        <div className="id">{label}</div>
        {detail && <div className="detail">{detail}</div>}
      </div>
      <div className="foot">
        <Status s={status} className="text-[11px]">{STATUS_LABEL[status]}</Status>
        {rowsText && <span className="font-mono text-[11px] text-t3 tabular-nums">{rowsText}</span>}
      </div>
      {outputs > 0 && <Handle id="out" type="source" position={Position.Right} />}
    </div>
  )
}

export const FlowNode = memo(FlowNodeImpl)
FlowNode.displayName = 'FlowNode'
