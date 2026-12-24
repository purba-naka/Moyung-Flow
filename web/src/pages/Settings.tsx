import { Check, Copy, TriangleAlert } from 'lucide-react'
import { Suspense, lazy, useId, useState, type ReactNode } from 'react'
import { api, type Settings } from '../api'
import { detectWeakDevice, type LiteSetting } from '../device'
import { setLiteSetting, useLiteSetting } from '../deviceTuning'
import { fmtNum, toast, useAsync } from '../lib'
import { setTheme, useDensity, useTheme, type Density, type Theme } from '../theme'
import { ErrorBox, Loading } from '../ui'
import { every } from '../watchModel'
import { Button } from '@/components/ui/button'
import { Connections } from '@/components/settings/Connections'

const Diagnostics = lazy(() => import('../components/diagnostics/Diagnostics'))

/** What only a person can do, in the words of the pages where it is done. */
const PERSON: Record<string, string> = {
  run_pipeline: 'Menjalankan pipeline', approve: 'Memberi persetujuan', answer: 'Menjawab pertanyaan untuk Anda',
  add_file: 'Menambah file', add_connection: 'Menambah koneksi database', record_load: 'Mencatat hasil pengiriman', send_load: 'Mengirim hasil ke database',
}
const HELPER: Record<string, string> = {
  explorer: 'Memahami isi file', builder: 'Menyusun pipeline', quality: 'Memeriksa mutu data', ml_prep: 'Menyiapkan data untuk ML', loader: 'Menyiapkan pengiriman ke database',
}

/** First what is wrong, then what can be changed here, then how the server was started. */
export function SettingsPage() {
  const s = useAsync(() => api.settings(), [])
  if (s.error && !s.data) return <ErrorBox error={s.error} onRetry={s.reload} />
  if (!s.data) return <Loading />
  const d = s.data
  const interval = Number(d.workspace.watch_interval_s ?? 0)
  return (
    <div className="@container min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="page-in px-4 pt-6 pb-10 sm:px-8">
        <h1 className="m-0 mb-4 text-2xl leading-tight font-bold tracking-tight text-t1">Pengaturan</h1>
        <div className="@min-[1200px]:grid @min-[1200px]:grid-cols-[minmax(0,1fr)_21.25rem] @min-[1200px]:items-start @min-[1200px]:gap-x-8 @min-[1700px]:grid-cols-[minmax(0,1fr)_27.5rem]">
          <div className="flex min-w-0 flex-col gap-7">
            {(d.problems ?? []).length > 0 && <Problems d={d} />}
            <Group title="Tampilan" hint="Langsung berlaku, hanya di browser ini.">
              <Appearance />
            </Group>
            <Group title="Co-pilot" hint="Dibaca dari file .env saat aplikasi dinyalakan.">
              <Row k="Model" exact="MOYUNG_FLOW_MODEL">{d.model.MOYUNG_FLOW_MODEL}</Row>
              <Row k="Kunci API" exact={d.model.api_key_set ? 'isinya tidak pernah ditampilkan' : undefined}>{d.model.api_key_set ? 'Terisi' : <span className="text-warning">Belum diisi, jadi Co-pilot tidak bisa menjawab</span>}</Row>
              {d.model.OPENAI_API_BASE && <Row k="Alamat layanan" exact="OPENAI_API_BASE">{d.model.OPENAI_API_BASE}</Row>}
              <Row k="Batas tiap pesan">{fmtNum(d.agent.max_steps)} langkah, {fmtNum(d.agent.max_parallel)} pembantu, {fmtNum(d.agent.token_budget)} token</Row>
            </Group>
            <Group title="Database tujuan" hint="Dibaca dari file .env saat aplikasi dinyalakan. Token dan password tidak pernah ditampilkan.">
              <Connections />
            </Group>
            <Group title="Aplikasi">
              <Row k="Data disimpan di" exact="MOYUNG_FLOW_HOME">{d.workspace.MOYUNG_FLOW_HOME}</Row>
              <Row k="Nama Anda di persetujuan" exact="MOYUNG_FLOW_USER">{d.workspace.MOYUNG_FLOW_USER}</Row>
              <Row k="Folder pantauan diperiksa">{interval > 0 ? every(interval) : 'Hanya saat Anda menekan Periksa sekarang'}</Row>
              {d.env_file !== undefined && <Row k="File pengaturan">{d.env_file ?? 'Belum ada file .env'}</Row>}
            </Group>
            <Performance />
          </div>
          <aside aria-label="Batas Co-pilot" className="mt-8 flex min-w-0 flex-col gap-7 @min-[1200px]:mt-0">
            <section aria-labelledby="yours">
              <h2 id="yours" className="m-0 text-title font-bold text-t1">Hanya Anda yang bisa</h2>
              <p className="m-0 mt-0.5 mb-1.5 text-body text-t2">Co-pilot tidak diberi alat untuk ini. Ia hanya bisa meminta.</p>
              <ul aria-labelledby="yours" className="m-0 list-none p-0 text-body text-t1">
                {[...d.never_for_models].sort((a, b) => order(a) - order(b)).map((t) => <li key={t} title={t} className="border-t py-1.5 first:border-t-0">{PERSON[t] ?? t}</li>)}
              </ul>
            </section>
            <section aria-labelledby="helpers">
              <h2 id="helpers" className="m-0 text-title font-bold text-t1">Pembantu Co-pilot</h2>
              <p className="m-0 mt-0.5 mb-1.5 text-body text-t2">Untuk tugas besar, Co-pilot membagi kerja ke pembantu dengan alat terbatas.</p>
              {Object.entries(d.subagents).map(([role, tools]) => (
                <details key={role} className="border-t text-body first-of-type:border-t-0">
                  <summary className="cursor-pointer py-1.5 text-t1">{HELPER[role] ?? role}</summary>
                  <p className="m-0 pb-2 text-caption break-words text-t2">{role}: {tools.join(', ')}</p>
                </details>
              ))}
            </section>
          </aside>
        </div>
      </div>
    </div>
  )
}

const order = (t: string) => { const i = Object.keys(PERSON).indexOf(t); return i < 0 ? 99 : i }

/** Why the co-pilot will not answer, and the very lines that solve it. */
function Problems({ d }: { d: Settings }) {
  const fix = d.fix ?? []
  const copy = () => void navigator.clipboard?.writeText(fix.join('\n')).then(() => toast('Disalin'), () => toast('Tidak bisa menyalin: izin clipboard ditolak browser', { error: true }))
  return (
    <section role="alert" aria-label="Masalah konfigurasi" className="paper note-warning px-4 py-3.5 sm:px-5">
      <h2 className="m-0 flex items-center gap-1.5 text-title font-bold text-t1"><TriangleAlert className="size-4 flex-none text-warning" aria-hidden />Co-pilot kemungkinan tidak bisa menjawab</h2>
      <ul className="m-0 mt-1 list-none p-0 text-body text-t1">{d.problems.map((p) => <li key={p} className="wrap-anywhere">{p}</li>)}</ul>
      {fix.length > 0 && (
        <>
          <p className="m-0 mt-3 text-body text-t1">Tulis ini di {d.env_file ? <span className="font-mono wrap-anywhere">{d.env_file}</span> : 'file .env di folder aplikasi'}, lalu nyalakan ulang aplikasi:</p>
          <div className="mt-1.5 flex items-start gap-2 rounded-control bg-canvas py-1 pr-1 pl-3">
            <pre className="m-0 min-w-0 flex-1 py-1 font-mono text-body whitespace-pre-wrap wrap-anywhere text-t1">{fix.join('\n')}</pre>
            <Button variant="ghost" size="icon-md" className="text-t2" aria-label="Salin baris ini" onClick={copy}><Copy /></Button>
          </div>
          {fix.some((l) => l.endsWith('=')) && <p className="m-0 mt-1.5 text-body text-t2">Isi kunci Anda setelah tanda sama dengan.</p>}
        </>
      )}
      <p className="m-0 mt-3 text-body text-t2">Bagian lain aplikasi tetap berjalan tanpa Co-pilot.</p>
    </section>
  )
}

function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0">
      <h2 id={id} className="m-0 text-title font-bold text-t1">{title}</h2>
      {hint && <p className="m-0 mt-0.5 text-body text-t2">{hint}</p>}
      <div className="mt-2 paper">{children}</div>
    </section>
  )
}

/** A value set outside this page, with the exact name it is set by. */
function Row({ k, exact, children }: { k: string; exact?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 border-t px-4 py-2.5 text-body first:border-t-0 sm:px-5">
      <span className="w-52 flex-none text-t2 max-sm:w-full">{k}</span>
      <span className="min-w-0 flex-1 basis-40 wrap-anywhere text-t1 tabular-nums">{children}</span>
      {exact && <span className="text-caption text-t3">{exact}</span>}
    </div>
  )
}

/** Real radio buttons under the look, so arrow keys and screen readers work as people expect. */
function Choice<T extends string>({ label, hint, value, opts, onChange }: { label: string; hint: string; value: T; opts: [T, string][]; onChange: (v: T) => void }) {
  const id = useId()
  return (
    <fieldset aria-describedby={`${id}-h`} className="m-0 flex min-w-0 flex-wrap items-center gap-x-6 gap-y-2 border-0 border-t px-4 py-3 first:border-t-0 sm:px-5">
      <legend className="sr-only">{label}</legend>
      <div className="min-w-0 flex-1 basis-72">
        <div className="text-body font-bold text-t1" aria-hidden>{label}</div>
        <p id={`${id}-h`} className="m-0 text-body text-t2">{hint}</p>
      </div>
      <div className="flex flex-none gap-0.5 rounded-control bg-raised p-0.5">
        {opts.map(([k, l]) => (
          <label key={k} className="relative cursor-pointer">
            <input type="radio" name={id} value={k} checked={value === k} onChange={() => onChange(k)} className="peer sr-only" />
            <span className="flex h-[var(--control-h)] items-center max-md:h-11 gap-1.5 rounded-[6px] px-3 text-body text-t2 transition-colors duration-200 peer-checked:bg-surface peer-checked:font-bold peer-checked:text-t1 peer-checked:shadow-[var(--shadow-card)] peer-focus-visible:outline-2 peer-focus-visible:-outline-offset-2 peer-focus-visible:outline-[var(--link)] hover:text-t1">
              {value === k && <Check className="size-3.5" aria-hidden />}{l}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function Appearance() {
  const [theme] = useTheme()
  const [density, setDensity] = useDensity()
  const lite = useLiteSetting()
  return (
    <>
      <Choice<Theme> label="Tema" hint="Terang seperti kertas, gelap untuk ruangan redup." value={theme} onChange={setTheme} opts={[['light', 'Terang'], ['dark', 'Gelap']]} />
      <Choice<Density> label="Kerapatan" hint="Ringkas memuat lebih banyak baris, Lega memberi tombol yang lebih besar." value={density} onChange={setDensity} opts={[['compact', 'Ringkas'], ['standard', 'Standar'], ['comfortable', 'Lega']]} />
      <Choice<LiteSetting> label="Mode ringan" value={lite} onChange={setLiteSetting} opts={[['auto', 'Otomatis'], ['on', 'Hidup'], ['off', 'Mati']]}
        hint={`Untuk komputer yang lambat: Alur tanpa peta kecil dan animasi. Otomatis menilai sendiri; komputer ini ${detectWeakDevice() ? 'termasuk lambat, jadi hidup' : 'cukup kuat, jadi mati'}.`} />
    </>
  )
}

/** Numbers for whoever looks after the server; read only when opened. */
function Performance() {
  const [open, setOpen] = useState(false)
  return (
    <details className="border-t pt-3 text-body" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-t2 hover:text-t1">Kinerja server</summary>
      {open && <div className="mt-3"><Suspense fallback={<Loading lines={1} />}><Diagnostics /></Suspense></div>}
    </details>
  )
}
