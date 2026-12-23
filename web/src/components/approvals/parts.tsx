import type { ReactNode } from 'react'

/** `quiet`: the only evidence on its card needs no heading, the card has just said what it is. */
export function Evidence({ title, quiet, children }: { title: string; quiet?: boolean; children: ReactNode }) {
  return (
    <section className="px-4 pb-4 sm:px-5" aria-label={title}>
      {!quiet && <h3 className="m-0 mb-1.5 text-body font-semibold text-t1">{title}</h3>}
      {children}
    </section>
  )
}
