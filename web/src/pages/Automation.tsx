import { Check, CircleAlert, CircleMinus, FolderOpen, Pencil, Power, RefreshCw, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useId, useMemo, useState, type FormEvent } from 'react'
import { api, type ScanEntry } from '../api'
import { fmtNum, fmtRel, fmtTime, toast, useAction, useAsync, useNow } from '../lib'
import { words } from '../plainSpec'
import type { JobCtx } from '../route'
import { ErrorBox, Field, Loading, NativeSelect } from '../ui'
import { cleanPath, every, fileKinds, story, type FileKind, type Story } from '../watchModel'
import { confirm } from '@/confirm'
import { useRowCap } from '@/components/discovery/cap'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { cn } from '@/utils'

type Watch = NonNullable<JobCtx['job']['watch']>

/** One folder is watched for new files. A file that fits asks for a run; only a person starts one. */
export function AutomationPage({ job, gates, reload }: JobCtx) {
  const w = job.watch
  const settings = useAsync(() => api.settings(), [])
  const log = useAsync(() => api.scanLog(job.id), [job.id, w?.last_scan])
  const roles = useAsync(async () => {
    const s = await api.spec(job.id)
    const sources = (s.text ? JSON.parse(s.text).sources ?? {} : {}) as Record<string, { file_role?: string }>
    return [...new Set(Object.values(sources).flatMap((x) => (x.file_role ? [x.file_role] : [])))]
  }, [job.id, job.spec_version])
  const [editing, setEditing] = useState(false)
  const kinds = useMemo(() => fileKinds(settings.data?.watch_extensions ?? []), [settings.data])
  const interval = Number(settings.data?.workspace.watch_interval_s ?? 0)
  const using = (role: string) => job.files.find((f) => f.id === job.roles?.[role])?.filename
  const error = settings.error ?? roles.error
  return (
    <div className="@container min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="px-4 pt-6 pb-10 sm:px-8">
        <h1 className="m-0 text-2xl leading-tight font-bold tracking-tight text-t1">Otomasi</h1>
        <p className="m-0 mt-0.5 mb-4 text-body text-t2">Taruh file baru di satu folder, dan proyek ini mengambilnya sendiri.</p>
        <div className="@min-[1200px]:grid @min-[1200px]:grid-cols-[minmax(0,1fr)_340px] @min-[1200px]:items-start @min-[1200px]:gap-x-8 @min-[1700px]:grid-cols-[minmax(0,1fr)_440px]">
          <div className="min-w-0">
            {error ? <ErrorBox error={error} onRetry={() => { settings.reload(); roles.reload() }} />
              : !settings.data || !roles.data ? <Loading />
              : w && !editing ? <Watching key={`${w.folder}:${w.role}`} jobId={job.id} w={w} kinds={kinds} interval={interval} using={using(w.role)} onEdit={() => setEditing(true)} onChange={() => { reload(); log.reload() }} />
              : <WatchForm jobId={job.id} w={w} kinds={kinds} roles={roles.data} using={using} onCancel={w ? () => setEditing(false) : undefined} onSaved={() => { setEditing(false); reload() }} />}
            <Arrivals job={job} gates={gates} log={log} watching={!!w} />
          </div>
          <aside aria-labelledby="how" className="mt-8 min-w-0 @min-[1200px]:mt-0">
            <h2 id="how" className="m-0 mb-1.5 text-title font-bold text-t1">Yang terjadi pada file baru</h2>
            <ul className="m-0 list-none p-0 text-body text-t1">
              {[
                'Kalau susunannya sama dengan file sebelumnya, muncul permintaan menjalankan pipeline. Anda yang menekan Jalankan.',
                'Kalau kolomnya berubah, pipeline ditahan sampai Anda meninjaunya.',
                'File dengan isi yang sudah pernah masuk dilewati.',
                'Kalau beberapa file masuk bersamaan, yang dipakai adalah yang terakhir menurut nama.',
                'File yang sudah ada di folder ikut diambil pada pemeriksaan pertama.',
                'Folder hanya dibaca. Tidak ada file yang diubah atau dihapus.',
              ].map((t) => <li key={t} className="border-t py-2 first:border-t-0 first:pt-0">{t}</li>)}
            </ul>
          </aside>
        </div>
      </div>
    </div>
  )
}

function Watching({ jobId, w, kinds, interval, using, onEdit, onChange }: { jobId: string; w: Watch; kinds: FileKind[]; interval: number; using?: string; onEdit: () => void; onChange: () => void }) {
  const folder = useAsync(() => api.watchFolder(jobId), [jobId, w.folder, w.last_scan, w.extensions])
  const [busy, act] = useAction()
  const gone = folder.data?.found === false
  const accepted = w.extensions?.length ? kinds.filter((k) => k.ext.some((e) => w.extensions!.includes(e))) : kinds
  const scan = () => act(async () => {
    const r = await api.scan(jobId)
    toast(r.picked.length ? `${r.picked.length} file baru masuk` : 'Tidak ada file baru')
    folder.reload()
    onChange()
  })
  const stop = async () => {
    if (!(await confirm({ title: 'Berhenti memantau folder ini?', description: 'File baru tidak diambil lagi. File yang sudah masuk tetap ada di proyek.', confirmLabel: 'Berhenti memantau', tone: 'danger' }))) return
    void act(async () => { await api.stopWatch(jobId); toast('Folder tidak dipantau lagi'); onChange() })
  }
  return (
    <section aria-label="Pemantauan folder" className={cn('border border-l-[3px] border-border-strong bg-surface px-4 py-3.5 sm:px-5', gone ? 'border-l-error' : 'border-l-success')}>
      <div role="status"><h2 className={cn('m-0 flex items-center gap-1.5 text-title font-bold', gone ? 'text-error' : 'text-t1')}>
        {gone ? <CircleAlert className="size-4 flex-none" aria-hidden /> : <Check className="size-4 flex-none text-success" aria-hidden />}
        {gone ? 'Folder tidak ditemukan' : 'Folder ini dipantau'}
      </h2></div>
      <p className="m-0 mt-1 font-mono text-body wrap-anywhere text-t1">{w.folder}</p>
      {gone ? <p className="m-0 mt-2 text-body text-t1">Selama begini tidak ada file yang bisa diambil. Periksa apakah foldernya dipindah, diganti nama, atau drive-nya terputus.</p> : (
        <p className="m-0 mt-2 text-body text-t1">
          File baru menggantikan <b>{w.role}</b>{using && <> (sekarang {using})</>}. {interval > 0 ? `Diperiksa ${every(interval)}.` : 'Pemeriksaan otomatis mati di server ini, jadi tekan Periksa sekarang setiap ada file baru.'}
        </p>
      )}
      <p className="m-0 mt-0.5 text-body text-t2">
        Jenis yang diambil: {words(accepted.map((k) => k.label))}.{folder.data?.found && ` Saat ini ada ${fmtNum(folder.data.files)} file seperti itu di folder.`}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="md" onClick={() => void scan()} disabled={busy}><RefreshCw className={cn(busy && 'animate-spin motion-reduce:animate-none')} />{busy ? 'Memeriksa…' : 'Periksa sekarang'}</Button>
        <Button size="md" variant="outline" onClick={onEdit}><Pencil />Ubah</Button>
        <Button size="md" variant="ghost" className="text-t2 hover:text-error" onClick={() => void stop()} disabled={busy}><Power />Berhenti memantau</Button>
      </div>
    </section>
  )
}

function WatchForm({ jobId, w, kinds, roles, using, onCancel, onSaved }: { jobId: string; w: Watch | null; kinds: FileKind[]; roles: string[]; using: (role: string) => string | undefined; onCancel?: () => void; onSaved: () => void }) {
  const all = kinds.flatMap((k) => k.ext)
  const [folder, setFolder] = useState(w?.folder ?? '')
  const [role, setRole] = useState(w?.role ?? (roles.length === 1 ? roles[0] : ''))
  const [picked, setPicked] = useState<string[]>(w?.extensions?.length ? w.extensions : all)
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState('')
  const [busy, act] = useAction()
  const id = useId()
  // Without a pipeline there are no names to choose from: the first file makes one.
  const choices = [...new Set([...roles, ...(w ? [w.role] : [])])]
  const toggle = (k: FileKind) => setPicked((p) => (k.ext.some((e) => p.includes(e)) ? p.filter((e) => !k.ext.includes(e)) : [...p, ...k.ext]))
  const noFolder = !cleanPath(folder) ? 'Belum diisi' : undefined
  const noRole = !role.trim() ? 'Belum diisi' : undefined
  const save = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (noFolder || noRole || !picked.length) return
    void act(async () => {
      setRefused('')
      try {
        await api.setWatchFull(jobId, cleanPath(folder), role.trim(), picked.length < all.length ? all.filter((x) => picked.includes(x)) : [])
        toast('Folder mulai dipantau')
        onSaved()
      } catch (x) { const m = (x as Error).message; setRefused(/is not a folder$/.test(m) ? 'Folder ini tidak ditemukan. Salin alamatnya dari File Explorer.' : m) }
    })
  }
  return (
    <form noValidate onSubmit={save} aria-label="Atur pemantauan" className="border border-border-strong bg-surface px-4 py-4 sm:px-5">
      <h2 className="m-0 mb-3 text-title font-bold text-t1">{w ? 'Ubah pemantauan' : 'Pantau sebuah folder'}</h2>
      <div className="grid gap-3 @min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Field label="Folder" htmlFor={`${id}-f`} error={tried && noFolder ? noFolder : refused || undefined} hint="Alamat lengkapnya, di komputer tempat aplikasi ini berjalan.">
          <Input id={`${id}-f`} required aria-invalid={(tried && !!noFolder) || !!refused || undefined} className="h-[var(--control-h)] bg-canvas font-mono text-body max-md:h-11" value={folder} onChange={(e) => { setFolder(e.target.value); setRefused('') }} placeholder="Contoh: D:\laporan\masuk" />
        </Field>
        <Field label="File baru menggantikan" htmlFor={`${id}-r`} error={tried ? noRole : undefined} hint={choices.length ? (using(role) ? `Sekarang memakai ${using(role)}` : undefined) : 'Beri nama sumbernya. Pipeline nanti memakai nama ini.'}>
          {choices.length ? (
            <NativeSelect id={`${id}-r`} required aria-invalid={(tried && !!noRole) || undefined} className="h-[var(--control-h)] max-md:h-11" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="" disabled>Pilih sumber</option>
              {choices.map((r) => <option key={r} value={r}>{r}</option>)}
            </NativeSelect>
          ) : <Input id={`${id}-r`} required aria-invalid={(tried && !!noRole) || undefined} className="h-[var(--control-h)] bg-canvas text-body max-md:h-11" value={role} onChange={(e) => setRole(e.target.value)} placeholder="Contoh: penjualan" />}
        </Field>
      </div>
      <fieldset className="m-0 mt-4 min-w-0 border-0 p-0">
        <legend className="mb-1 p-0 text-xs font-medium text-t2">Jenis file yang diambil</legend>
        <div className="flex flex-wrap gap-x-5 gap-y-1">
          {kinds.map((k) => (
            <label key={k.label} title={k.ext.join(', ')} className="flex min-h-8 cursor-pointer items-center gap-2 text-body text-t1 max-md:min-h-11">
              <Checkbox checked={k.ext.some((e) => picked.includes(e))} onCheckedChange={() => toggle(k)} />{k.label}
            </label>
          ))}
        </div>
        {!picked.length && <p role="alert" className="m-0 mt-1 text-caption text-error">Pilih minimal satu jenis</p>}
      </fieldset>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" size="md" disabled={busy}>{w ? 'Simpan' : 'Mulai memantau'}</Button>
        {onCancel && <Button type="button" size="md" variant="ghost" className="text-t2" onClick={onCancel}>Batal</Button>}
      </div>
    </form>
  )
}

const TONE: Record<Story['tone'], [LucideIcon, string]> = { ok: [Check, 'text-success'], warn: [TriangleAlert, 'text-warning'], error: [CircleAlert, 'text-error'], plain: [CircleMinus, 'text-t3'] }
type Only = 'all' | ScanEntry['result']
const ONLY: [Only, string][] = [['all', 'Semua'], ['ok', 'Masuk'], ['drift', 'Susunan berbeda'], ['refused', 'Dilewati']]
const FEW = 8

/** Every file that was looked at, newest first. Only what still waits for the person has a button. */
function Arrivals({ job, gates, log, watching }: Pick<JobCtx, 'job' | 'gates'> & { log: ReturnType<typeof useAsync<ScanEntry[]>>; watching: boolean }) {
  const now = useNow()
  const [only, setOnly] = useState<Only>('all')
  const entries = useMemo(() => log.data ?? [], [log.data])
  const shown = useMemo(() => (only === 'all' ? entries : entries.filter((e) => e.result === only)), [entries, only])
  const { visible, more } = useRowCap(shown, 100)
  const latest = entries.find((e) => e.result !== 'refused')
  const drifted = gates.some((g) => g.checkpoint === 'on_rebind_drift' && g.blocking)
  const waits = (e: ScanEntry) => e === latest && (e.result === 'drift' ? drifted : !!e.run_requested && job.run_requests.some((r) => r.by === 'watch'))
  return (
    <section aria-labelledby="arrivals" className="mt-7">
      <div className="mb-2 flex min-h-[var(--control-h)] flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="arrivals" className="m-0 flex-1 text-title font-bold text-t1">File yang ditemukan</h2>
        {entries.length > FEW && (
          <NativeSelect aria-label="Tampilkan" className="h-[var(--control-h)] w-auto bg-surface max-md:h-11" value={only} onChange={(e) => setOnly(e.target.value as Only)}>
            {ONLY.map(([k, l]) => <option key={k} value={k}>{l} ({k === 'all' ? entries.length : entries.filter((e) => e.result === k).length})</option>)}
          </NativeSelect>
        )}
      </div>
      {!!log.error && !log.data ? <ErrorBox error={log.error} onRetry={log.reload} /> : !log.data ? <Loading /> : !entries.length ? (
        <p className="m-0 flex items-center gap-2 border border-border-strong bg-surface px-4 py-3.5 text-body text-t2 sm:px-5"><FolderOpen className="size-4 flex-none" aria-hidden />{watching ? 'Belum ada file yang ditemukan.' : 'Belum ada. File muncul di sini setelah sebuah folder dipantau.'}</p>
      ) : (
        <>
          {!!log.error && <p role="alert" className="m-0 mb-2 text-body text-error">Daftar ini gagal disegarkan. <Button variant="link" size="sm" className="h-auto p-0 text-body" onClick={log.reload}>Coba lagi</Button></p>}
          <ul aria-label="File yang ditemukan" className="m-0 list-none border border-border-strong bg-surface p-0 text-body">
            {visible.map((e, i) => {
              const wait = waits(e)
              const s = story(e, { latest: e === latest, waits: wait })
              const [Icon, tone] = TONE[s.tone]
              return (
                <li key={`${e.at}-${e.file}-${i}`} className="flex gap-2.5 border-t px-4 py-2.5 first:border-t-0 sm:px-5">
                  <Icon className={cn('mt-[3px] size-4 flex-none', tone)} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="m-0 flex flex-wrap items-baseline gap-x-4"><b className="min-w-0 flex-1 wrap-anywhere text-t1">{e.file}</b><time dateTime={e.at} title={fmtTime(e.at)} className="text-t3 tabular-nums">{fmtRel(e.at, now)}</time></p>
                    <p className="m-0 text-t2">{s.text}</p>
                    {s.raw && <p className="m-0 text-caption wrap-anywhere text-t3">{s.raw}</p>}
                    {wait && <Button size="md" variant="outline" className="mt-1.5" asChild><a href={`#/${encodeURIComponent(job.id)}/approvals`}>{e.result === 'drift' ? 'Tinjau perubahannya' : 'Buka permintaannya'}</a></Button>}
                  </div>
                </li>
              )
            })}
            {!shown.length && <li className="px-4 py-3.5 text-t2 sm:px-5">Tidak ada yang seperti ini.</li>}
          </ul>
          {more}
        </>
      )}
    </section>
  )
}
