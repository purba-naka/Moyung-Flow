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

