import { TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import { api, type Repair } from '@/api'
import { typeMark } from '@/components/FlowNode/typeMark'
import { Button } from '@/components/ui/button'
import { fmtNum, toast, useAction } from '@/lib'
import { words } from '@/plainSpec'
import { cn } from '@/utils'

const quoted = (list: string[]) => words(list.map((t) => `“${t.length > 60 ? `${t.slice(0, 57)}…` : t}”`), 4)

/** The file was misread: what is wrong, how the table looks when fixed, and one button to use the fix. */
export function RepairNotice({ job, file, found, onSaved, onDismiss }: { job: string; file: string; found: Repair; onSaved: (version: number | null) => void; onDismiss: () => void }) {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(false)
  const [busy, act] = useAction()
  const [refused, setRefused] = useState<string | null>(null)
  const id = useId()
  const numbers = found.numbers.map((c) => c.name)
  const lost = found.numbers.filter((c) => c.lost_total)
  const save = () => act(async () => {
    setRefused(null)
    try {
      const r = await api.applyRepair(job, file)
      const version = typeof r.version === 'number' ? r.version : null
      toast(version ? `Tersimpan sebagai v${version}` : 'Perbaikan tersimpan')
      onSaved(version)
    } catch (e) { setRefused((e as Error).message) }
  })
  return (
    <section aria-label="File ini salah terbaca" className="mx-4 mb-3 paper note-warning sm:mx-8">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
        <TriangleAlert className="size-4 flex-none text-warning" aria-hidden />
        <p className="m-0 min-w-0 flex-1 basis-60 text-body text-t1">
          {found.header
            ? <><b>Judul kolom salah terbaca.</b> Yang benar sepertinya {words(found.header, 5)}, bukan “{found.read_as[0]}”.</>
            : <><b>Angka terbaca sebagai teks</b> di {words(numbers, 5)}.</>}
        </p>
        <span className="flex flex-none gap-2">
          <Button variant="ghost" size="md" className="text-t2" onClick={onDismiss}>Abaikan</Button>
          <Button variant="outline" size="md" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); setSeen(true) }}>{open ? 'Tutup' : 'Lihat perbaikan'}</Button>
        </span>
      </div>
      <div id={id} hidden={!open} className="fold">
        {seen && (
          <div className="px-4 pt-1 pb-3">
            <h3 className="m-0 mb-2 text-body font-bold text-t1">Setelah diperbaiki <span className="font-normal text-t2">{fmtNum(found.total)} baris, {found.columns.length} kolom</span></h3>
            <div role="group" aria-label="Contoh tabel setelah diperbaiki" tabIndex={0} className="max-h-72 overflow-auto rounded-control bg-surface">
              <table aria-label="Tabel setelah diperbaiki" className="w-full border-collapse text-left text-body">
                <thead className="sticky top-0 bg-raised"><tr>{found.columns.map((c) => (
                  <th key={c.name} scope="col" className={cn('px-2.5 py-1.5 whitespace-nowrap text-t1', typeMark(c.type) === '123' && 'text-right')}><span className="mr-1.5 text-caption font-normal text-t3" aria-hidden>{typeMark(c.type)}</span>{c.name}</th>
                ))}</tr></thead>
                <tbody>{found.rows.map((r, i) => (
                  <tr key={i} className="border-t">{r.map((v, k) => (
                    <td key={k} className={cn('max-w-64 truncate px-2.5 py-1 text-t1', typeMark(found.columns[k].type) === '123' && 'text-right tabular-nums')}>{v == null ? <span className="text-t3">kosong</span> : typeof v === 'number' ? fmtNum(v) : String(v)}</td>
                  ))}</tr>
                ))}</tbody>
              </table>
            </div>
            <ul className="m-0 mt-3 list-none p-0 text-body text-t1">
              {found.dropped.length > 0 && <li className="py-0.5 break-words">Dibuang karena bukan data: {quoted(found.dropped)}.</li>}
              {numbers.length > 0 && <li className="py-0.5">{words(numbers, 5)} menjadi angka.{found.decimal === ',' && ' Titik dibaca sebagai pemisah ribuan.'} Angka dalam kurung menjadi minus.</li>}
              {lost.length > 0 && <li className="py-0.5 break-words">Menjadi kosong karena bukan angka: {words(lost.map((c) => `${c.name} (${c.lost.map(([v, n]) => (n > 1 ? `${v} ${fmtNum(n)} kali` : v)).join(', ')}${c.lost_total > c.lost.reduce((s, [, n]) => s + n, 0) ? ', dan lainnya' : ''})`))}.</li>}
            </ul>
            {refused && <pre role="alert" className="m-0 mt-2 rounded-control bg-error/10 px-3 py-2 font-mono text-caption whitespace-pre-wrap text-t1">{`Perbaikan ini tidak cocok dengan pipeline yang ada.\n${refused}`}</pre>}
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
              <Button size="md" onClick={save} disabled={busy}>{busy ? 'Menyimpan...' : 'Pakai perbaikan ini'}</Button>
              <span className="min-w-0 flex-1 basis-60 text-caption text-t2">File Anda tidak diubah. Perbaikan masuk ke pipeline sebagai versi baru yang perlu Anda setujui.</span>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
