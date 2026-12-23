import {
  ArrowDownUp, ArrowUpRight, Ban, Brain, CheckCircle2, Circle, CircleX, Clock, Loader, Columns3, Combine, Database, DatabaseZap,
  FileJson, FileSpreadsheet, Filter, Group, Merge, Rows3, ShieldCheck, Shuffle, Sigma, type LucideIcon,
} from 'lucide-react'
import type { FlowNodeCategory, FlowNodeStatus } from './types'

const STATUS_ICON: Record<FlowNodeStatus, LucideIcon> = { ok: CheckCircle2, failed: CircleX, blocked: Ban, waiting: Clock, running: Loader, idle: Circle }

const CATEGORY_ICON: Record<FlowNodeCategory, LucideIcon> = {
  source: Database, step: Shuffle, check: ShieldCheck, output: ArrowUpRight, load: DatabaseZap, ml: Brain,
}

/** More specific icons for common kinds; anything else falls back to the category icon. */
const KIND_ICON: Record<string, LucideIcon> = {
  csv: FileSpreadsheet, tsv: FileSpreadsheet, xlsx: FileSpreadsheet, excel: FileSpreadsheet, parquet: Database, json: FileJson, jsonl: FileJson,
  filter: Filter, group_by: Group, aggregate: Sigma, join: Merge, union: Combine, unpivot: Rows3, pivot: Columns3,
  select: Columns3, rename: Columns3, sort: ArrowDownUp,
}

export function NodeIcon({ category, subkind, className }: { category: FlowNodeCategory; subkind?: string; className?: string }) {
  const I = KIND_ICON[(subkind ?? '').toLowerCase()] ?? CATEGORY_ICON[category]
  return <I className={className} aria-hidden />
}

export function StatusIcon({ status, label, className }: { status: FlowNodeStatus; label?: string; className?: string }) {
  const I = STATUS_ICON[status]
  return label ? <I className={className} aria-label={label} /> : <I className={className} aria-hidden />
}
