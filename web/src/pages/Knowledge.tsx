import { CircleAlert, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, type DataQuestion, type Knowledge } from '../api'
import { fmtNum, useAsync } from '../lib'
import type { JobCtx } from '../route'
import { ErrorBox, Loading, NativeSelect } from '../ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FIELD, Rows } from '@/components/knowledge/Rows'
import { Questions } from '@/components/knowledge/Questions'
import { cn } from '@/utils'

type Patch = Partial<Pick<Knowledge, 'brief' | 'glossary' | 'rules' | 'target_schema'>>
type Saved = { state: 'saving' } | { state: 'saved'; what: string; undo: Patch } | { state: 'failed'; why: string; retry: Patch }

/** What the person tells the co-pilot about the project, on one page. Everything saves itself. */
export function KnowledgePage({ job }: JobCtx) {
  const res = useAsync(() => api.knowledge(job.id), [job.id, job.pending.length])
  if (res.error && !res.data) return <div className="flex-1"><ErrorBox error={res.error} onRetry={res.reload} /></div>
  if (!res.data) return <Loading />
  return <Briefing key={job.id} job={job} loaded={res.data} />
}

function Briefing({ job, loaded }: { job: JobCtx['job']; loaded: Knowledge }) {
  const [k, setK] = useState(loaded)
  // Answers given on Persetujuan arrive from the server; the parts edited here are ours.
  const [seen, setSeen] = useState(loaded)
  if (seen !== loaded) { setSeen(loaded); setK((now) => ({ ...now, qa_log: loaded.qa_log, examples: loaded.examples })) }
  const [status, setStatus] = useState<Saved | null>(null)
  const [round, setRound] = useState(0)
  const notes = useAsync(() => api.knowledgeNotes(job.id), [job.id, round, loaded.qa_log.length])
  const asked = useAsync(() => api.knowledgeQuestions(job.id), [job.id, job.files.length, round])

  const latest = useRef(k)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const save = useCallback((patch: Patch, what: string) => {
    const undo = Object.fromEntries(Object.keys(patch).map((x) => [x, latest.current[x as keyof Patch]])) as Patch
    latest.current = { ...latest.current, ...patch }
    setK((now) => ({ ...now, ...patch }))
    setStatus({ state: 'saving' })
    // One at a time, in the order they were made: each patch replaces a whole section.
    queue.current = queue.current.then(async () => {
      try {
        await api.patchKnowledge(job.id, patch)
        setStatus({ state: 'saved', what, undo })
        setRound((r) => r + 1)
      } catch (e) { setStatus({ state: 'failed', why: (e as Error).message, retry: patch }) }
    })
  }, [job.id])

  const pending = useRef(new Map<string, boolean>())
  const notify = useMemo(() => {
    const on = (part: string) => (p: boolean) => { pending.current.set(part, p) }
    return { brief: on('brief'), glossary: on('glossary'), rules: on('rules'), target: on('target') }
  }, [])
  const unsaved = status?.state === 'failed' || status?.state === 'saving'
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (unsaved || [...pending.current.values()].some(Boolean)) e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [unsaved])

  const [skipped, setSkipped] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem(`mf-skip:${job.id}`) ?? '[]') } catch { return [] } })
  const skip = (q: DataQuestion) => { const next = [...skipped, q.key]; setSkipped(next); localStorage.setItem(`mf-skip:${job.id}`, JSON.stringify(next)) }
  const [answered, setAnswered] = useState<string[]>([])
  const questions = (asked.data ?? []).filter((q) => !skipped.includes(q.key) && !answered.includes(q.key))
  const answer = (q: DataQuestion, text: string) => {
    setAnswered((a) => [...a, q.key])
    const now = latest.current
    if (q.kind === 'sign') save({ rules: [...now.rules, `${q.rule} ${text}`] }, 'Tersimpan di Aturan')
    else save({ glossary: { ...now.glossary, [q.term!]: text } }, 'Tersimpan di Istilah')
  }
  const undo = (patch: Patch) => { setAnswered([]); save(patch, 'Dikembalikan') }

  const glossary = useMemo(() => Object.entries(k.glossary), [k.glossary])
  const rules = useMemo(() => k.rules.map((r) => [r]), [k.rules])
  const target = useMemo(() => Object.entries(k.target_schema ?? {}), [k.target_schema])
  const [q, setQ] = useState('')
  const find = q.trim().toLowerCase()
  const over = Object.values(notes.data?.left_out ?? {}).reduce((a, b) => a + b, 0)

  return (
    <div className="@container min-h-0 min-w-0 flex-1 overflow-auto">
      <div className="max-w-[2280px] px-4 pt-6 pb-10 sm:px-8">
        <header className="mb-4 flex flex-wrap items-end gap-x-6 gap-y-2">
          <div className="min-w-0 flex-1 basis-80">
            <h1 className="m-0 text-2xl leading-tight font-bold tracking-tight text-t1">Pengetahuan</h1>
            <p className="m-0 mt-0.5 text-body text-t2">Tulis seperti menjelaskan ke rekan baru. Co-pilot membacanya di setiap pesan.</p>
          </div>
        </header>

        <div className="@min-[1200px]:grid @min-[1200px]:grid-cols-[minmax(0,1fr)_340px] @min-[1200px]:items-start @min-[1200px]:gap-x-8 @min-[1700px]:grid-cols-[minmax(0,1fr)_440px]">
          <div className="min-w-0 border border-border-strong bg-surface">
            <Questions list={questions} onAnswer={answer} onSkip={skip} />
            <Part title="Tentang proyek" hint="Untuk apa datanya, siapa yang memakai hasilnya.">
              <Brief value={k.brief} onPending={notify.brief} onCommit={(brief) => save({ brief }, 'Tersimpan')} />
            </Part>
            <div className="border-t @min-[1500px]:grid @min-[1500px]:grid-cols-2 @min-[1500px]:divide-x @min-[1500px]:[&>section]:border-t-0">
              <Part title="Istilah" hint="Kata yang artinya khusus di tempat Anda, dan nama lain yang biasa dipakai."
                extra={glossary.length > 8 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari istilah" aria-label="Cari istilah" className="h-[var(--control-h)] w-44 bg-canvas text-body" />}>
                {find ? (
                  <Found list={glossary.filter((g) => g.join(' ').toLowerCase().includes(find))} onClear={() => setQ('')} />
                ) : (
                  <Rows value={glossary} width={2} noun="istilah" addLabel="Tambah istilah" className="sm:grid-cols-[minmax(110px,0.5fr)_minmax(0,1fr)]" onPending={notify.glossary}
                    onCommit={(next, what) => save({ glossary: Object.fromEntries(next) }, what)}
                    problem={([term, means = ''], others) => (!term.trim() ? 'Istilahnya belum diisi.' : others.some(([t]) => t.trim().toLowerCase() === term.trim().toLowerCase()) ? `“${term.trim()}” sudah ada.` : !means.trim() ? 'Artinya belum diisi.' : null)}>
                    {({ cells, set }) => (
                      <>
                        <textarea rows={1} className={cn(FIELD, 'font-bold')} value={cells[0]} onChange={(e) => set(0, e.target.value)} aria-label={cells[0] ? `Istilah ${cells[0]}` : 'Istilah baru'} placeholder="Contoh: omzet" />
                        <textarea rows={1} className={FIELD} value={cells[1] ?? ''} onChange={(e) => set(1, e.target.value)} aria-label={cells[0] ? `Arti ${cells[0]}` : 'Arti istilah baru'} placeholder="Contoh: Qty dikali Harga, belum dikurangi diskon" />
                      </>
                    )}
                  </Rows>
                )}
              </Part>
              <Part title="Aturan" hint="Yang selalu harus diikuti. Satu aturan per baris, sejelas mungkin.">
                <Rows value={rules} noun="aturan" addLabel="Tambah aturan" className="grid-cols-[20px_minmax(0,1fr)]" onPending={notify.rules}
                  onCommit={(next, what) => save({ rules: next.map(([r]) => r) }, what)}
                  problem={([r], others) => (others.some(([o]) => o.trim().toLowerCase() === r.trim().toLowerCase()) ? 'Aturan ini sudah ada.' : null)}>
                  {({ cells, n, set }) => (
                    <>
                      <span className="pt-2 text-right text-caption text-t3 tabular-nums" aria-hidden>{n}</span>
                      <textarea rows={1} className={FIELD} value={cells[0]} onChange={(e) => set(0, e.target.value)} aria-label={`Aturan ${n}`} placeholder="Contoh: Baris dengan Qty 0 adalah retur dan tidak ikut dihitung" />
                    </>
                  )}
                </Rows>
              </Part>
            </div>
            <Part title="Hasil yang diharapkan" hint="Kolom yang harus ada di hasil akhir. Kosongkan kalau belum tahu.">
              <Rows value={target} width={2} noun="kolom" addLabel="Tambah kolom" className="grid-cols-[minmax(0,1fr)_minmax(120px,180px)] @min-[1500px]:max-w-[720px]" onPending={notify.target}
                onCommit={(next, what) => save({ target_schema: next.length ? Object.fromEntries(next) : null }, what)}
                problem={([c, t = ''], others) => (!c.trim() ? 'Nama kolomnya belum diisi.' : others.some(([o]) => o.trim() === c.trim()) ? `Kolom “${c.trim()}” sudah ada.` : !t ? 'Pilih jenis isinya.' : null)}>
                {({ cells, set }) => (
                  <>
                    <textarea rows={1} className={FIELD} value={cells[0]} onChange={(e) => set(0, e.target.value)} aria-label={cells[0] ? `Kolom ${cells[0]}` : 'Kolom baru'} placeholder="Contoh: Total_Omzet" />
                    <TypeSelect value={cells[1] ?? ''} onChange={(v) => set(1, v)} label={cells[0] ? `Jenis isi ${cells[0]}` : 'Jenis isi kolom baru'} />
                  </>
                )}
              </Rows>
            </Part>
          </div>

          <aside aria-label="Yang diketahui Co-pilot" className="mt-8 flex min-w-0 flex-col gap-7 @min-[1200px]:sticky @min-[1200px]:top-6 @min-[1200px]:mt-0">
            {job.pending.length > 0 && (
              <section>
                <h2 className="m-0 mb-1.5 text-title font-bold text-t1">Co-pilot menunggu jawaban</h2>
                <ul className="m-0 list-none p-0">{job.pending.map((x) => <li key={x.id} className="border-t py-2 text-body break-words text-t1 first:border-t-0 first:pt-0">{x.question}</li>)}</ul>
                <a className="tap inline-flex items-center text-body font-medium" href={`#/${encodeURIComponent(job.id)}/approvals`}>Jawab di Persetujuan</a>
              </section>
            )}
            <section>
              <h2 className="m-0 mb-1.5 text-title font-bold text-t1">Jawaban Anda sebelumnya</h2>
              {k.qa_log.length === 0 ? <p className="m-0 text-body text-t2">Belum ada. Kalau Co-pilot bertanya dan Anda menjawab, jawabannya diingat di sini.</p>
                : <Answers list={k.qa_log} />}
            </section>
            {k.examples.length > 0 && (
              <section>
                <h2 className="m-0 mb-1.5 text-title font-bold text-t1">Contoh pipeline</h2>
                {k.examples.map((e) => <details key={e.title} className="border-t py-1.5 text-body first:border-t-0"><summary className="cursor-pointer text-t1">{e.title}</summary><pre className="m-0 mt-1.5 max-h-60 overflow-auto font-mono text-caption whitespace-pre-wrap text-t2">{e.spec}</pre></details>)}
              </section>
            )}
            <section>
              <h2 className="m-0 mb-1.5 text-title font-bold text-t1">Yang dibaca Co-pilot</h2>
              {over > 0 && (
                <p className="m-0 mb-2 flex gap-2 text-body text-t1"><CircleAlert className="mt-[3px] size-3.5 flex-none text-warning" aria-hidden /><span>Terlalu panjang: {over} isi terakhir tidak ikut dikirim. Aturan didahulukan, lalu istilah, lalu jawaban lama. Ringkas atau hapus yang tidak perlu.</span></p>
              )}
              {!notes.data ? <p className="m-0 text-body text-t2">{notes.error ? 'Tidak bisa dibaca sekarang.' : ' '}</p>
                : !notes.data.text ? <p className="m-0 text-body text-t2">Belum ada apa-apa. Co-pilot hanya melihat file Anda.</p> : (
                  <>
                    <p className="m-0 text-body text-t2">Terpakai {fmtNum(Math.max(1, Math.round((notes.data.used / notes.data.limit) * 100)))}% dari ruang yang tersedia.</p>
                    <details className="mt-1 text-body"><summary className="cursor-pointer text-t2 hover:text-t1">Lihat teks lengkapnya</summary><pre className="m-0 mt-2 max-h-80 overflow-auto border bg-surface p-3 font-mono text-caption leading-relaxed whitespace-pre-wrap text-t1">{notes.data.text.trim()}</pre></details>
                  </>
                )}
            </section>
          </aside>
        </div>
      </div>
      <Status s={status} onUndo={undo} onRetry={(p) => save(p, 'Tersimpan')} onDone={() => setStatus((s) => (s?.state === 'saved' ? null : s))} />
    </div>
  )
}

function Part({ title, hint, extra, children }: { title: string; hint: string; extra?: ReactNode; children: ReactNode }) {
  const id = `part-${title.toLowerCase().replace(/\s+/g, '-')}`
  return (
    <section aria-labelledby={id} className="min-w-0 border-t px-4 py-4 first:border-t-0 sm:px-5">
      <div className="mb-1.5 flex flex-wrap items-start gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id={id} className="m-0 text-title font-bold text-t1">{title}</h2>
          <p className="m-0 mt-0.5 text-body text-t2">{hint}</p>
        </div>
        {extra}
      </div>
      <div className="-mx-2">{children}</div>
    </section>
  )
}

const SHOWN_MS = 12_000

/** Stays at the bottom of the view, so it is seen wherever the change was made. */
function Status({ s, onUndo, onRetry, onDone }: { s: Saved | null; onUndo: (p: Patch) => void; onRetry: (p: Patch) => void; onDone: () => void }) {
  useEffect(() => {
    if (s?.state !== 'saved') return
    const t = window.setTimeout(onDone, SHOWN_MS)
    return () => window.clearTimeout(t)
  // Only a new save starts the clock again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s])
  return (
    <div role={s?.state === 'failed' ? 'alert' : 'status'}
      className={cn('sticky bottom-4 z-10 mx-auto flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center gap-2 text-body', s && 'border border-border-strong bg-raised px-3 py-1.5 shadow-[var(--shadow-pop)]')}>
      {s?.state === 'saving' && <span className="text-t2">Menyimpan…</span>}
      {s?.state === 'saved' && <><span className="text-t2">{s.what}</span><Button variant="ghost" size="md" onClick={() => onUndo(s.undo)}><Undo2 />Urungkan</Button></>}
      {s?.state === 'failed' && <><span className="text-error">Belum tersimpan: {s.why}</span><Button variant="outline" size="md" onClick={() => onRetry(s.retry)}>Coba lagi</Button></>}
    </div>
  )
}

function Brief({ value, onCommit, onPending }: { value: string; onCommit: (v: string) => void; onPending: (p: boolean) => void }) {
  const [v, setV] = useState(value)
  const [seen, setSeen] = useState(value)
  if (seen !== value) { setSeen(value); setV(value) }
  useEffect(() => { onPending(v.trim() !== value) }, [v, value, onPending])
  return (
    <textarea rows={2} className={cn(FIELD, 'max-w-[90ch]')} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v.trim() !== value) onCommit(v.trim()) }}
      aria-label="Tentang proyek" placeholder="Contoh: Rekap penjualan ATK per cabang untuk rapat bulanan direksi. Data diunggah tim penjualan setiap awal bulan." />
  )
}

/** Search only reads: while rows are filtered away, saving the list could lose them. */
function Found({ list, onClear }: { list: [string, string][]; onClear: () => void }) {
  return (
    <div className="px-2">
      {list.length === 0 ? <p className="m-0 text-body text-t2">Tidak ada yang cocok.</p>
        : <dl className="m-0">{list.map(([t, d]) => <div key={t} className="grid gap-x-4 border-t py-1.5 text-body first:border-t-0 sm:grid-cols-[minmax(110px,0.5fr)_minmax(0,1fr)]"><dt className="font-bold break-words text-t1">{t}</dt><dd className="m-0 break-words text-t1">{d}</dd></div>)}</dl>}
      <Button variant="link" size="md" className="px-0" onClick={onClear}>Tampilkan semua untuk mengubah</Button>
    </div>
  )
}

const TYPES: [string, string][] = [['VARCHAR', 'Teks'], ['DOUBLE', 'Angka'], ['BIGINT', 'Angka bulat'], ['DATE', 'Tanggal'], ['BOOLEAN', 'Ya atau tidak']]
function TypeSelect({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const known = TYPES.some(([t]) => t === value)
  return (
    <NativeSelect aria-label={label} className="max-md:h-11" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" disabled>Jenis isi</option>
      {TYPES.map(([t, w]) => <option key={t} value={t}>{w}</option>)}
      {value && !known && <option value={value}>{value}</option>}
    </NativeSelect>
  )
}

const RECENT = 5
function Answers({ list }: { list: Knowledge['qa_log'] }) {
  const [all, setAll] = useState(false)
  const newest = [...list].reverse()
  return (
    <>
      <dl className="m-0 text-body">
        {(all ? newest : newest.slice(0, RECENT)).map((x, i) => (
          <div key={i} className="border-t py-2 first:border-t-0 first:pt-0"><dt className="break-words text-t2">{x.question}</dt><dd className="m-0 mt-0.5 font-medium break-words text-t1">{x.answer === 'yes' ? 'Ya' : x.answer === 'no' ? 'Tidak' : x.answer}</dd></div>
        ))}
      </dl>
      {list.length > RECENT && <Button variant="link" size="md" className="px-0" onClick={() => setAll(!all)}>{all ? 'Ringkas' : `Tampilkan semua (${list.length})`}</Button>}
    </>
  )
}
