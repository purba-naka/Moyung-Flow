import { createContext } from 'react'

/** Header slot in the side panel's tab row where the co-pilot puts its conversation actions (no second header bar). */
export const CopilotSlot = createContext<HTMLElement | null>(null)
