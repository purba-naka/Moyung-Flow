import { useReactFlow } from '@xyflow/react'
import { Search, X } from 'lucide-react'
import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tip } from '@/components/tip'
import { cn } from '@/utils'
import { absolutePosition } from '../../flowLayout'
import { useKey } from '../../lib'
import { CATEGORY_LABEL, STATUS_LABEL } from '../FlowNode/meta'
import { NodeIcon, StatusIcon } from '../FlowNode/icons'
import type { FlowNodeType } from '../FlowNode'

const MAX = 50

/** Text a node can be found by: id, name, kind, and the summary (source file, output path, rule). */
function haystack(n: FlowNodeType) {
  const d = n.data
  return [n.id, d.label, d.kind, d.subkind, d.category && CATEGORY_LABEL[d.category], d.detail].filter(Boolean).join(' ').toLowerCase()
}

/**
 * Search over the whole graph (including nodes virtualized off-screen). Enter selects and centres the
 * match; selection goes through `onPick`, which keeps the dirty-form confirmation of the page.
 */
export function NodeSearch({ nodes, onPick }: { nodes: FlowNodeType[]; onPick: (id: string) => Promise<boolean> | boolean | void }) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const rf = useReactFlow()
  const listId = useId()

  const index = useMemo(() => nodes.map((n) => ({ n, text: haystack(n) })), [nodes])
  const results = useMemo(() => {
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) return []
    return index.filter(({ text }) => terms.every((t) => text.includes(t))).map(({ n }) => n)
  }, [index, q])

  const show = useCallback(() => { setOpen(true); window.setTimeout(() => input.current?.focus(), 0) }, [])
  const close = useCallback(() => { setOpen(false); setQ(''); window.setTimeout(() => trigger.current?.focus(), 0) }, [])
  useKey('/', show, !open)

  const pick = async (n: FlowNodeType) => {
    const ok = await onPick(n.id)
    if (ok === false) return
    const at = absolutePosition(n, (id) => nodes.find((m) => m.id === id))
    rf.setCenter(at.x + (n.data.size?.w ?? 0) / 2, at.y + (n.data.size?.h ?? 0) / 2, { zoom: Math.max(rf.getZoom(), 0.9), duration: 250 })
    setOpen(false); setQ('')
  }

  if (!open) {
    return (
      <Tip content={<>Cari node menurut nama, jenis, atau file <Kbd>/</Kbd></>} side="bottom">
        <Button ref={trigger} variant="outline" size="icon-md" className="bg-surface text-t2" onClick={show}>
          <Search /><span className="sr-only">Cari node ({nodes.length})</span>
        </Button>
      </Tip>
    )
  }

  const shown = results.slice(0, MAX)
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(a + 1, shown.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter' && shown[active]) { e.preventDefault(); void pick(shown[active]) }
  }
  return (
    <div className="w-[min(360px,calc(100vw-32px))] overflow-hidden rounded-panel border border-border-strong bg-surface shadow-[var(--shadow-pop)]" role="search" aria-label="Cari node">
      <div className="flex items-center gap-2 border-b px-2.5">
        <Search className="size-4 text-t3" aria-hidden />
        <input
          ref={input} value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }} onKeyDown={onKey}
          placeholder="Nama, jenis, file sumber, output..." aria-label="Cari node"
          role="combobox" aria-expanded={shown.length > 0} aria-controls={listId}
          aria-activedescendant={shown[active] ? `${listId}-${active}` : undefined}
          className="h-9 min-w-0 flex-1 bg-transparent text-body text-t1 outline-none placeholder:text-t3"
        />
        {q && <span className=" text-caption text-t3 tabular-nums" aria-live="polite">{results.length} hasil</span>}
        <Button variant="ghost" size="icon-sm" className="size-7 text-t3" aria-label="Tutup pencarian" onClick={close}><X /></Button>
      </div>
      {q.trim() && (shown.length ? (
        <ul id={listId} role="listbox" aria-label="Hasil pencarian node" className="m-0 max-h-72 list-none overflow-auto p-1">
          {shown.map((n, i) => (
            <li key={n.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => { e.preventDefault(); void pick(n) }}
              className={cn('flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5', i === active && 'bg-raised')}>
              <span className="grid size-5 flex-none place-items-center text-t2"><NodeIcon category={n.data.category ?? 'step'} subkind={n.data.subkind ?? ''} /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-body font-medium text-t1">{n.data.label}</span>
                <span className="block truncate text-caption text-t3">{CATEGORY_LABEL[n.data.category ?? 'step']}{n.data.detail ? ` · ${n.data.detail}` : ''}</span>
              </span>
              <span className="flex-none" style={{ color: `var(--state-${n.data.status ?? 'idle'})` }}><StatusIcon status={n.data.status ?? 'idle'} label={STATUS_LABEL[n.data.status ?? 'idle']} className="size-4" /></span>
            </li>
          ))}
          {results.length > MAX && <li className="px-2 py-1 text-caption text-t3">{results.length - MAX} hasil lain, perjelas kata kunci.</li>}
        </ul>
      ) : (
        <div className="px-3 py-3 text-body text-t2">Tidak ada node yang cocok dengan “{q.trim()}”. Coba nama tabel, jenis (filter, join), atau nama file.</div>
      ))}
    </div>
  )
}
