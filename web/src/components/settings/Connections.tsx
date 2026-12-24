import { Check, CircleAlert, Copy, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { api, type ConnectionTest, type Warehouse } from '@/api'
import { Button } from '@/components/ui/button'
import { toast, useAsync } from '@/lib'
import { ErrorBox, Loading } from '@/ui'

/** Where each value is found, in the words of the platform's own pages. */
const WHERE: Record<string, string> = {
  databricks: 'Di Databricks: SQL Warehouses, pilih warehouse Anda, lalu Connection details. Token dibuat di Settings, Developer, Access tokens: pilih Other APIs, lalu sql dengan Full access. Pilihan BI Tools hanya bisa membaca.',
  snowflake: 'Di Snowflake: Account ada di Account details. Password bisa diganti dengan programmatic access token.',
}

/** The databases results can be sent to: whether each is ready, and the lines that make it so. */
export function Connections() {
  const s = useAsync(() => api.warehouses(), [])
  if (s.error && !s.data) return <ErrorBox error={s.error} onRetry={s.reload} />
  if (!s.data) return <Loading lines={2} />
  return <>{s.data.map((w) => <Connection key={w.platform} w={w} />)}</>
}

/** The lines still to write; places that can be chosen per project are left to the person. */
function envLines(w: Warehouse) {
  const need = w.settings.filter((s) => !s.set && !s.optional), more = w.settings.filter((s) => !s.set && s.optional)
  const line = (s: Warehouse['settings'][number]) => `${s.env}=${s.secret ? '' : s.example}`
  return [...need.map(line), ...(more.length ? ['# Boleh dikosongkan, bisa diisi saat mengirim:', ...more.map((s) => `# ${line(s)}`)] : [])].join('\n')
}

function Connection({ w }: { w: Warehouse }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ConnectionTest | null>(null)
  const { database, schema, stage } = w.address
  const test = async () => {
    setBusy(true)
    setResult(null)
    try { setResult(await api.testWarehouse({ platform: w.platform, ...w.address })) }
    catch (e) { setResult({ ok: false, checks: [{ what: 'login', ok: false, text: (e as Error).message }] }) }
    finally { setBusy(false) }
  }
  return (
    <section aria-label={w.name} className="border-t px-4 py-2.5 text-body first:border-t-0 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h3 className="m-0 w-52 flex-none text-body font-normal text-t2 max-sm:w-full">{w.name}</h3>
        <div className="min-w-0 flex-1 basis-40 wrap-anywhere">
          <span className="text-t1">{w.ready ? 'Terisi' : 'Belum diatur'}</span>
          {w.ready && (database || schema || stage) && <span className="text-t2">, {[[database, schema].filter(Boolean).join('.'), stage && `lewat ${stage}`].filter(Boolean).join(' ')}</span>}
          {w.ready && !w.proven && <span className="block text-t2">Pengiriman ke akun sungguhan belum pernah dicoba.</span>}
        </div>
        {w.ready && <Button variant="outline" size="md" disabled={busy} onClick={() => void test()}>{busy && <LoaderCircle className="animate-spin" />}{busy ? 'Menyambung…' : 'Tes koneksi'}</Button>}
      </div>
      {busy && <p role="status" className="m-0 mt-1 text-body text-t2">Kalau warehouse-nya sedang tidur, ini bisa beberapa menit.</p>}
      {result && (
        <ul role="status" aria-label={`Hasil tes ${w.name}`} className="m-0 mt-1.5 flex list-none flex-col gap-1 p-0">
          {result.checks.map((c) => (
            <li key={c.what} className="flex gap-2 wrap-anywhere text-t1">
              {c.ok ? <Check className="mt-[3px] size-4 flex-none text-success" aria-label="berhasil" /> : <CircleAlert className="mt-[3px] size-4 flex-none text-error" aria-label="gagal" />}
              <span className="min-w-0">{c.text}{c.detail && c.detail !== c.text && <span className="block text-caption text-t3">{c.detail}</span>}</span>
            </li>
          ))}
        </ul>
      )}
      {!w.ready && (
        <details className="mt-1">
          <summary className="cursor-pointer text-t2 hover:text-t1">Cara mengisi</summary>
          {!w.driver && <Lines intro="Matikan aplikasi, lalu pasang driver-nya dari folder aplikasi:" text={w.install} />}
          {w.missing.length > 0 && <Lines intro="Tulis ini di file .env, ganti contohnya dengan milik Anda:" text={envLines(w)} />}
          <p className="m-0 mt-2 text-t2">{WHERE[w.platform]} Setelah itu nyalakan ulang aplikasi.</p>
        </details>
      )}
    </section>
  )
}

function Lines({ intro, text }: { intro: string; text: string }) {
  const copy = () => void navigator.clipboard?.writeText(text).then(() => toast('Disalin'), () => toast('Tidak bisa menyalin: izin clipboard ditolak browser', { error: true }))
  return (
    <>
      <p className="m-0 mt-2 text-t1">{intro}</p>
      <div className="mt-1 flex items-start gap-2 rounded-control bg-canvas py-1 pr-1 pl-3">
        <pre className="m-0 min-w-0 flex-1 py-1 font-mono text-body whitespace-pre-wrap wrap-anywhere text-t1">{text}</pre>
        <Button variant="ghost" size="icon-md" className="text-t2" aria-label={`Salin: ${intro.replace(/[,:].*$/, '')}`} onClick={copy}><Copy /></Button>
      </div>
    </>
  )
}
