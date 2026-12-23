import { cn } from '@/utils'
import { NodeIcon } from './icons'
import type { FlowNodeCategory } from './types'

/** The canvas node reduced to a glyph: same geometry and accent per category, for tables and lists. */
export function KindMark({ category, kind, className }: { category: FlowNodeCategory; kind?: string; className?: string }) {
  return (
    <span className={cn('kmark', `c-${category}`, className)} data-category={category} aria-hidden>
      <NodeIcon category={category} subkind={(kind ?? '').replace(/^read_/, '')} />
    </span>
  )
}

/** Glyph plus the kind name: replaces coloured pills in "Jenis" columns. */
export function KindLabel({ category, kind }: { category: FlowNodeCategory; kind: string }) {
  return (
    <span className="inline-flex items-center gap-2 tabular-nums text-xs whitespace-nowrap text-t2">
      <KindMark category={category} kind={kind} />
      <span>{kind}</span>
    </span>
  )
}
