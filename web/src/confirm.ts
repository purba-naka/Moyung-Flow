import type { ReactNode } from 'react'

export type ConfirmOptions = {
  title: string
  description?: ReactNode
  /** Optional list shown under the description, e.g. what approving will allow. */
  details?: string[]
  confirmLabel?: string
  cancelLabel?: string
  /** `danger` for destructive actions, `warning` for high-risk approvals. */
  tone?: 'default' | 'warning' | 'danger'
}

export type PendingConfirm = ConfirmOptions & { resolve: (ok: boolean) => void }

let push: ((p: PendingConfirm) => void) | null = null
export function setConfirmSink(fn: ((p: PendingConfirm) => void) | null) {
  push = fn
}

/** Promise-based replacement for window.confirm; rendered by <ConfirmHost/> (shadcn AlertDialog). */
export function confirm(opts: ConfirmOptions): Promise<boolean> {
  if (!push) return Promise.resolve(window.confirm(opts.title))
  return new Promise((resolve) => push!({ ...opts, resolve }))
}
