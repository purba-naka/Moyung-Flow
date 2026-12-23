import type { ReactElement } from 'react'
import { api } from '../api'
import { useAsync } from '../lib'
import { go, parseHash } from '../route'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Boxes, Check, CircleAlert, RotateCw } from 'lucide-react'

/** The project switcher popover. Lazy: cmdk and the popover are fetched on first open. */
export default function SwitcherMenu({ current, open, onOpenChange, trigger }: {
  current: string; open: boolean; onOpenChange: (o: boolean) => void; trigger: ReactElement
}) {
  const jobs = useAsync(() => (open ? api.jobs() : Promise.resolve(null)), [open])
  const setOpen = onOpenChange
  const pick = (id: string) => { const r = parseHash(); setOpen(false); go(id, r.page === 'job' ? r.tab : 'flow') }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-80 overflow-hidden border-input p-0 shadow-[var(--shadow-pop)]">
        <Command label="Ganti proyek" className="bg-transparent">
          <CommandInput placeholder="Cari proyek..." autoFocus />
          <CommandList>
            {jobs.error ? (
              <div className="flex items-center gap-2 px-3 py-4 text-xs text-error" role="alert">
                <CircleAlert className="size-3.5 flex-none" /><span className="flex-1">Gagal memuat proyek.</span>
                <Button variant="outline" size="sm" onClick={jobs.reload}><RotateCw />Coba lagi</Button>
              </div>
            ) : <CommandEmpty>{jobs.loading && !jobs.data ? 'Memuat...' : 'Tidak ada proyek yang cocok.'}</CommandEmpty>}
            <CommandGroup heading="Proyek">
              {(jobs.data ?? []).map((j) => (
                <CommandItem key={j.id} value={`${j.id} ${j.title}`} onSelect={() => pick(j.id)}>
                  <span className="grid size-5 flex-none place-items-center rounded-control bg-success/20 text-caption font-semibold text-t1">{j.id.slice(0, 1).toUpperCase()}</span>
                  <span className="tabular-nums text-xs">{j.id}</span>
                  <span className="flex-1 truncate text-xs text-muted-foreground">{j.title}</span>
                  {j.id === current && <Check className="text-link" />}
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup>
              <CommandItem value="semua proyek daftar" onSelect={() => { setOpen(false); go() }}>
                <Boxes /> Semua proyek
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
