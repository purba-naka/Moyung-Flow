import { useState } from 'react'
import { Button } from '@/components/ui/button'

export const ROW_CAP = 200

/** First ROW_CAP rows until the user asks for all; `more` renders the button (null when nothing is hidden). */
export function useRowCap<T>(rows: T[], cap = ROW_CAP) {
  const [all, setAll] = useState(false)
  const hidden = !all && rows.length > cap
  return {
    visible: hidden ? rows.slice(0, cap) : rows,
    more: hidden ? (
      <div className="flex items-center justify-center gap-3 border-t px-3 py-2 text-xs text-t3">
        <span>{cap} dari {rows.length} baris ditampilkan</span>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => setAll(true)}>Tampilkan semua ({rows.length})</Button>
      </div>
    ) : null,
  }
}
