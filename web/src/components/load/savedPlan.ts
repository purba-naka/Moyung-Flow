import { useState } from 'react'
import type { Platform, SavedPlan } from '@/sendModel'

function read<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null } catch { return null }
}

/** The SQL last made for this project. The server does not keep it, and running it can take longer than this page stays open. */
export function useSavedPlan(job: string): [SavedPlan | null, (p: SavedPlan) => void] {
  const key = `mf-plan:${job}`
  const [plan, setPlan] = useState(() => read<SavedPlan>(key))
  return [plan, (p) => { localStorage.setItem(key, JSON.stringify(p)); setPlan(p) }]
}

/** Names, not secrets: where the person sent things last time. */
export type Address = { platform: Platform; database: string; schema: string; stage: string }
export const lastAddress = (job: string): Address => ({ platform: 'snowflake', database: '', schema: '', stage: '', ...read<Address>(`mf-send:${job}`) })
export const keepAddress = (job: string, a: Address) => localStorage.setItem(`mf-send:${job}`, JSON.stringify(a))
