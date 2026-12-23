import { useReactFlow, useViewport } from '@xyflow/react'
import { LayoutGrid, Map as MapIcon, Maximize, Minus, Plus, Rows3 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tip } from '@/components/tip'
import type { FlowNodeDensity } from '../FlowNode'
import { FIT_ALL } from './fitView'

export function CanvasBar({ minimap, onMinimap, dirty, onAutoLayout, density, onDensity }: { minimap: boolean; onMinimap: () => void; dirty: boolean; onAutoLayout: () => void; density: FlowNodeDensity; onDensity: () => void }) {
  const rf = useReactFlow()
  const { zoom } = useViewport()
  const fit = () => rf.fitView({ ...FIT_ALL, duration: 250 })
  return (
    <div className="flex items-center gap-0.5 border border-border-strong bg-surface p-0.5 max-md:flex-wrap" role="toolbar" aria-label="Kontrol kanvas">
      <Tip content="Perkecil" side="top"><Button variant="ghost" size="icon-md" className="text-t2" onClick={() => rf.zoomOut({ duration: 150 })} aria-label="Perkecil"><Minus /></Button></Tip>
      <span className="min-w-[38px] text-center text-caption tabular-nums text-t3" aria-live="polite">{Math.round(zoom * 100)}%</span>
      <Tip content="Perbesar" side="top"><Button variant="ghost" size="icon-md" className="text-t2" onClick={() => rf.zoomIn({ duration: 150 })} aria-label="Perbesar"><Plus /></Button></Tip>
      <Tip content="Muat semua node di layar" side="top"><Button variant="ghost" size="icon-md" className="text-t2" onClick={fit} aria-label="Muat semua"><Maximize /></Button></Tip>
      <span className="mx-1 h-4 w-px bg-border" aria-hidden />
      <Tip content={minimap ? 'Sembunyikan peta mini' : 'Tampilkan peta mini'} side="top">
        <Button variant="ghost" size="icon-md" className="text-t2 aria-pressed:bg-raised aria-pressed:text-t1" onClick={onMinimap} aria-pressed={minimap} aria-label="Peta mini"><MapIcon /></Button>
      </Tip>
      <Tip content={density === 'detailed' ? 'Ringkas node (hanya nama dan status)' : 'Tampilkan detail node (baris, kolom, durasi)'} side="top">
        <Button variant="ghost" size="icon-md" className="text-t2 aria-pressed:bg-raised aria-pressed:text-t1" onClick={onDensity} aria-pressed={density === 'detailed'} aria-label="Detail node"><Rows3 /></Button>
      </Tip>
      <Tip content={dirty ? 'Kembalikan susunan otomatis' : 'Susunan sudah otomatis. Seret node untuk memindah.'} side="top">
        <Button variant="ghost" size="md" className="text-t2" onClick={() => { onAutoLayout(); window.setTimeout(fit, 30) }}><LayoutGrid />Rapikan</Button>
      </Tip>
    </div>
  )
}
