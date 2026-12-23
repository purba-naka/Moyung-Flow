import type { ReactNode } from 'react'

export type DecisionCardProps = {
  /** What the person is asked to do, as a question: "Setujui dataset v3?" */
  title: string
  /** One line on what it is about. Shown when folded too. */
  summary: ReactNode
  /** What it holds back and who decided last. Only when open. */
  meta?: ReactNode
  /** A warning sentence. Give it only for high-risk decisions. */
  risk?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The answer that lets work go on. Leave out when the answer is given inside `children`. */
  primary?: { label: string; onClick: () => void; disabled?: boolean }
  /** Offers "Minta perbaikan" and gets the note the person wrote. */
  onRequestFix?: (note: string) => void
  /** The answer is being sent. */
  busy?: boolean
  /** The evidence, or the form that answers. */
  children?: ReactNode
}
