import { CircleAlert, LoaderCircle, Redo2, Save, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Kbd } from '@/components/ui/kbd'
import { Tip } from '@/components/tip'
import { cn } from '@/utils'

/** Says there are edits that are not a version yet, and what can be done with them. */
export function DraftBar({ active, summary, next, problems, checking, busy, stale, canUndo, canRedo, onUndo, onRedo, onProblem, onDiscard, onSave }: {
  /** False when undoing has come back to the saved version. */
  active: boolean
  summary: string
  /** The version number it will get. */
  next: number
  problems: number; checking: boolean; busy: boolean
  /** The version someone else saved meanwhile. */
  stale?: number
  canUndo: boolean; canRedo: boolean
  onUndo: () => void; onRedo: () => void; onProblem: () => void; onDiscard: () => void; onSave: () => void
}) {
  return (
    <div className="paper page-in mx-3 mt-1 mb-2 flex flex-none items-center gap-x-3 gap-y-1 py-2 pr-2 pl-4 text-body max-md:flex-wrap" role="region" aria-label="Draf">
      <div className="min-w-0 flex-1 max-md:order-1 max-md:min-w-[55%]">
        <span className="font-bold text-t1">{active ? 'Draf, belum disimpan' : 'Tidak ada perubahan'}</span>
        <span className="block truncate text-t2" title={summary}>{stale ? <span className="text-warning">v{stale} sudah disimpan sejak draf ini dimulai. </span> : null}{active ? summary : 'Sama dengan versi yang tersimpan.'}</span>
      </div>
      {problems > 0
        ? <Button variant="ghost" size="md" className="text-warning max-md:order-3 max-md:-ml-3" onClick={onProblem}><CircleAlert />{problems} belum lengkap</Button>
        : active && checking && <span className="inline-flex items-center gap-1.5 text-caption text-t3 max-md:order-3" role="status"><LoaderCircle className="size-3.5 animate-spin" aria-hidden />Memeriksa</span>}
      <div className="flex items-center max-md:order-2">
        <Tip content={<>Urungkan <Kbd>Ctrl Z</Kbd></>}><Button variant="ghost" size="icon-md" className="text-t2" aria-label="Urungkan" onClick={onUndo} disabled={!canUndo}><Undo2 /></Button></Tip>
        <Tip content={<>Ulangi <Kbd>Ctrl Y</Kbd></>}><Button variant="ghost" size="icon-md" className="text-t2" aria-label="Ulangi" onClick={onRedo} disabled={!canRedo}><Redo2 /></Button></Tip>
      </div>
      {active && <Button variant="ghost" size="md" className="text-t2 max-md:order-4 max-md:ml-auto" onClick={onDiscard} disabled={busy}>Buang</Button>}
      {active && <Button size="md" className={cn('max-md:order-5', problems > 0 && 'max-md:hidden')} onClick={onSave} disabled={busy || checking || problems > 0}><Save />{busy ? 'Menyimpan…' : `Simpan sebagai v${next}`}</Button>}
    </div>
  )
}
