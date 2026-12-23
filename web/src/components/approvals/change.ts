import { Minus, Pencil, Plus, type LucideIcon } from 'lucide-react'
import { COPILOT_TEXT, KIND_LABEL } from '@/labels'
import type { Section, SpecItem } from '@/specChanges'

export const CHANGE: Record<'added' | 'changed' | 'removed', { icon: LucideIcon; tone: string; label: string }> = {
  added: { icon: Plus, tone: 'text-success', label: COPILOT_TEXT.change.added },
  changed: { icon: Pencil, tone: 'text-warning', label: COPILOT_TEXT.change.changed },
  removed: { icon: Minus, tone: 'text-error', label: COPILOT_TEXT.change.removed },
}

export const SECTION_LABEL: Record<Section, string> = { sources: 'Sumber', steps: 'Langkah', checks: 'Pemeriksaan', outputs: 'Output', other: 'Lainnya' }

export const kindLabel = (i: Pick<SpecItem, 'section' | 'kind'>) =>
  i.section === 'steps' ? KIND_LABEL[i.kind] ?? i.kind : `${SECTION_LABEL[i.section]}${i.kind ? ` ${i.kind}` : ''}`
