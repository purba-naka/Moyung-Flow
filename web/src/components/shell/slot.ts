import { createContext, useContext, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Where the open page puts its actions in the top line. Null outside the app shell (pages rendered alone in tests). */
export const TopActionsSlot = createContext<HTMLElement | null>(null)

/** Renders `children` in the top line, or in place when there is no shell around the page. */
export function TopActions({ children }: { children: ReactNode }): ReactNode {
  const slot = useContext(TopActionsSlot)
  return slot ? createPortal(children, slot) : children
}
