import { ArrowUpRight, Search } from 'lucide-react'
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover'
import { cn } from '@/utils'
import { useNarrow } from '../../lib'
import { OPERATIONS, type Operation } from '../../operations'
import { words } from '../../plainSpec'
import { NodeIcon } from '../FlowNode/icons'

/** Where the list was asked for: the table to continue from, and the button to open it next to. */
export type PickAt = { table: string; el: Element }
type Item = Pick<Operation, 'node' | 'label' | 'about' | 'find'>

const OUTPUT: Item = { node: 'output', label: 'Tulis ke file', about: 'Simpan tabel ini sebagai hasil.', find: 'output simpan ekspor hasil csv parquet' }

/** Everything that can be done to a table, searchable. Choosing one adds it, already connected. */
export function OperationPicker({ at, readers, onPick, onClose }: { at: PickAt | null; readers: string[]; onPick: (node: string, between: boolean) => void; onClose: () => void }) {
  const narrow = useNarrow()
  const anchor = useMemo(() => ({ current: at?.el ?? null }), [at])
  return (
    <Popover open={!!at} onOpenChange={(o) => { if (!o) onClose() }}>
      <PopoverAnchor virtualRef={anchor as React.RefObject<Element>} />
      <PopoverContent align="start" side={narrow ? 'bottom' : 'right'} collisionPadding={12} aria-label="Tambah langkah" className="flex max-h-[min(30rem,var(--radix-popover-content-available-height))] w-[min(22.5rem,calc(100vw-24px))] flex-col p-0">
        {at && <List key={at.table} table={at.table} readers={readers} onPick={onPick} />}
      </PopoverContent>
    </Popover>
  )
}

function List({ table, readers, onPick }: { table: string; readers: string[]; onPick: (node: string, between: boolean) => void }) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const [between, setBetween] = useState(true)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const groups = useMemo(() => {
    const terms = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const all: [string, Item[]][] = [...OPERATIONS, ['Selesai', [OUTPUT]]]
    return all.map(([g, ops]) => [g, ops.filter((o) => terms.every((t) => `${o.label} ${o.about} ${o.find}`.toLowerCase().includes(t)))] as const).filter(([, ops]) => ops.length)
  }, [q])
  const flat = groups.flatMap(([, ops]) => ops)
  const move = (to: number) => {
    const next = Math.min(Math.max(to, 0), flat.length - 1)
    setActive(next)
    list.current?.querySelector(`[data-at="${next}"]`)?.scrollIntoView({ block: 'nearest' })
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(active + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(active - 1) }
    else if (e.key === 'Enter' && flat[active]) { e.preventDefault(); onPick(flat[active].node, between) }
  }
  return (
    <>
      <div className="flex flex-none items-center gap-2 border-b px-3">
        <Search className="size-4 text-t3" aria-hidden />
        <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActive(0) }} onKeyDown={onKey} placeholder={`Lakukan apa pada ${table}?`} aria-label="Cari operasi"
          role="combobox" aria-expanded aria-controls={id} aria-activedescendant={flat[active] ? `${id}-${active}` : undefined}
          className="h-11 min-w-0 flex-1 border-0 bg-transparent text-body text-t1 outline-none placeholder:text-t3" />
      </div>
      <div ref={list} id={id} role="listbox" aria-label="Operasi" className="min-h-0 flex-1 overflow-auto p-1.5">
        {groups.map(([g, ops]) => (
          <div key={g} role="group" aria-label={g}>
            <div className="px-2 pt-2 pb-1 text-caption font-medium text-t3">{g}</div>
            {ops.map((o) => {
              const i = flat.indexOf(o)
              return (
                <div key={o.node} id={`${id}-${i}`} data-at={i} role="option" aria-selected={i === active} onMouseMove={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(o.node, between)}
                  className={cn('flex cursor-pointer items-center gap-3 rounded-control px-2 py-1.5 max-md:min-h-11', i === active && 'bg-raised')}>
                  <span className="grid size-5 flex-none place-items-center text-t2 [&>svg]:size-4">{o.node === 'output' ? <ArrowUpRight aria-hidden /> : <NodeIcon category="step" subkind={o.node} />}</span>
                  <span className="min-w-0"><span className="block text-body font-medium text-t1">{o.label}</span><span className="block text-caption text-t3">{o.about}</span></span>
                </div>
              )
            })}
          </div>
        ))}
        {!flat.length && <p className="m-0 px-2 py-3 text-body text-t2">Tidak ada operasi yang cocok dengan “{q.trim()}”.</p>}
      </div>
      {readers.length > 0 && flat[active]?.node !== 'output' && (
        <label className="flex flex-none cursor-pointer items-start gap-2.5 border-t px-3 py-2.5 text-body text-t1">
          <input type="checkbox" checked={between} onChange={(e) => setBetween(e.target.checked)} className="mt-0.5 size-4 accent-[var(--primary-fill)]" />
          <span>{words(readers, 3)} ikut memakai hasilnya<span className="block text-caption text-t3">{between ? 'Langkah ini disisipkan di antaranya.' : 'Langkah ini menjadi cabang baru.'}</span></span>
        </label>
      )}
    </>
  )
}
