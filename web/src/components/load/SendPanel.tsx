import { Check, CircleAlert, Copy, LoaderCircle, Pencil, Send as SendIcon } from 'lucide-react'
import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { api, type RunReport, type Warehouse } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { confirm } from '@/confirm'
import { fmtNum, fmtTime, toast, useAction, useAsync } from '@/lib'
import { go, type JobCtx } from '@/route'
import { PLATFORM, awaitsRecord, effect, hurdles, matches, noteLines, parsePlan, phaseText, planSql, refusal, sendState, type OutputSpec, type Platform, type SavedPlan, type Target } from '@/sendModel'
import { Field, Loading, NativeSelect } from '@/ui'
import { cn } from '@/utils'
import { TargetForm } from './TargetForm'
import { keepAddress, lastAddress, type Address } from './savedPlan'

type Out = RunReport['outputs'][number]
type Props = JobCtx & { out: Out; report: RunReport; outputs: Record<string, OutputSpec>; saved: SavedPlan | null; onSaved: (p: SavedPlan) => void }

/** An output on its way to a database: sent from here when the server has a login for it, or as SQL the person runs. */
export function SendPanel(p: Props) {
  const { job, out, outputs } = p
  const target = outputs[out.name]?.load
  const [editing, setEditing] = useState(false)
  return (
    <div className="@container min-h-0 flex-1 overflow-auto">
      <div className="page-in px-4 py-5 sm:px-8 @min-[1000px]:grid @min-[1000px]:grid-cols-[minmax(0,1fr)_21.25rem] @min-[1000px]:items-start @min-[1000px]:gap-x-8 @min-[1700px]:grid-cols-[minmax(0,1fr)_27.5rem]">
        <section aria-label={`Kirim ${out.name} ke database`} className="min-w-0">
          {!outputs[out.name] ? <p className="m-0 text-body text-t2">{out.name} sudah tidak ada di pipeline v{job.spec_version}, jadi tidak bisa dikirim. Anda tetap bisa mengunduhnya.</p>
            : !target || editing ? <TargetForm job={job} out={out} current={outputs[out.name]} onCancel={target ? () => setEditing(false) : undefined} onDone={() => { setEditing(false); p.reload() }} />
            : <Send {...p} target={target} onEditTarget={() => setEditing(true)} />}
        </section>
        <History job={job} />
      </div>
    </div>
  )
}

function Send({ job, gates, reload, out, report, saved, onSaved, target, onEditTarget }: Props & { target: Target; onEditTarget: () => void }) {
  const left = hurdles(job, gates, report)
  const ways = useAsync(() => api.warehouses(), [])
  const mine = matches(job, out.name, saved) ? saved : null
  // A plan without SQL in this browser is what a send that never finished leaves behind: nothing to record by hand.
  const direct = !mine && !!ways.data?.some((w) => w.ready && w.platform === job.planned?.platform)
  const waiting = awaitsRecord(job, out.name, saved) && !direct
  const state = sendState(job, out.name, target, saved)
  const [again, setAgain] = useState(false)
  const form = !waiting || again
  const record = state.kind === 'done' || state.kind === 'failed' ? state.record : null
  const made = (a: Address, text: string) => {
    onSaved({
      output: out.name, ref: `v${job.spec_version}`, table: target.table, platform: a.platform, text, address: `${PLATFORM[a.platform].name}, ${a.database}.${a.schema} lewat ${a.stage}`,
      run: job.runs.at(-1)?.at ?? '', sent: job.loads.filter((l) => l.output === out.name).length,
    })
    setAgain(false)
    reload()
  }
  return (
    <>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-1">
        <h2 className="m-0 min-w-0 flex-1 basis-72 text-title font-bold break-words text-t1">{effect(target, fmtNum(out.rows))}</h2>
        {!job.sending && <Button variant="ghost" size="md" className="text-t2" onClick={onEditTarget}><Pencil />Ubah tujuan</Button>}
      </div>
      {left.length > 0 ? (
        <div className="mt-3 paper note-warning px-4 py-3">
          <h3 className="m-0 text-body font-bold text-t1">Sebelum bisa dikirim</h3>
          <ul aria-label="Yang harus selesai dulu" className="m-0 my-2 flex list-none flex-col gap-1 p-0 text-body text-t1">
            {left.map((h) => <li key={h.key} className="flex gap-2"><CircleAlert className="mt-[3px] size-4 flex-none text-warning" aria-hidden />{h.text}</li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            {left.some((h) => h.go === 'approvals') && <Button size="md" onClick={() => go(job.id, 'approvals')}>Buka Persetujuan</Button>}
            {left.some((h) => h.go === 'flow') && <Button size="md" variant={left.some((h) => h.go === 'approvals') ? 'outline' : 'default'} onClick={() => go(job.id, 'flow')}>Buka Alur</Button>}
          </div>
        </div>
      ) : job.sending ? (
        <p role="status" className="m-0 mt-2 flex items-center gap-1.5 text-body text-t1">
          <LoaderCircle className="size-4 flex-none animate-spin" aria-hidden />
          {job.sending.output === out.name ? `${phaseText(job.sending.phase)}. Anda boleh membuka halaman lain.` : `${job.sending.output} sedang dikirim. Hasil ini bisa dikirim setelahnya.`}
        </p>
      ) : !waiting && !again && record ? (
        <div className="mt-2">
          <div role="status" className={cn('flex items-start gap-1.5 text-body', state.kind === 'done' ? 'text-success' : 'text-error')}>
            {state.kind === 'done' ? <Check className="mt-[3px] size-4 flex-none" aria-hidden /> : <CircleAlert className="mt-[3px] size-4 flex-none" aria-hidden />}
            <div className="min-w-0 wrap-anywhere">
              {state.kind === 'done' ? `Sudah masuk, ${fmtNum(record.rows)} baris tercatat.` : 'Pengiriman terakhir gagal.'}
              {record.note && <ul className="m-0 list-none p-0 text-t1">{noteLines(record.note).map((l) => <li key={l}>{l}</li>)}</ul>}
            </div>
          </div>
          <Button size="md" variant={state.kind === 'done' ? 'outline' : 'default'} className="mt-3" onClick={() => setAgain(true)}>{state.kind === 'done' ? 'Kirim sekali lagi' : 'Coba kirim lagi'}</Button>
        </div>
      ) : !ways.data && !ways.error ? <Loading lines={2} />
      : form && ways.data?.some((w) => w.ready) ? (
        <div className="mt-3 paper px-4 py-3 sm:px-5"><AddressForm jobId={job.id} out={out} target={target} ways={ways.data} onMade={made} onSent={() => { setAgain(false); reload() }} /></div>
      ) : (
        <ol aria-label="Langkah pengiriman" className="m-0 mt-3 list-none paper p-0">
          <Stage n={1} title="Alamat tujuan" on={form} summary={form ? undefined : mine?.address ?? PLATFORM[job.planned!.platform as Platform]?.name ?? job.planned!.platform}
            action={!form && <Button variant="ghost" size="md" className="text-t2" onClick={() => setAgain(true)}>Ubah alamat</Button>}>
            <AddressForm jobId={job.id} out={out} target={target} ways={ways.data ?? []} onMade={made} onSent={reload} />
          </Stage>
          <Stage n={2} title="Jalankan SQL ini di database Anda" on={!form}>
            {mine ? <Sql saved={mine} file={api.outputDownloadUrl(job.id, out.name, 'original')} />
              : <p className="m-0 text-body text-t2">SQL-nya dibuat di browser lain, jadi tidak ada di sini. Pilih Ubah alamat untuk membuatnya lagi.</p>}
          </Stage>
          <Stage n={3} title="Catat hasilnya" on={!form}><RecordForm jobId={job.id} out={out} onDone={reload} /></Stage>
        </ol>
      )}
    </>
  )
}

function Stage({ n, title, on, summary, action, children }: { n: number; title: string; on: boolean; summary?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <li className="border-t px-4 py-2.5 first:border-t-0 sm:px-5">
      <div className="flex min-h-[var(--control-h)] flex-wrap items-center gap-x-3">
        <h3 className={cn('m-0 text-body font-bold', on || summary ? 'text-t1' : 'text-t3')}><span className="mr-1.5 tabular-nums">{n}.</span>{title}</h3>
        {summary && <span className="min-w-0 flex-1 text-body break-words text-t2">{summary}</span>}
        {action}
      </div>
      {on && <div className="pt-1.5 pb-1.5">{children}</div>}
    </li>
  )
}

const KEYS = ['database', 'schema', 'stage'] as const

const BLANK = { database: '', schema: '', stage: '' }
/** Where to start: the last address of this project, else what the server's own settings name. */
function firstAddress(jobId: string, ways: Warehouse[]): Address {
  const last = lastAddress(jobId)
  if (last) return last
  const way = ways.find((w) => w.ready)
  return { platform: (way?.platform ?? 'snowflake') as Platform, ...(way?.address ?? BLANK) }
}

function AddressForm({ jobId, out, target, ways, onMade, onSent }: { jobId: string; out: Out; target: Target; ways: Warehouse[]; onMade: (a: Address, text: string) => void; onSent: () => void }) {
  const output = out.name
  const [a, setA] = useState(() => firstAddress(jobId, ways))
  const way = ways.find((w) => w.platform === a.platform)
  const pick = (platform: Platform) => {
    const from = way?.address, to = ways.find((w) => w.platform === platform)?.address
    // What the person typed stays; what came from the settings of one platform gives way to the other's.
    const keep = (k: (typeof KEYS)[number]) => (a[k].trim() && a[k] !== from?.[k] ? a[k] : to?.[k] ?? '')
    setA({ platform, database: keep('database'), schema: keep('schema'), stage: keep('stage') })
  }
  const [columns, setColumns] = useState('')
  const [tried, setTried] = useState(false)
  const [refused, setRefused] = useState<string[]>([])
  const [busy, act] = useAction()
  const id = useId()
  const p = PLATFORM[a.platform]
  const filled = (): Address | null => {
    setTried(true)
    setRefused([])
    return KEYS.some((k) => !a[k].trim()) ? null : { ...a, database: a.database.trim(), schema: a.schema.trim(), stage: a.stage.trim() }
  }
  const send = async () => {
    const clean = filled()
    if (!clean) return
    if (target.mode === 'replace' && !(await confirm({
      title: `Ganti seluruh isi ${clean.database}.${clean.schema}.${target.table}?`,
      description: `Isinya di ${p.name} diganti dengan ${fmtNum(out.rows)} baris dari ${output}. Kalau tabelnya belum ada, tabelnya dibuat.`,
      confirmLabel: 'Ganti dan kirim', tone: 'warning',
    }))) return
    void act(async () => {
      try {
        await api.sendLoad(jobId, { ...clean, output })
        keepAddress(jobId, clean)
        onSent()
      } catch (x) { setRefused(refusal((x as Error).message)) }
    })
  }
  const write = () => {
    const clean = filled()
    if (!clean) return
    void act(async () => {
      try {
        const r = await api.planLoad(jobId, { ...clean, output, existing_columns: columns.split('\n').map((x) => x.trim()).filter(Boolean) })
        keepAddress(jobId, clean)
        onMade(clean, String(r.text ?? ''))
      } catch (x) { setRefused(refusal((x as Error).message)) }
    })
  }
  const submit = (e: FormEvent) => { e.preventDefault(); if (way?.ready) void send(); else write() }
  return (
    <form noValidate onSubmit={submit}>
      <div className="grid gap-3 @min-[700px]:grid-cols-2 @min-[1500px]:grid-cols-4">
        <Field label="Jenis database" htmlFor={`${id}-p`}>
          <NativeSelect id={`${id}-p`} className="h-[var(--control-h)] max-md:h-11" value={a.platform} onChange={(e) => pick(e.target.value as Platform)}>
            {Object.entries(PLATFORM).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}
          </NativeSelect>
        </Field>
        {KEYS.map((k, i) => {
          const wrong = tried && !a[k].trim()
          return (
            <Field key={k} label={p[k]} htmlFor={`${id}-${k}`} error={wrong ? 'Belum diisi' : undefined}>
              <Input id={`${id}-${k}`} className="h-[var(--control-h)] bg-canvas font-mono text-body max-md:h-11" required aria-invalid={wrong || undefined} placeholder={`Contoh: ${p.example[i]}`} value={a[k]} onChange={(e) => setA({ ...a, [k]: e.target.value })} />
            </Field>
          )
        })}
      </div>
      {!way?.ready && <details className="mt-3 text-body">
        <summary className="cursor-pointer text-t2 hover:text-t1">Tabelnya sudah ada? Cocokkan kolomnya dulu</summary>
        <Field className="mt-2 max-w-[60ch]" label="Kolom tabel tujuan" htmlFor={`${id}-c`} hint="Dari perintah DESCRIBE, satu kolom per baris: nama lalu tipe. SQL tidak dibuat kalau kolomnya tidak cocok.">
          <Textarea id={`${id}-c`} rows={3} className="bg-canvas font-mono text-body" value={columns} onChange={(e) => setColumns(e.target.value)} placeholder={'Unit VARCHAR\nQty NUMBER'} />
        </Field>
      </details>}
      {refused.length > 0 && (
        <div role="alert" className="mt-3 rounded-control bg-error/10 px-3 py-2 text-body text-t1">
          <p className="m-0 font-bold">{way?.ready ? 'Tidak dikirim.' : 'SQL tidak dibuat.'} {refused[0]}</p>
          {refused.length > 1 && <ul className="m-0 mt-1 list-none p-0">{refused.slice(1).map((l) => <li key={l} className="break-words">{l}</li>)}</ul>}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        {way?.ready ? (
          <>
            <Button type="submit" size="md" disabled={busy}><SendIcon />Kirim sekarang</Button>
            <Button type="button" size="md" variant="ghost" className="text-t2" disabled={busy} onClick={write}>Buat SQL saja</Button>
            {!way.proven && <span className="min-w-0 flex-1 basis-60 text-body text-t2">Belum pernah dicoba ke akun {p.name} sungguhan. Mulailah dengan tabel percobaan.</span>}
          </>
        ) : (
          <>
            <Button type="submit" size="md" disabled={busy}>{busy ? 'Menyusun…' : 'Buat SQL'}</Button>
            {way && <span className="min-w-0 flex-1 basis-60 text-body text-t2">Mau dikirim langsung dari sini? <a className="tap inline-flex items-center font-medium" href="#/settings">Isi koneksi {p.name}</a></span>}
          </>
        )}
      </div>
    </form>
  )
}

const copy = (text: string, what: string) => void navigator.clipboard?.writeText(text).then(() => toast(`${what} disalin`), () => toast('Tidak bisa menyalin: izin clipboard ditolak browser', { error: true }))

function Sql({ saved, file }: { saved: SavedPlan; file: string }) {
  const plan = parsePlan(saved.text)
  if (!plan) {
    return (
      <>
        <pre className="m-0 max-h-96 overflow-auto rounded-control bg-canvas p-3 font-mono text-caption leading-relaxed text-t1">{saved.text}</pre>
        <Button variant="outline" size="md" className="mt-2" onClick={() => copy(saved.text, 'SQL')}><Copy />Salin SQL</Button>
      </>
    )
  }
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button size="md" onClick={() => copy(planSql(plan), 'Semua SQL')}><Copy />Salin semua SQL</Button>
        <Button size="md" variant="outline" asChild><a href={file} download>Unduh filenya</a></Button>
        <span className="min-w-0 flex-1 basis-60 text-body text-t2">{PLATFORM[saved.platform].sendHint}</span>
      </div>
      <ol aria-label="Perintah SQL" className="m-0 list-none rounded-control bg-canvas p-0">
        {plan.steps.map((s, i) => (
          <li key={i} className="border-t px-3 py-1.5 first:border-t-0">
            <div className="flex min-h-[var(--control-h)] items-center gap-2">
              <span className="min-w-0 flex-1 text-body text-t1">{s.title}</span>
              {s.sql && <Button variant="ghost" size="icon-md" className="text-t3" aria-label={`Salin: ${s.title}`} onClick={() => copy(`${s.sql};`, 'Perintah')}><Copy /></Button>}
            </div>
            {s.sql && <pre tabIndex={0} aria-label={`SQL: ${s.title}`} className="m-0 mb-1 max-h-60 overflow-auto font-mono text-caption leading-relaxed whitespace-pre-wrap wrap-anywhere text-t2">{s.sql}</pre>}
          </li>
        ))}
      </ol>
      {plan.notes.length > 0 && <ul aria-label="Catatan" className="m-0 mt-2 list-none p-0 text-body text-t2">{plan.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
    </>
  )
}

function RecordForm({ jobId, out, onDone }: { jobId: string; out: Out; onDone: () => void }) {
  const [ok, setOk] = useState<boolean | null>(null)
  const [rows, setRows] = useState('')
  const [note, setNote] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, act] = useAction()
  const id = useId()
  const n = Number(rows)
  const wrong = !ok ? undefined : rows.trim() === '' ? 'Belum diisi' : n < 0 || !Number.isInteger(n) ? 'Isi dengan bilangan bulat' : undefined
  const off = ok && !wrong ? n - out.rows : 0
  const save = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (wrong) return
    void act(async () => {
      await api.recordLoad(jobId, { output: out.name, status: ok ? 'ok' : 'failed', rows: ok ? n : 0, note: note.trim() })
      toast('Hasil pengiriman dicatat')
      onDone()
    })
  }
  return (
    <form noValidate onSubmit={save}>
      <div role="group" aria-label="Bagaimana hasilnya?" className="flex flex-wrap gap-2">
        <Button type="button" size="md" variant="outline" aria-pressed={ok === true} className={cn(ok === true && 'border-t1 bg-raised')} onClick={() => setOk(true)}><Check />Berhasil</Button>
        <Button type="button" size="md" variant="outline" aria-pressed={ok === false} className={cn(ok === false && 'border-t1 bg-raised')} onClick={() => setOk(false)}><CircleAlert />Gagal</Button>
      </div>
      {ok != null && (
        <>
          <div className="mt-3 flex flex-wrap items-start gap-3">
            {ok && (
              <Field className="w-64 max-sm:w-full" label="Baris yang masuk" htmlFor={`${id}-r`} error={tried ? wrong : undefined}
                hint={off !== 0 ? <span className="text-warning">{off > 0 ? 'Lebih' : 'Kurang'} {fmtNum(Math.abs(off))} dari isi file ({fmtNum(out.rows)} baris)</span> : `File ini berisi ${fmtNum(out.rows)} baris`}>
                <Input id={`${id}-r`} type="number" min={0} step={1} required aria-invalid={(tried && !!wrong) || undefined} className="h-[var(--control-h)] bg-canvas text-body max-md:h-11" value={rows} onChange={(e) => setRows(e.target.value)} />
              </Field>
            )}
            <Field className="min-w-0 flex-1 basis-60" label={ok ? 'Catatan (boleh kosong)' : 'Pesan kesalahannya'} htmlFor={`${id}-n`}>
              <Input id={`${id}-n`} className="h-[var(--control-h)] bg-canvas text-body max-md:h-11" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <Button type="submit" size="md" className="mt-3" disabled={busy}>Catat hasil</Button>
        </>
      )}
    </form>
  )
}

const RECENT = 6
function History({ job }: { job: JobCtx['job'] }) {
  const [all, setAll] = useState(false)
  const list = [...job.loads].reverse()
  return (
    <aside aria-labelledby="sent" className="min-w-0 @max-[1000px]:mt-8">
      <h2 id="sent" className="m-0 mb-1.5 text-title font-bold text-t1">Pengiriman sebelumnya</h2>
      {!list.length ? <p className="m-0 text-body text-t2">Belum ada.</p> : (
        <ul aria-label="Riwayat pengiriman" className="m-0 list-none p-0 text-body">
          {(all ? list : list.slice(0, RECENT)).map((l, i) => (
            <li key={i} className="border-t py-2 first:border-t-0 first:pt-0">
              <span className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 break-words text-t1"><b>{l.output}</b> ke {l.table}</span>
                <span className={cn('flex-none', l.status === 'ok' ? 'text-success' : 'text-error')}>{l.status === 'ok' ? 'Berhasil' : 'Gagal'}</span>
              </span>
              <span className="block text-t2 tabular-nums">{[l.at && fmtTime(l.at), PLATFORM[l.platform as Platform]?.name ?? l.platform, l.status === 'ok' && `${fmtNum(l.rows)} baris`, l.ref].filter(Boolean).join(', ')}</span>
              {l.note && <span className="block wrap-anywhere text-t2">{noteLines(l.note).join(' ')}</span>}
            </li>
          ))}
        </ul>
      )}
      {list.length > RECENT && <Button variant="link" size="md" className="px-0" onClick={() => setAll(!all)}>{all ? 'Ringkas' : `Tampilkan semua (${list.length})`}</Button>}
    </aside>
  )
}
