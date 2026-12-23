import { ChevronDown, TriangleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/utils'
import type { DecisionCardProps } from './types'

/**
 * One decision that waits for a person: a line when folded; the evidence and the answer when open. The page
 * owns which card is open. What was typed inside survives folding, because the body stays mounted.
 */
export function DecisionCard({ title, summary, meta, risk, open, onOpenChange, foldable = true, primary, secondary, tools, onRequestFix, busy = false, children }: DecisionCardProps) {
  const id = useId()
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  // The card that is open when the page opens is simply there; only a later change unfolds.
  const [first] = useState(open)
  const [moved, setMoved] = useState(false)
  if (open !== first && !moved) setMoved(true)
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const ask = useRef<HTMLButtonElement>(null)
  const wasAsking = useRef(false)
  useEffect(() => {
    if (asking) field.current?.focus()
    else if (wasAsking.current) ask.current?.focus()
    wasAsking.current = asking
  }, [asking])
  const send = (e: FormEvent) => { e.preventDefault(); if (note.trim()) onRequestFix?.(note.trim()) }

  return (
    <article aria-labelledby={`${id}-title`} className="paper">
      <h2 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`${id}-body`}
          aria-labelledby={`${id}-title`}
          aria-describedby={`${id}-summary`}
          onClick={() => onOpenChange(!open)}
          className="flex min-h-11 w-full cursor-pointer items-start gap-3 border-0 bg-transparent px-4 py-3 text-left hover:bg-raised/60 sm:px-5"
        >
          <span className="min-w-0 flex-1">
            <span id={`${id}-title`} className="block text-title leading-snug font-bold break-words whitespace-pre-wrap text-t1">{title}</span>
            <span id={`${id}-summary`} className="mt-0.5 block text-body leading-snug font-normal text-t2">{open && meta ? meta : summary}</span>
          </span>
          {foldable && <ChevronDown className={cn('mt-0.5 size-4 flex-none text-t3 transition-transform duration-200', open && 'rotate-180')} aria-hidden />}
        </button>
      </h2>

      <div id={`${id}-body`} hidden={!open} className={moved ? 'fold' : undefined}>
        {opened && (
          <>
            {risk && (
              <p className="m-0 flex gap-2 px-4 pb-3 text-body text-t1 sm:px-5">
                <TriangleAlert className="mt-[3px] size-3.5 flex-none text-warning" aria-hidden /><span><b>Risiko tinggi.</b> {risk}</span>
              </p>
            )}
            {children}
            {(primary || secondary || onRequestFix || tools) && (
              <footer className="sticky bottom-0 border-t border-border/70 bg-surface px-4 py-3 sm:px-5">
                {asking ? (
                  <form onSubmit={send} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAsking(false) } }}>
                    <label htmlFor={`${id}-note`} className="mb-1.5 block text-body font-bold text-t1">Apa yang perlu diperbaiki?</label>
                    <Textarea id={`${id}-note`} ref={field} rows={2} value={note} onChange={(e) => setNote(e.target.value)} aria-describedby={`${id}-hint`}
                      placeholder="Contoh: Omzet harus dikurangi diskon dulu" className="min-h-16 bg-canvas text-body" />
                    <p id={`${id}-hint`} className="m-0 mt-1.5 text-caption text-t2">Co-pilot terbuka dengan catatan ini. Versi ini tetap belum disetujui.</p>
                    <div className="mt-2.5 flex flex-wrap justify-end gap-2">
                      <Button type="button" variant="ghost" size="md" onClick={() => setAsking(false)}>Batal</Button>
                      <Button type="submit" size="md" disabled={!note.trim()}>Lanjut ke Co-pilot</Button>
                    </div>
                  </form>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {tools && <div className="-ml-2.5 flex flex-wrap gap-0.5">{tools}</div>}
                    <span className="flex-1" aria-hidden />
                    {secondary && <Button variant="outline" size="md" onClick={secondary.onClick} disabled={busy}>{secondary.label}</Button>}
                    {onRequestFix && <Button ref={ask} variant="outline" size="md" onClick={() => setAsking(true)} disabled={busy}>Minta perbaikan</Button>}
                    {primary && <Button size="md" onClick={primary.onClick} disabled={busy || primary.disabled}>{busy ? 'Mengirim...' : primary.label}</Button>}
                  </div>
                )}
              </footer>
            )}
          </>
        )}
      </div>
    </article>
  )
}
