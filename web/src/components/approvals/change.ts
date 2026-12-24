import { Minus, Pencil, Plus, type LucideIcon } from 'lucide-react'
import { COPILOT_TEXT } from '@/labels'

export const CHANGE: Record<'added' | 'changed' | 'removed', { icon: LucideIcon; tone: string; label: string }> = {
  added: { icon: Plus, tone: 'text-success', label: COPILOT_TEXT.change.added },
  changed: { icon: Pencil, tone: 'text-warning', label: COPILOT_TEXT.change.changed },
  removed: { icon: Minus, tone: 'text-error', label: COPILOT_TEXT.change.removed },
}
