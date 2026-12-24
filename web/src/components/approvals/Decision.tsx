import { TriangleAlert } from 'lucide-react'
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'

export type DecisionProps = {
  /** What the person is asked to do, as a question: "Setujui pipeline v3?" */
  title: string
  /** One line on what it is about. */
  about: ReactNode
  /** A warning sentence. Give it only for high-risk decisions. */
  risk?: string
  /** The answer that lets work go on. Leave out when the answer is given inside `children`. */
  primary?: { label: string; onClick: () => void; disabled?: boolean }
  /** The other answer, before `primary`. */
  secondary?: { label: string; onClick: () => void }
  /** Ways to look closer, under the evidence. */
  tools?: ReactNode
  /** Offers "Minta perbaikan" and gets the note the person wrote. */
  onRequestFix?: (note: string) => void
  /** The answer is being sent. */
  busy?: boolean
  /** The evidence, or the form that answers. */
  children?: ReactNode
}

/** One decision that waits for a person: the question with its answers beside it, then the evidence. */
export function Decision({ title, about, risk, primary, secondary, tools, onRequestFix, busy = false, children }: DecisionProps) {
  const id = useId()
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
    <article aria-labelledby={`${id}-title`} aria-describedby={`${id}-about`} className="page-in">
      <header className="sticky top-0 z-10 flex flex-wrap items-center gap-x-6 gap-y-1.5 bg-surface px-4 pb-1.5">
        <div className="flex min-w-0 flex-1 basis-72 flex-wrap items-baseline gap-x-3">
          <h3 id={`${id}-title`} tabIndex={-1} className="m-0 text-sm leading-snug font-bold break-words whitespace-pre-wrap text-t1 outline-none">{title}</h3>
          <p id={`${id}-about`} className="m-0 text-body leading-snug text-t2">{about}</p>
        </div>
        {!asking && (primary || secondary || onRequestFix) && (
          <div className="flex flex-wrap items-center gap-1.5 max-md:w-full">
            {onRequestFix && <Button ref={ask} variant="ghost" size="md" className="text-t2 max-md:-ml-2.5" onClick={() => setAsking(true)} disabled={busy}>Minta perbaikan</Button>}
            {secondary && <Button variant="ghost" size="md" className="text-t2" onClick={secondary.onClick} disabled={busy}>{secondary.label}</Button>}
            {primary && <Button size="md" className="max-md:order-first max-md:w-full" onClick={primary.onClick} disabled={busy || primary.disabled}>{busy ? 'Mengirim...' : primary.label}</Button>}
          </div>
        )}
      </header>
      {asking ? (
        <form className="max-w-3xl px-4 pb-4" onSubmit={send} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setAsking(false) } }}>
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
        <>
          {risk && (
            <p className="m-0 flex gap-2 px-4 pb-1.5 text-body text-t1">
              <TriangleAlert className="mt-[3px] size-3.5 flex-none text-warning" aria-hidden /><span><b>Risiko tinggi.</b> {risk}</span>
            </p>
          )}
          {children}
          {tools && <div className="flex flex-wrap gap-0.5 px-1.5 pb-1.5">{tools}</div>}
        </>
      )}
    </article>
  )
}
