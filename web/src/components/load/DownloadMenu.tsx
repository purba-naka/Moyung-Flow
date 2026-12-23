import { Download } from 'lucide-react'
import { useState } from 'react'
import { api, type DownloadFormat } from '@/api'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

const EXCEL_ROWS = 1_048_575
const FORMATS: [DownloadFormat, string, string][] = [
  ['xlsx', 'Excel', 'untuk dibuka dan dibagikan'],
  ['csv', 'CSV', 'dipisah koma, judul kolom di baris pertama'],
  ['original', 'File asli', 'persis seperti yang ditulis pipeline'],
]

export function DownloadMenu({ jobId, name, rows }: { jobId: string; name: string; rows: number }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button size="md" className="flex-none" aria-label={`Unduh ${name}`}><Download />Unduh</Button></PopoverTrigger>
      <PopoverContent align="end" className="w-72 rounded-control p-1">
        <ul className="m-0 list-none p-0" aria-label="Format unduhan">
          {FORMATS.map(([f, label, hint]) => (
            <li key={f}>
              {f === 'xlsx' && rows > EXCEL_ROWS ? (
                <span className="block px-3 py-2 text-t3"><span className="block text-body">{label}</span><span className="block text-caption">Barisnya terlalu banyak untuk Excel. Pakai CSV.</span></span>
              ) : (
                <a href={api.outputDownloadUrl(jobId, name, f)} download onClick={() => setOpen(false)} className="block px-3 py-2 text-t1 no-underline hover:bg-raised hover:no-underline">
                  <span className="block text-body font-medium">{label}</span><span className="block text-caption text-t2">{hint}</span>
                </a>
              )}
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
