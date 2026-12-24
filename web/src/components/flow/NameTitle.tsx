import { Pencil } from 'lucide-react'
import { useRef, useState } from 'react'

/**
 * The name at the top of the side panel, changed where it is read. It is a table or file name everywhere it is
 * used, so it only changes when the person is done typing.
 */
export function NameTitle({ label, value, rename }: { label: string; value: string; rename: (to: string) => void }) {
  const [text, setText] = useState(value)
  const box = useRef<HTMLInputElement>(null)
  const done = () => { const t = text.trim(); if (t && t !== value) rename(t); else setText(value) }
  return (
    <span className="group/name -ml-1.5 flex min-w-0 items-center">
      <input ref={box} aria-label={label} title={`${label}: huruf, angka, dan garis bawah`} spellCheck={false} value={text}
        onChange={(e) => setText(e.target.value)} onBlur={done}
        onKeyDown={(e) => { if (e.key === 'Enter') box.current?.blur(); if (e.key === 'Escape') { e.stopPropagation(); setText(value) } }}
        className="h-7 max-w-full min-w-16 field-sizing-content truncate rounded-control border border-transparent bg-transparent px-1.5 text-sm font-bold text-t1 outline-none hover:border-input focus:border-ring focus:bg-canvas focus:ring-[3px] focus:ring-ring/40" />
      <Pencil className="pointer-events-none ml-0.5 size-3 flex-none text-t3 transition-opacity group-focus-within/name:opacity-0 md:opacity-0 md:group-hover/name:opacity-100 md:group-focus-within/name:opacity-0" aria-hidden />
    </span>
  )
}
