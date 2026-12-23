import { RUN_STATUS_LABEL } from '@/labels'
import { useState, type FormEvent } from 'react'
import { ArrowRight, CheckCircle2, CircleDashed, ClipboardCheck, Copy, DatabaseZap, FileCode2, Lock, Play, TriangleAlert } from 'lucide-react'
import { api } from '@/api'
import { fmtNum, fmtRel, fmtTime, toast, useAction, useAsync, useNow } from '@/lib'
import type { JobCtx } from '@/route'
import { Callout, Empty, ErrorBox, Field, Loading, NativeSelect, Section } from '@/ui'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tip } from '@/components/tip'
import { gateReason } from '@/gates'
import { cn } from '@/utils'
import { Step, type Check } from './Step'

const REQUIRED = ['database', 'schema', 'stage'] as const
type Req = (typeof REQUIRED)[number]

export function LoadPanel({ job, gates, reload }: JobCtx) {
  const spec = useAsync(async () => {
    const s = await api.spec(job.id)
    return (s.text ? JSON.parse(s.text).outputs ?? {} : {}) as Record<string, { load?: { table: string; mode: string; keys?: string[] } }>
  }, [job.id, job.spec_version])
  const now = useNow()
  const outputs = Object.entries(spec.data ?? {})
  const loadable = outputs.filter(([, o]) => o.load)
  const [output, setOutput] = useState('')
  const [form, setForm] = useState({ platform: 'snowflake', database: '', schema: '', stage: '', existing: '' })
  const [plan, setPlan] = useState<{ text?: string; error?: string } | null>(null)
  const [rec, setRec] = useState({ status: 'ok' as 'ok' | 'failed', rows: '', note: '' })
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const [tried, setTried] = useState(false)
  const [recTried, setRecTried] = useState(false)
  const missing = (k: Req) => !form[k].trim()
  const fieldErr = (k: Req) => (tried || touched[k]) && missing(k) ? 'Wajib diisi' : undefined
  const chosen = output || loadable[0]?.[0] || ''
  const loadGates = gates.filter((g) => g.blocks === 'load')
  const last = job.runs.at(-1)
  const current = job.spec_version ? `v${job.spec_version}` : null
  const approvals = `#/${encodeURIComponent(job.id)}/approvals`

  // Mirrors moyung's plan_load preconditions so the button can say why it is locked.
  const checks: Check[] = [
    !last ? { key: 'run', ok: false, label: 'Belum ada eksekusi', detail: 'Jalankan pipeline dulu.', action: <Button size="sm" variant="outline" className="h-7 text-xs" asChild><a href={`#/${encodeURIComponent(job.id)}/flow`}><Play />Buka Alur</a></Button> }
      : last.status === 'failed' ? { key: 'run', ok: false, label: <>Eksekusi terakhir <span className="tabular-nums">{last.ref}</span> gagal</>, detail: 'Perbaiki lalu jalankan ulang.', action: <Button size="sm" variant="outline" className="h-7 text-xs" asChild><a href={`#/${encodeURIComponent(job.id)}/runs`}>Lihat eksekusi</a></Button> }
      : current && last.ref !== current ? { key: 'run', ok: false, label: <>Eksekusi terakhir untuk <span className="tabular-nums">{last.ref}</span>, spec sekarang <span className="tabular-nums">{current}</span></>, detail: 'Rencana dibuat dari eksekusi versi yang sama. Jalankan ulang dulu.', action: <Button size="sm" variant="outline" className="h-7 text-xs" asChild><a href={`#/${encodeURIComponent(job.id)}/flow`}><Play />Jalankan di Alur</a></Button> }
      : { key: 'run', ok: true, label: <>Eksekusi terakhir <span className="tabular-nums">{last.ref}</span>: {RUN_STATUS_LABEL[last.status] ?? last.status}</>, detail: fmtTime(last.at) },
    ...loadGates.map((g): Check => g.blocking
      ? { key: g.checkpoint, ok: false, label: <span className="tabular-nums">{g.checkpoint}</span>, detail: gateReason(g.reason), title: g.reason,
          action: <Button size="sm" variant="outline" className="h-7 border-warning/40 text-xs text-warning hover:bg-warning/10 hover:text-warning" asChild><a href={approvals}>Setujui<ArrowRight className="size-3" /></a></Button> }
      : { key: g.checkpoint, ok: true, label: <span className="tabular-nums">{g.checkpoint}</span>, detail: `Disetujui ${g.approval?.by ?? ''}${g.approval ? ` · ${fmtTime(g.approval.at)}` : ''}` }),
  ]
  const blockers = checks.filter((c) => !c.ok)
  const ready = blockers.length === 0
  const recorded = job.planned && job.loads.some((l) => l.output === job.planned!.output && l.ref === job.planned!.ref && l.table === job.planned!.table)
  const active = !ready ? 1 : !plan?.text && !job.planned ? 2 : job.planned && !recorded ? 3 : 0

  const [busy, act] = useAction()
  const doPlan = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (!ready || busy || REQUIRED.some(missing)) return
    act(async () => {
      try {
        const r = await api.planLoad(job.id, { platform: form.platform, output: chosen, database: form.database, schema: form.schema, stage: form.stage,
          existing_columns: form.existing.split('\n').map((x) => x.trim()).filter(Boolean) })
        setPlan({ text: String(r.text ?? '') })
        reload()
      } catch (x) { setPlan({ error: (x as Error).message }) }
    })
  }
  const rowsErr = rec.status !== 'ok' ? undefined : rec.rows === '' ? 'Wajib diisi' : Number(rec.rows) < 0 || !Number.isInteger(Number(rec.rows)) ? 'Bilangan bulat ≥ 0' : undefined
  const shownRowsErr = recTried || rec.rows !== '' ? rowsErr : undefined
  const doRecord = () => {
    setRecTried(true)
    if (rowsErr) return
    act(async () => {
      await api.recordLoad(job.id, { output: chosen, status: rec.status, rows: Number(rec.rows || 0), note: rec.note })
      toast('hasil muat dicatat'); setRec({ status: 'ok', rows: '', note: '' }); setRecTried(false); reload()
    })
  }
  const copy = () => navigator.clipboard?.writeText(plan?.text ?? '').then(() => toast('SQL disalin'), () => toast('Gagal menyalin', { error: true }))

  if (spec.loading && !spec.data) return <Loading />
  if (spec.error) return <ErrorBox error={spec.error} onRetry={spec.reload} />
  if (!loadable.length) {
    return (
      <Empty center icon={DatabaseZap} title="Belum ada output dengan load" action={<Button size="md" variant="outline" asChild><a href={`#/${encodeURIComponent(job.id)}/flow`}>Buka Alur untuk Edit JSON</a></Button>}>
        Tambahkan <code className="font-mono">load: {'{table, mode}'}</code> pada output di spec (Edit JSON di Alur). Database, schema, dan stage tidak ditulis di spec; diisi di sini.
      </Empty>
    )
  }
  const planButton = (
    <Button size="md" type="submit" className="w-full" variant={ready ? 'default' : 'blocked'} disabled={busy && ready} aria-disabled={!ready || undefined} aria-describedby={!ready ? 'plan-blockers' : undefined}>
      {ready ? <><FileCode2 />{busy ? 'Membuat...' : 'Buat rencana'}</> : <><Lock />Buat rencana</>}
    </Button>
  )
  return (
    <>
      <form noValidate className="flex w-[440px] flex-none flex-col overflow-auto border-r bg-surface" onSubmit={doPlan}>
        <Section>
          <h2 className="m-0 text-title font-semibold">Rencana muat</h2>
          <p className="mt-1 mb-0 text-xs text-t3">Library hanya membuat SQL. Server ini tidak connect ke warehouse; Anda menjalankan SQL lalu mencatat hasilnya.</p>
        </Section>
        <Section bordered={false} className="flex flex-col gap-3">
          <Field label="Output" htmlFor="load-output">
            <NativeSelect id="load-output" className="tabular-nums" value={chosen} onChange={(e) => setOutput(e.target.value)}>
              {loadable.map(([n, o]) => <option key={n} value={n}>{n} -&gt; {o.load!.table} ({o.load!.mode})</option>)}
            </NativeSelect>
          </Field>
          <Field label="Platform" htmlFor="load-platform">
            <NativeSelect id="load-platform" className="tabular-nums" value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
              {['snowflake', 'databricks', 'bigquery'].map((p) => <option key={p}>{p}</option>)}
            </NativeSelect>
          </Field>
          {REQUIRED.map((k) => (
            <Field key={k} label={k[0].toUpperCase() + k.slice(1)} htmlFor={`load-${k}`} error={fieldErr(k)}>
              <Input id={`load-${k}`} className="font-mono" required aria-invalid={!!fieldErr(k) || undefined} value={form[k]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })} onBlur={() => setTouched((t) => ({ ...t, [k]: true }))} />
            </Field>
          ))}
          <p className="m-0 text-xs text-t3">Database, schema, dan stage dari Anda atau pengetahuan proyek; agent tidak boleh menebaknya.</p>
          <Field label="Kolom tabel target (opsional)" htmlFor="load-existing" hint='Hasil DESCRIBE, satu "nama TIPE" per baris. Tabel yang tidak cocok ditolak.'>
            <Textarea id="load-existing" className="font-mono" rows={3} value={form.existing} onChange={(e) => setForm({ ...form, existing: e.target.value })} placeholder={'unit VARCHAR\nqty DOUBLE'} />
          </Field>
          {ready ? planButton : <Tip content={<span>Selesaikan dulu: {blockers.map((b) => b.key).join(', ')}</span>}>{planButton}</Tip>}
          {!ready && (
            <p id="plan-blockers" className="m-0 flex items-start gap-1.5 text-xs text-warning">
              <Lock className="mt-0.5 size-3 flex-none" />
              moyung menolak rencana sampai {blockers.length} prasyarat di langkah 1 terpenuhi.
            </p>
          )}
        </Section>
      </form>

      <section className="min-w-0 flex-1 overflow-auto">
        <div className="w-full max-w-5xl px-8 py-6">
          <Step n={1} title="Pemeriksaan sebelum muat" state={ready ? 'done' : 'active'} meta={`${checks.length - blockers.length}/${checks.length} terpenuhi`}>
            <div className="overflow-hidden rounded-panel border bg-surface divide-y">
              {checks.map((c) => (
                <div key={c.key} className={cn('flex items-center gap-3 px-3 py-2.5', !c.ok && 'bg-warning/[0.04]')}>
                  {c.ok ? <CheckCircle2 className="size-4 flex-none text-success" /> : <CircleDashed className="size-4 flex-none text-warning" />}
                  <div className="min-w-0 flex-1">
                    <div className="text-body text-t1">{c.label}</div>
                    {c.detail && <div className="mt-0.5 text-xs text-t3" title={c.title}>{c.detail}</div>}
                  </div>
                  {c.action ?? (c.ok && <Badge variant="success">Berhasil</Badge>)}
                </div>
              ))}
            </div>
          </Step>

          <Step n={2} title="Rencana SQL" state={!ready ? 'locked' : active === 2 ? 'active' : plan?.text || job.planned ? 'done' : 'todo'}
            meta={job.planned ? <span className="tabular-nums">terakhir: {job.planned.output} → {job.planned.table} ({job.planned.platform}, {job.planned.ref})</span> : undefined}>
            {plan?.error ? (
              <Callout tone="error" icon={TriangleAlert} role="alert">
                <pre className="m-0 font-mono text-xs whitespace-pre-wrap">{plan.error}</pre>
              </Callout>
            ) : plan?.text ? (
              <div className="overflow-hidden rounded-lg border bg-canvas">
                <div className="flex items-center gap-2 border-b bg-surface px-3 py-1.5">
                  <FileCode2 className="size-3.5 text-t3" />
                  <span className="tabular-nums text-caption text-t3">{chosen} → {form.platform}</span>
                  <Tip content="Salin SQL">
                    <Button type="button" variant="ghost" size="icon-sm" className="ml-auto size-7 text-t2" aria-label="Salin SQL" onClick={copy}><Copy /></Button>
                  </Tip>
                </div>
                <pre className="m-0 max-h-[420px] overflow-auto p-3 font-mono text-xs leading-relaxed text-t1">{plan.text}</pre>
              </div>
            ) : (
              <div className={cn('flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 text-center', ready ? 'border-input' : 'border-input/60')}>
                <span className={cn('grid size-9 place-items-center rounded-lg', ready ? 'bg-link/10 text-link' : 'bg-raised text-t3')}>{ready ? <FileCode2 className="size-4" /> : <Lock className="size-4" />}</span>
                <p className="m-0 text-body text-t2">{ready ? 'Skrip SQL muncul di sini.' : 'Terkunci sampai prasyarat terpenuhi.'}</p>
                <p className="m-0 text-xs text-t3">{ready ? 'Isi form di kiri lalu tekan Buat rencana. Server tidak menjalankan SQL ini.' : 'Selesaikan langkah 1, lalu isi form di kiri.'}</p>
              </div>
            )}
          </Step>

          <Step n={3} title="Catat hasil" state={!job.planned ? 'locked' : active === 3 ? 'active' : recorded ? 'done' : 'todo'}
            meta={job.planned ? undefined : 'tersedia setelah ada rencana'}>
            {job.planned ? (
              <div className="flex max-w-3xl flex-wrap items-start gap-2">
                <Field label="Hasil" htmlFor="rec-status" className="w-[120px]">
                  <NativeSelect id="rec-status" value={rec.status} onChange={(e) => setRec({ ...rec, status: e.target.value as 'ok' | 'failed' })}>
                    <option value="ok">ok</option><option value="failed">failed</option>
                  </NativeSelect>
                </Field>
                <Field label="Jumlah baris" htmlFor="rec-rows" className="w-[140px]" error={shownRowsErr}>
                  <Input id="rec-rows" className="font-mono" type="number" min={0} step={1} value={rec.rows} onChange={(e) => setRec({ ...rec, rows: e.target.value })} required={rec.status === 'ok'} aria-invalid={!!shownRowsErr || undefined} />
                </Field>
                <Field label="Catatan" htmlFor="rec-note" className="min-w-[220px] flex-1">
                  <Input id="rec-note" value={rec.note} onChange={(e) => setRec({ ...rec, note: e.target.value })} placeholder={rec.status === 'failed' ? 'Pesan error dari warehouse' : 'Opsional'} />
                </Field>
                <Button size="md" type="button" className="mt-[22px]" onClick={doRecord} disabled={busy}><ClipboardCheck />Catat</Button>
              </div>
            ) : <p className="m-0 text-xs text-t3">Setelah SQL dijalankan di warehouse, catat hasilnya di sini.</p>}
          </Step>

          <Step n={4} title="Riwayat muat" state={job.loads.length ? 'done' : 'todo'} meta={job.loads.length ? `${job.loads.length} catatan` : undefined}>
            {job.loads.length === 0 ? <p className="m-0 text-xs text-t3">Belum ada.</p> : (
              <div className="overflow-hidden rounded-panel border bg-surface">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>waktu</TableHead><TableHead>versi</TableHead><TableHead>output</TableHead><TableHead>tabel</TableHead><TableHead>platform</TableHead>
                      <TableHead>hasil</TableHead><TableHead className="text-right">baris</TableHead><TableHead>catatan</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {[...job.loads].reverse().map((l, i) => (
                      <TableRow key={i}>
                        <TableCell>{l.at ? <Tip content={fmtTime(l.at)}><span tabIndex={0} className="tabular-nums text-xs text-t3">{fmtRel(l.at, now)}</span></Tip> : <span className="text-t3">—</span>}</TableCell>
                        <TableCell>{l.ref ? <span className="tabular-nums text-xs text-t2">{l.ref}</span> : <span className="text-t3">—</span>}</TableCell>
                        <TableCell className="tabular-nums text-xs">{l.output}</TableCell>
                        <TableCell className="tabular-nums text-xs">{l.table}</TableCell>
                        <TableCell className="tabular-nums text-caption text-t2">{l.platform}</TableCell>
                        <TableCell><Badge variant={l.status === 'ok' ? 'success' : 'error'} dot>{RUN_STATUS_LABEL[l.status] ?? l.status}</Badge></TableCell>
                        <TableCell className="text-right  tabular-nums">{fmtNum(l.rows)}</TableCell>
                        <TableCell className="text-xs text-t2">{l.note || <span className="text-t3">—</span>}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Step>
        </div>
      </section>
    </>
  )
}
