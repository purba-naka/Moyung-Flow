import { Info } from 'lucide-react'
import type { ReactNode } from 'react'
import { Tip } from '@/components/tip'
import { cn } from '@/utils'

/** The label column of the side panel: settings, facts and forms all line up on it. */
export const PROP = 'grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-3'

/** An explanation behind an icon on a desktop; plain text on a touch screen, which has no hover. */
export function Hint({ text }: { text: string }) {
  return (
    <>
      <Tip content={text}><span tabIndex={0} role="img" aria-label={text} className="block flex-none rounded-full text-t3 hover:text-t1 max-md:hidden"><Info className="size-3.5" aria-hidden /></span></Tip>
      <span className="text-caption text-t3 md:hidden">{text}</span>
    </>
  )
}

/**
 * One setting in the side panel: its label beside the control, or above it (`stack`) when the control needs the
 * whole width. The hint waits behind an icon; on a touch screen, which has no hover, it is simply there.
 */
export function Prop({ label, hint, error, htmlFor, stack, children }: { label: string; hint?: string; error?: string; htmlFor?: string; stack?: boolean; children: ReactNode }) {
  return (
    <div className={stack ? 'flex flex-col gap-1' : PROP}>
      <div className={cn('min-w-0 text-body leading-tight text-t2', !stack && 'self-start pt-[calc((var(--control-h)-1.25em)/2)] max-md:pt-[0.8125rem]')}>
        <label htmlFor={htmlFor}>{label}</label>
        {hint && <span className="ml-1 inline-block align-[-0.15em] max-md:hidden"><Hint text={hint} /></span>}
      </div>
      <div className="flex min-w-0 flex-col justify-center gap-1">
        {children}
        {hint && <span className="text-caption text-t3 md:hidden">{hint}</span>}
        {error && <span className="text-caption text-error" role="alert">{error}</span>}
      </div>
    </div>
  )
}
