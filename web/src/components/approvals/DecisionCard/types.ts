import type { ReactNode } from 'react'

export type DecisionCardProps = {
  /** What the person is asked to do, as a question: "Setujui dataset v3?" */
  title: string
  /** One line on what it is about, for a folded card. */
  summary: ReactNode
  /** Takes the place of `summary` when open: the evidence below says what it is about, this says what waits for it. */
  meta?: ReactNode
  /** A warning sentence. Give it only for high-risk decisions. */
  risk?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** False for the only decision on the page: nothing to fold it for. */
  foldable?: boolean
  /** The answer that lets work go on. Leave out when the answer is given inside `children`. */
  primary?: { label: string; onClick: () => void; disabled?: boolean }
  /** The other answer, next to `primary`. */
  secondary?: { label: string; onClick: () => void }
  /** Ways to look closer, on the quiet side of the answers. */
  tools?: ReactNode
  /** Offers "Minta perbaikan" and gets the note the person wrote. */
  onRequestFix?: (note: string) => void
  /** The answer is being sent. */
  busy?: boolean
  /** The evidence, or the form that answers. */
  children?: ReactNode
}
