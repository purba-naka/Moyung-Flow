import type { ReactNode } from 'react'

export function Evidence({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t px-4 py-3 sm:px-5" aria-label={title}>
      <h3 className="m-0 mb-1.5 text-body font-bold text-t1">{title}</h3>
      {children}
    </section>
  )
}
