import { useState, type FormEvent, type ReactNode } from 'react'
import { ArrowRight, Brain, Check, CheckCircle2, CircleDashed, ClipboardCheck, Copy, DatabaseZap, FileCode2, Lock, Play, TriangleAlert } from 'lucide-react'
import { api } from '../api'
import { fmtNum, fmtRel, fmtTime, toast, useAction, useAsync, useDebounced, useNow } from '../lib'
import type { JobCtx } from '../route'
import { Callout, Empty, ErrorBox, Field, Loading, NativeSelect, Section, Status, Tabs } from '../ui'
import { SideBar } from '@/components/SideBar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tip } from '@/components/tip'
import { gateReason } from '@/gates'
import { cn } from '@/utils'

export function LoadPage(ctx: JobCtx) {
  const [tab, setTab] = useState<'load' | 'ml'>('load')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Tabs value={tab} onChange={setTab} tabs={[['load', 'Muat ke warehouse'], ['ml', 'Persiapan ML']]} />
      <div className="flex min-h-0 flex-1">
        {tab === 'load' ? <LoadPanel {...ctx} /> : <MlPanel {...ctx} />}
      </div>
    </div>
  )
}

type Check = { key: string; ok: boolean; label: ReactNode; detail?: ReactNode; title?: string; action?: ReactNode }

/** Numbered step with a rail; the step that waits on the user is highlighted. */
function Step({ n, title, state, children, meta }: { n: number; title: string; state: 'done' | 'active' | 'todo' | 'locked'; children: ReactNode; meta?: ReactNode }) {
  return (
    <section className="relative flex gap-4 pb-7 last:pb-0">
      <div className="flex flex-col items-center">
        <span className={cn(
          'grid size-7 flex-none place-items-center rounded-full border font-mono text-xs font-semibold',
          state === 'done' && 'border-success/40 bg-success/10 text-success',
          state === 'active' && 'border-link bg-link/15 text-link shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_12%,transparent)]',
          state === 'todo' && 'border-input bg-surface text-t3',
          state === 'locked' && 'border-dashed border-input bg-transparent text-t3',
        )}>
          {state === 'done' ? <Check className="size-3.5" /> : state === 'locked' ? <Lock className="size-3" /> : n}
        </span>
        <span className="mt-1 w-px flex-1 bg-border [section:last-child_&]:hidden" />
      </div>
      <div className="min-w-0 flex-1 pt-0.5">
        <div className="mb-3 flex items-center gap-2">
          <h2 className={cn('m-0 text-[13px] font-semibold', state === 'active' ? 'text-t1' : 'text-t2')}>{title}</h2>
          {state === 'active' && <Badge variant="info" className="h-[18px] px-1.5 text-[10.5px]">perlu aksi</Badge>}
          {meta && <span className="ml-auto text-xs text-t3">{meta}</span>}
        </div>
        {children}
      </div>
    </section>
  )
}

function LoadPanel({ job, gates, reload }: JobCtx) {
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
  const chosen = output || loadable[0]?.[0] || ''
  const loadGates = gates.filter((g) => g.blocks === 'load')
  const last = job.runs.at(-1)
  const current = job.spec_version ? `v${job.spec_version}` : null
  const approvals = `#/${encodeURIComponent(job.id)}/approvals`

  // Mirrors moyung's plan_load preconditions so the button can say why it is locked.
  const checks: Check[] = [
    !last ? { key: 'run', ok: false, label: 'Belum ada run', detail: 'Jalankan pipeline dulu.', action: <Button size="sm" variant="outline" className="h-7 text-xs" asChild><a href={`#/${encodeURIComponent(job.id)}/flow`}><Play />Buka Alur</a></Button> }
      : last.status === 'failed' ? { key: 'run', ok: false, label: <>Run terakhir <span className="font-mono">{last.ref}</span> gagal</>, detail: 'Perbaiki lalu jalankan ulang.', action: <Button size="sm" variant="outline" className="h-7 text-xs" asChild><a href={`#/${encodeURIComponent(job.id)}/runs`}>Lihat run</a></Button> }
      : current && last.ref !== current ? { key: 'run', ok: false, label: <>Run terakhir untuk <span className="font-mono">{last.ref}</span>, spec sekarang <span className="font-mono">{current}</span></>, detail: 'Rencana dibuat dari run versi yang sama. Jalankan ulang dulu.', action: <Button size="sm" variant="outline" className="h-7 text-xs" asChild><a href={`#/${encodeURIComponent(job.id)}/flow`}><Play />Jalankan di Alur</a></Button> }
      : { key: 'run', ok: true, label: <>Run terakhir <span className="font-mono">{last.ref}</span>: {last.status}</>, detail: fmtTime(last.at) },
    ...loadGates.map((g): Check => g.blocking
      ? { key: g.checkpoint, ok: false, label: <span className="font-mono">{g.checkpoint}</span>, detail: gateReason(g.reason), title: g.reason,
          action: <Button size="sm" variant="outline" className="h-7 border-warning/40 text-xs text-warning hover:bg-warning/10 hover:text-warning" asChild><a href={approvals}>Setujui<ArrowRight className="size-3" /></a></Button> }
      : { key: g.checkpoint, ok: true, label: <span className="font-mono">{g.checkpoint}</span>, detail: `Disetujui ${g.approval?.by ?? ''}${g.approval ? ` · ${fmtTime(g.approval.at)}` : ''}` }),
  ]
  const blockers = checks.filter((c) => !c.ok)
  const ready = blockers.length === 0
  const recorded = job.planned && job.loads.some((l) => l.output === job.planned!.output && l.ref === job.planned!.ref && l.table === job.planned!.table)
  const active = !ready ? 1 : !plan?.text && !job.planned ? 2 : job.planned && !recorded ? 3 : 0

  const [busy, act] = useAction()
  const doPlan = (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    act(async () => {
      try {
        const r = await api.planLoad(job.id, { platform: form.platform, output: chosen, database: form.database, schema: form.schema, stage: form.stage,
          existing_columns: form.existing.split('\n').map((x) => x.trim()).filter(Boolean) })
        setPlan({ text: String(r.text ?? '') })
        reload()
      } catch (x) { setPlan({ error: (x as Error).message }) }
    })
  }
  const rowsBad = rec.status === 'ok' && (rec.rows === '' || Number(rec.rows) < 0)
  const doRecord = () => {
    if (rowsBad) return
    act(async () => {
      await api.recordLoad(job.id, { output: chosen, status: rec.status, rows: Number(rec.rows || 0), note: rec.note })
      toast('hasil muat dicatat'); setRec({ status: 'ok', rows: '', note: '' }); reload()
    })
  }
  const copy = () => navigator.clipboard?.writeText(plan?.text ?? '').then(() => toast('SQL disalin'), () => toast('Gagal menyalin', { error: true }))

  if (spec.loading && !spec.data) return <Loading />
  if (spec.error) return <ErrorBox error={spec.error} onRetry={spec.reload} />
  if (!loadable.length) {
    return (
      <Empty center icon={DatabaseZap} title="Belum ada output dengan load">
        Tambahkan <code className="font-mono">load: {'{table, mode}'}</code> pada output di spec (Edit JSON di Alur). Database, schema, dan stage tidak ditulis di spec; diisi di sini.
      </Empty>
    )
  }
  const planButton = (
    <Button size="md" type="submit" className="w-full" variant={ready ? 'default' : 'blocked'} disabled={busy || !ready} aria-describedby={!ready ? 'plan-blockers' : undefined}>
      {ready ? <><FileCode2 />{busy ? 'Membuat...' : 'Buat rencana'}</> : <><Lock />Buat rencana</>}
    </Button>
  )
  return (
    <>
      <form className="flex w-[440px] flex-none flex-col overflow-auto border-r bg-surface" onSubmit={doPlan}>
        <Section>
          <h2 className="m-0 text-[15px] font-semibold">Rencana muat</h2>
          <p className="mt-1 mb-0 text-xs text-t3">Library hanya membuat SQL. Server ini tidak connect ke warehouse; Anda menjalankan SQL lalu mencatat hasilnya.</p>
        </Section>
        <Section bordered={false} className="flex flex-col gap-3">
          <Field label="Output" htmlFor="load-output">
            <NativeSelect id="load-output" className="font-mono" value={chosen} onChange={(e) => setOutput(e.target.value)}>
              {loadable.map(([n, o]) => <option key={n} value={n}>{n} -&gt; {o.load!.table} ({o.load!.mode})</option>)}
            </NativeSelect>
          </Field>
          <Field label="Platform" htmlFor="load-platform">
            <NativeSelect id="load-platform" className="font-mono" value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
              {['snowflake', 'databricks', 'bigquery'].map((p) => <option key={p}>{p}</option>)}
            </NativeSelect>
          </Field>
          {(['database', 'schema', 'stage'] as const).map((k) => (
            <Field key={k} label={k[0].toUpperCase() + k.slice(1)} htmlFor={`load-${k}`}>
              <Input id={`load-${k}`} className="font-mono" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
            </Field>
          ))}
          <p className="m-0 text-xs text-t3">Database, schema, dan stage dari Anda atau knowledge; agent tidak boleh menebaknya.</p>
          <Field label="Kolom tabel target (opsional)" htmlFor="load-existing" hint='Hasil DESCRIBE, satu "nama TIPE" per baris. Tabel yang tidak cocok ditolak.'>
            <Textarea id="load-existing" className="font-mono" rows={3} value={form.existing} onChange={(e) => setForm({ ...form, existing: e.target.value })} placeholder={'unit VARCHAR\nqty DOUBLE'} />
          </Field>
          {ready ? planButton : (
            <Tip content={<span>Selesaikan dulu: {blockers.map((b) => b.key).join(', ')}</span>}>
              <span tabIndex={0} className="block">{planButton}</span>
            </Tip>
          )}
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
            <div className="overflow-hidden rounded-lg border divide-y">
              {checks.map((c) => (
                <div key={c.key} className={cn('flex items-center gap-3 px-3 py-2.5', !c.ok && 'bg-warning/[0.04]')}>
                  {c.ok ? <CheckCircle2 className="size-4 flex-none text-success" /> : <CircleDashed className="size-4 flex-none text-warning" />}
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] text-t1">{c.label}</div>
                    {c.detail && <div className="mt-0.5 text-xs text-t3" title={c.title}>{c.detail}</div>}
                  </div>
                  {c.action ?? (c.ok && <Badge variant="success">ok</Badge>)}
                </div>
              ))}
            </div>
          </Step>

          <Step n={2} title="Rencana SQL" state={!ready ? 'locked' : active === 2 ? 'active' : plan?.text || job.planned ? 'done' : 'todo'}
            meta={job.planned ? <span className="font-mono">terakhir: {job.planned.output} → {job.planned.table} ({job.planned.platform}, {job.planned.ref})</span> : undefined}>
            {plan?.error ? (
              <Callout tone="error" icon={TriangleAlert} role="alert">
                <pre className="m-0 font-mono text-xs whitespace-pre-wrap">{plan.error}</pre>
              </Callout>
            ) : plan?.text ? (
              <div className="overflow-hidden rounded-lg border bg-canvas">
                <div className="flex items-center gap-2 border-b bg-surface px-3 py-1.5">
                  <FileCode2 className="size-3.5 text-t3" />
                  <span className="font-mono text-[11px] text-t3">{chosen} → {form.platform}</span>
                  <Tip content="Salin SQL">
                    <Button type="button" variant="ghost" size="icon-sm" className="ml-auto size-7 text-t2" aria-label="Salin SQL" onClick={copy}><Copy /></Button>
                  </Tip>
                </div>
                <pre className="m-0 max-h-[420px] overflow-auto p-3 font-mono text-xs leading-relaxed text-t1">{plan.text}</pre>
              </div>
            ) : (
              <div className={cn('flex min-h-[120px] flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-6 text-center', ready ? 'border-input' : 'border-input/60')}>
                <span className={cn('grid size-9 place-items-center rounded-lg', ready ? 'bg-link/10 text-link' : 'bg-raised text-t3')}>{ready ? <FileCode2 className="size-4" /> : <Lock className="size-4" />}</span>
                <p className="m-0 text-[13px] text-t2">{ready ? 'Skrip SQL muncul di sini.' : 'Terkunci sampai prasyarat terpenuhi.'}</p>
                <p className="m-0 text-xs text-t3">{ready ? 'Isi form di kiri lalu tekan Buat rencana. Server tidak menjalankan SQL ini.' : 'Selesaikan langkah 1, lalu isi form di kiri.'}</p>
              </div>
            )}
          </Step>

          <Step n={3} title="Catat hasil" state={!job.planned ? 'locked' : active === 3 ? 'active' : recorded ? 'done' : 'todo'}
            meta={job.planned ? undefined : 'tersedia setelah ada rencana'}>
            {job.planned ? (
              <div className="flex max-w-3xl flex-wrap items-end gap-2">
                <Field label="Hasil" htmlFor="rec-status" className="w-[120px]">
                  <NativeSelect id="rec-status" aria-label="Hasil load" value={rec.status} onChange={(e) => setRec({ ...rec, status: e.target.value as 'ok' | 'failed' })}>
                    <option value="ok">ok</option><option value="failed">failed</option>
                  </NativeSelect>
                </Field>
                <Field label="Jumlah baris" htmlFor="rec-rows" className="w-[140px]">
                  <Input id="rec-rows" className="font-mono" type="number" min={0} step={1} value={rec.rows} onChange={(e) => setRec({ ...rec, rows: e.target.value })} placeholder="Jumlah baris" aria-label="Baris dimuat" aria-invalid={(rec.rows !== '' && rowsBad) || undefined} />
                </Field>
                <Field label="Catatan" htmlFor="rec-note" className="min-w-[220px] flex-1">
                  <Input id="rec-note" value={rec.note} onChange={(e) => setRec({ ...rec, note: e.target.value })} placeholder={rec.status === 'failed' ? 'Pesan error dari warehouse' : 'Opsional'} aria-label="Catatan" />
                </Field>
                <Button size="md" type="button" onClick={doRecord} disabled={busy || rowsBad} title={rowsBad ? 'Isi jumlah baris yang dimuat' : undefined}><ClipboardCheck />Catat</Button>
              </div>
            ) : <p className="m-0 text-xs text-t3">Setelah SQL dijalankan di warehouse, catat hasilnya di sini.</p>}
          </Step>

          <Step n={4} title="Riwayat muat" state={job.loads.length ? 'done' : 'todo'} meta={job.loads.length ? `${job.loads.length} catatan` : undefined}>
            {job.loads.length === 0 ? <p className="m-0 text-xs text-t3">Belum ada.</p> : (
              <div className="overflow-hidden rounded-lg border">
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
                        <TableCell>{l.at ? <Tip content={fmtTime(l.at)}><span tabIndex={0} className="font-mono text-xs text-t3">{fmtRel(l.at, now)}</span></Tip> : <span className="text-t3/60">—</span>}</TableCell>
                        <TableCell>{l.ref ? <Badge variant="neutral" className="font-mono">{l.ref}</Badge> : <span className="text-t3/60">—</span>}</TableCell>
                        <TableCell className="font-mono text-xs">{l.output}</TableCell>
                        <TableCell className="font-mono text-xs">{l.table}</TableCell>
                        <TableCell className="font-mono text-[11px] text-t2">{l.platform}</TableCell>
                        <TableCell><Badge variant={l.status === 'ok' ? 'success' : 'error'} dot>{l.status}</Badge></TableCell>
                        <TableCell className="text-right font-mono tabular-nums">{fmtNum(l.rows)}</TableCell>
                        <TableCell className="text-xs text-t2">{l.note || <span className="text-t3/60">—</span>}</TableCell>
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

function MlPanel({ job }: JobCtx) {
  const tables = [...job.files.map((f, i) => [`F${i + 1}`, f.filename] as const), ...Object.keys(job.runs.at(-1)?.rows ?? {}).map((o) => [o, `output ${o}`] as const)]
  const [table, setTable] = useState(tables[0]?.[0] ?? '')
  const [target, setTarget] = useState('')
  const t = useDebounced(target.trim())
  const res = useAsync(async () => table ? api.tool(job.id, 'ml_candidates', { table, target: t }) : null, [job.id, table, t])
  return (
    <>
      <SideBar id="load" label="panel persiapan ML" title="Persiapan ML" icon={Brain} defaultWidth="md">
        <Section>
          <p className="m-0 text-xs text-t3">Hanya menyiapkan data, tanpa training. Bagian <code className="font-mono">ml</code> di spec membuat train, validation, dan test; preprocessing di-fit pada baris train saja.</p>
        </Section>
        <Section bordered={false} className="flex flex-col gap-3">
          <Field label="Tabel" htmlFor="ml-table" hint="File CSV/Parquet/JSON, atau output run terakhir.">
            <NativeSelect id="ml-table" className="font-mono" value={table} onChange={(e) => setTable(e.target.value)}>
              {tables.map(([v, l]) => <option key={v} value={v}>{v}  {l}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Target (opsional)" htmlFor="ml-target">
            <Input id="ml-target" className="font-mono" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="nama kolom" />
          </Field>
          <div className="text-xs">{job.has_ml ? <Status s="ok">spec punya bagian ml</Status> : <Status s="idle">spec belum punya bagian ml</Status>}</div>
          <p className="m-0 text-xs text-t3">Tulis bagian ml lewat Edit JSON di Alur, atau minta co-pilot (sub-agent ml_prep).</p>
        </Section>
      </SideBar>
      <section className="min-w-0 flex-1 overflow-auto p-4">
        {!table ? <Empty center icon={DatabaseZap} title="Belum ada tabel">Upload file atau jalankan pipeline dulu.</Empty>
          : res.loading && !res.data ? <Loading />
          : res.data?.error ? (
            <Callout tone="warning" icon={TriangleAlert} role="alert">
              <pre className="m-0 font-mono text-xs whitespace-pre-wrap">{res.data.error}</pre>
            </Callout>
          ) : <pre className="m-0 overflow-auto rounded-md border bg-canvas p-3 font-mono text-xs leading-relaxed text-t1">{String(res.data?.text ?? '')}</pre>}
      </section>
    </>
  )
}
