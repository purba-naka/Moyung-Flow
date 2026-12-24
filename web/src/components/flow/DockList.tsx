import type { ReactNode } from 'react'
import { useNarrow } from '@/lib'
import { NativeSelect } from '@/ui'
import { cn } from '@/utils'

export type DockItem = {
  id: string; text: string
  icon?: ReactNode
  /** Quiet text at the end of the line, such as the time. */
  side?: string
  /** For screen readers and the phone list: what the icon says. */
  more?: string
}

/**
 * The shape of a tab in the panel under the canvas: what there is to choose on the left, the chosen one on
 * the right. With a single item there is nothing to choose, so the list is left out. Phones get a select.
 */
export function DockList({ label, items, value, onPick, foot, children }: {
  label: string; items: DockItem[]; value: string; onPick: (id: string) => void; foot?: ReactNode; children: ReactNode
}) {
  const narrow = useNarrow()
  const choose = items.length > 1
  return (
    <div className="flex min-h-0 flex-1 max-md:flex-col">
      {choose && !narrow && (
        <nav aria-label={label} className="w-[11.75rem] flex-none overflow-auto pr-1 pb-1.5 pl-1.5">
          <ul className="m-0 flex list-none flex-col p-0">
            {items.map((i) => {
              const on = i.id === value
              return (
                <li key={i.id}>
                  <button type="button" aria-current={on ? 'true' : undefined} onClick={() => onPick(i.id)}
                    className={cn('flex min-h-6 w-full cursor-pointer items-center gap-2 rounded-control border-0 bg-transparent px-2.5 py-0 text-left text-body text-t2 transition-colors hover:text-t1', on && 'bg-t1/[0.08] font-medium text-t1')}>
                    {i.icon}
                    <span className="min-w-0 flex-1 truncate" title={i.text}>{i.text}</span>
                    {i.side && <span className="flex-none text-caption font-normal text-t3 tabular-nums">{i.side}</span>}
                    {i.more && <span className="sr-only">{i.more}</span>}
                  </button>
                </li>
              )
            })}
          </ul>
          {foot}
        </nav>
      )}
      {choose && narrow && (
        <div className="flex-none px-4 pb-2">
          <NativeSelect aria-label={label} className="w-full" value={value} onChange={(e) => onPick(e.target.value)}>
            {items.map((i) => <option key={i.id} value={i.id}>{[i.text, i.side, i.more].filter(Boolean).join(', ')}</option>)}
          </NativeSelect>
        </div>
      )}
      <div className="min-h-0 min-w-0 flex-1 overflow-auto">{children}</div>
    </div>
  )
}
