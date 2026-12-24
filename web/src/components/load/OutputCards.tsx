import { Check, CircleAlert, Clock, LoaderCircle, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { RunReport } from '@/api'
import { fmtNum } from '@/lib'
import type { SendState } from '@/sendModel'
import { cn } from '@/utils'

/** One output: written (`out`), held back by failed checks (`held`), or not made yet (neither). */
export type Item = { name: string; out?: RunReport['outputs'][number]; held?: string[]; state?: SendState; table?: string }

function stateLine(i: Item): { text: string; tone?: string; icon?: LucideIcon } {
  if (i.held) return { text: 'Ditahan, pemeriksaan gagal', tone: 'text-error', icon: CircleAlert }
  const s = i.state
  if (!i.out || !s) return { text: 'Belum dibuat' }
  switch (s.kind) {
    case 'done': return { text: `Sudah masuk ${s.record.table}`, tone: 'text-success', icon: Check }
    case 'failed': return { text: `Gagal masuk ke ${s.record.table}`, tone: 'text-error', icon: CircleAlert }
    case 'sending': return { text: `Sedang dikirim ke ${i.table}`, icon: LoaderCircle }
    case 'waiting': return { text: 'Hasil pengiriman belum dicatat', tone: 'text-warning', icon: Clock }
    case 'old': return { text: `Yang ada di ${i.table ?? 'database'} masih hasil lama`, tone: 'text-warning', icon: TriangleAlert }
    case 'todo': return { text: `Belum dikirim ke ${i.table}` }
    default: return { text: 'Tersimpan sebagai file' }
  }
}

/** Every output with its size and where it stands; the chosen one is shown below. */
export function OutputCards({ items, chosen, onChoose }: { items: Item[]; chosen?: string; onChoose: (name: string) => void }) {
  return (
    <div role="group" aria-label="Pilih hasil" className="page-in mt-3 grid grid-cols-[repeat(auto-fit,minmax(16.25rem,1fr))] gap-2 max-md:-mx-4 max-md:flex max-md:overflow-x-auto max-md:px-4 max-md:pb-1">
      {items.map((i) => {
        const on = i.name === chosen
        const { text, tone, icon: Icon } = stateLine(i)
        return (
          <button key={i.name} type="button" aria-pressed={on} onClick={() => onChoose(i.name)}
            className={cn('paper min-w-0 cursor-pointer border-[1.5px] px-3.5 py-2 text-left text-body transition-colors duration-200 max-md:flex-[1_0_16.25rem]',
              on ? 'border-t3' : 'border-transparent bg-surface/55 shadow-none hover:bg-surface')}>
            <span className="flex flex-wrap items-baseline gap-x-3">
              <span className="min-w-0 flex-1 truncate font-bold text-t1" title={i.name}>{i.name}</span>
              {i.out && <span className="text-t2 tabular-nums">{fmtNum(i.out.rows)} baris, {i.out.columns} kolom</span>}
            </span>
            <span className={cn('mt-0.5 flex items-center gap-1.5', tone ?? 'text-t2')}>{Icon && <Icon className={cn('size-3.5 flex-none', Icon === LoaderCircle && 'animate-spin')} aria-hidden />}<span className="min-w-0 truncate">{text}</span></span>
          </button>
        )
      })}
    </div>
  )
}
