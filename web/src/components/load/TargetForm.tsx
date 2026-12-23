import { useId, useState, type FormEvent } from 'react'
import { api, type RunReport } from '@/api'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { toast, useAction, useAsync } from '@/lib'
import type { JobCtx } from '@/route'
import type { OutputSpec, Target } from '@/sendModel'
import { Field } from '@/ui'
import { cn } from '@/utils'

const MODES: [Target['mode'], string, string][] = [
  ['append', 'Tambahkan', 'Isi tabel yang lama tetap, baris ini ditambahkan.'],
  ['replace', 'Ganti semua', 'Isi tabel yang lama dibuang dan diganti dengan hasil ini.'],
  ['merge', 'Perbarui', 'Baris yang kuncinya sama diperbarui, sisanya ditambahkan.'],
]
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Which table this output belongs in. It is part of the pipeline, so saving makes a new version. */
export function TargetForm({ job, out, current, onCancel, onDone }: Pick<JobCtx, 'job'> & { out: RunReport['outputs'][number]; current: OutputSpec; onCancel?: () => void; onDone: () => void }) {
  const [table, setTable] = useState(current.load?.table ?? '')
  const [mode, setMode] = useState<Target['mode'] | null>(current.load?.mode ?? null)
  const [keys, setKeys] = useState<string[]>(current.load?.keys ?? [])
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState('')
  const [busy, act] = useAction()
  const head = useAsync(() => api.outputSample(job.id, out.name, { n: 1 }), [job.id, out.name])
  const id = useId()
  const noTable = !table.trim() ? 'Belum diisi' : !NAME.test(table.trim()) ? 'Hanya huruf, angka, dan garis bawah, tidak diawali angka' : undefined
  const noKeys = mode === 'merge' && keys.length === 0
  if (current.format === 'csv') return <p className="m-0 text-body text-t2">Hasil ini ditulis sebagai CSV, dan hanya file parquet yang bisa dikirim ke database. Ubah formatnya di Alur, atau unduh filenya.</p>
  const save = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (noTable || !mode || noKeys) return
    void act(async () => {
      setRefused('')
      try {
        const load: Target = { table: table.trim(), mode, ...(mode === 'merge' ? { keys } : {}) }
        const r = await api.patchSpec(job.id, { outputs: { [out.name]: { ...current, load } } }, `kirim ${out.name} ke tabel ${load.table}`)
        toast(typeof r.version === 'number' ? `Tersimpan sebagai v${r.version}` : 'Tersimpan')
        onDone()
      } catch (x) { setRefused((x as Error).message) }
    })
  }
  return (
    <form noValidate onSubmit={save} className="max-w-[760px]">
      <h2 className="m-0 text-title font-bold text-t1">{onCancel ? `Ubah tujuan ${out.name}` : `Ke tabel mana ${out.name} dikirim?`}</h2>
      <p className="m-0 mt-1 text-body text-t2">Tujuan disimpan di pipeline sebagai versi baru, yang perlu disetujui dan dijalankan sebelum bisa dikirim.</p>
      <Field className="mt-4 max-w-sm" label="Nama tabel" htmlFor={`${id}-t`} error={tried ? noTable : undefined}>
        <Input id={`${id}-t`} required aria-invalid={(tried && !!noTable) || undefined} className="h-[var(--control-h)] bg-surface font-mono text-body max-md:h-11" value={table} onChange={(e) => setTable(e.target.value)} placeholder="Contoh: T_PENJUALAN" />
      </Field>
      <fieldset className="m-0 mt-4 min-w-0 border-0 p-0">
        <legend className="mb-1.5 p-0 text-xs font-medium text-t2">Kalau tabelnya sudah berisi</legend>
        <div className="border border-border-strong bg-surface">
          {MODES.map(([m, label, what]) => (
            <label key={m} className={cn('flex min-h-11 cursor-pointer items-baseline gap-3 border-t px-4 py-2.5 text-body first:border-t-0 hover:bg-raised', mode === m && 'bg-raised')}>
              <input type="radio" name={`${id}-m`} checked={mode === m} onChange={() => setMode(m)} className="translate-y-0.5 accent-[var(--t1)]" />
              <span className="min-w-0 flex-1"><span className="font-bold text-t1">{label}</span><span className="block text-t2">{what}</span></span>
            </label>
          ))}
        </div>
        {tried && !mode && <p role="alert" className="m-0 mt-1 text-caption text-error">Pilih salah satu</p>}
      </fieldset>
      {mode === 'merge' && (
        <fieldset className="m-0 mt-4 min-w-0 border-0 p-0">
          <legend className="mb-1.5 p-0 text-xs font-medium text-t2">Kolom kunci, yang membedakan satu baris dari yang lain</legend>
          <div className="flex flex-wrap gap-x-5 gap-y-1">
            {[...new Set([...(head.data?.columns.map((c) => c.name) ?? []), ...keys])].map((c) => (
              <label key={c} className="flex min-h-8 cursor-pointer items-center gap-2 text-body text-t1 max-md:min-h-11">
                <Checkbox checked={keys.includes(c)} onCheckedChange={(v) => setKeys((k) => (v === true ? [...k, c] : k.filter((x) => x !== c)))} />{c}
              </label>
            ))}
          </div>
          {tried && noKeys && <p role="alert" className="m-0 mt-1 text-caption text-error">Pilih minimal satu kolom</p>}
        </fieldset>
      )}
      {refused && <pre role="alert" className="m-0 mt-3 border-l-[3px] border-error pl-3 font-sans text-body whitespace-pre-wrap text-t1">Belum tersimpan. {refused}</pre>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" size="md" disabled={busy}>{busy ? 'Menyimpan…' : 'Simpan tujuan'}</Button>
        {onCancel && <Button type="button" variant="ghost" size="md" className="text-t2" onClick={onCancel}>Batal</Button>}
      </div>
    </form>
  )
}
