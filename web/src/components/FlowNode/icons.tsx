import {
  ArrowDownToLine, ArrowDownUp, ArrowUpRight, Ban, Brain, Calculator, CheckCircle2, Circle, CircleX, Clock, Loader, Columns3, Combine, CopyMinus, Database, DatabaseZap,
  Eraser, FileJson, FileSpreadsheet, Filter, Group, ListOrdered, ListTree, Merge, PencilLine, Rows3, ShieldCheck, Shuffle, Sigma, SplitSquareHorizontal, SquareDashed, SquareCheck, Type, type LucideIcon,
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
  select: SquareCheck, rename: PencilLine, sort: ArrowDownUp, derive: Calculator, cast: Type, dedupe: CopyMinus, drop_rows: Eraser, fill_down: ArrowDownToLine,
  fill_missing: SquareDashed, split_header_token: SplitSquareHorizontal, window: ListOrdered, unpivot_groups: Rows3, parse_hierarchy: ListTree,
}

export function NodeIcon({ category, subkind, className }: { category: FlowNodeCategory; subkind?: string; className?: string }) {
  const I = KIND_ICON[(subkind ?? '').toLowerCase()] ?? CATEGORY_ICON[category]
  return <I className={className} aria-hidden />
}

export function StatusIcon({ status, label, className }: { status: FlowNodeStatus; label?: string; className?: string }) {
  const I = STATUS_ICON[status]
  return label ? <I className={className} aria-label={label} /> : <I className={className} aria-hidden />
}
