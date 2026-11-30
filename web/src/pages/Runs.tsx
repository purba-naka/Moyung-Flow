import {
  ArrowDown, ArrowUp, CheckCircle2, CircleAlert, Columns3, FileClock, FileInput, FileOutput, History, Lock, Play, ShieldCheck,
  TriangleAlert, Workflow,
} from 'lucide-react'
import { useState } from 'react'
import { api, type NodeStat, type RunReport, type RunSummary } from '../api'
import { go, runBlockers, type JobCtx } from '../route'
import { Empty, ErrorBox, Kpi, KpiStrip, Loading, PageHeader, SidePanel, Status } from '../ui'
import { fmtNum, fmtTime, toast, useAction, useAsync } from '../lib'
import { RunLog } from '@/components/runs/RunLog'
import { Tip } from '@/components/tip'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/utils'

const NUM = 'text-right font-mono tabular-nums'
const OVER = 'm-0 text-[11px] font-semibold tracking-wider text-t3 uppercase'

export function RunsPage({ job, gates, reload }: JobCtx) {
  const last = useAsync(() => api.lastRun(job.id), [job.id, job.runs.length])
  const runs = [...job.runs].reverse()
  const runIds = runs.map((s, i) => `${s.at}#${runs.slice(0, i).filter((x) => x.at === s.at).length}`)
  const [selId, setSelId] = useState<string | null>(null)
  const sel = runIds.indexOf(selId ?? '')
  const selected = sel > 0 ? runs[sel] : null // index 0 = latest = full report
  const r = last.data?.report

  return (
    <>
      <SidePanel width="sm">
        <div className="flex items-baseline gap-2 px-4 pt-4 pb-2">
          <h2 className="m-0 text-[15px] font-semibold text-t1">Riwayat run</h2>
          <span className="font-mono text-xs text-t3">{runs.length}</span>
        </div>
        {runs.length === 0 && <p className="m-0 px-4 py-2 text-xs text-t3">Belum ada run.</p>}
        <div className="flex flex-col gap-1 px-2" role="listbox" aria-label="Riwayat run">
          {runs.map((s, i) => {
            const on = i === 0 ? sel <= 0 : sel === i
            return (
              <button
                key={runIds[i]}
                role="option"
                aria-selected={on}
                aria-current={i === 0 ? 'true' : undefined}
                onClick={() => setSelId(i === 0 ? null : runIds[i])}
                className={cn(
                  'relative w-full cursor-pointer rounded-md border border-transparent py-2 pr-2.5 pl-3 text-left transition-colors',
                  on ? 'border-border bg-raised before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-link' : 'hover:bg-raised/60',
                  i > 0 && !on && 'opacity-75 hover:opacity-100',
                )}
              >
                <span className="flex items-center gap-2">
                  <Status s={s.status} />
                  <span className="truncate font-mono text-xs text-t1">{s.ref ?? ''}</span>
                  {i === 0
                    ? <Badge variant="info" className="h-[18px] px-1.5 text-[10.5px]">terakhir</Badge>
                    : <Tip content="Hanya ringkasan; detail lengkap disimpan untuk run terakhir"><FileClock className="size-3.5 text-t3" aria-label="ringkasan" /></Tip>}
                  <span className="ml-auto font-mono text-[11px] text-t3 tabular-nums">{s.seconds.toFixed(2)} s</span>
                </span>
                <span className="mt-0.5 block font-mono text-[11px] text-t3">
                  {fmtTime(s.at)}
                  {s.checks_failed.length > 0 && <span className="text-error"> · {s.checks_failed.length} check gagal</span>}
                </span>
              </button>
            )
          })}
        </div>
        {runs.length > 1 && (
          <p className="m-0 flex gap-1.5 px-4 py-3 text-xs text-t3">
            <FileClock className="mt-px size-3.5 flex-none" />Detail lengkap hanya untuk run terakhir; riwayat menyimpan ringkasan 20 run.
          </p>
        )}
      </SidePanel>

      <section className="min-w-0 flex-1 overflow-auto">
        {/* Block flow (not flex) so overflow-hidden children never shrink below their content. */}
        {selected ? <SummaryView s={selected} job={job} onBack={() => setSelId(null)} />
          : last.loading && !last.data ? <Loading />
          : last.error ? <ErrorBox error={last.error} onRetry={last.reload} />
          : !r ? <Empty center icon={History} title="Belum ada run">Simpan spec lalu tekan Jalankan di Alur. Run selalu menunggu konfirmasi Anda.</Empty>
          : <FullReport r={r} text={last.data?.text ?? ''} ctx={{ job, gates, reload }} />}
      </section>
    </>
  )
}

/* ---------------- latest run: full report ---------------- */

function QuickActions({ ctx }: { ctx: JobCtx }) {
  const { job, gates, reload } = ctx
  const blockers = runBlockers(gates).map((g) => g.checkpoint)
  const [busy, act] = useAction()
  const rerun = () => act(async () => { await api.run(job.id); toast(`run v${job.spec_version} dimulai`); reload() })
  return (
    <>
      <Button variant="outline" size="md" asChild>
        <a href={`#/${encodeURIComponent(job.id)}/flow`}><Workflow />Lihat di Alur</a>
      </Button>
      {blockers.length > 0 ? (
        <Tip content={<>Setujui dulu: <span className="font-mono">{blockers.join(', ')}</span></>}>
          <Button variant="blocked" size="md" onClick={() => go(job.id, 'approvals')}><Lock />Jalankan ulang</Button>
        </Tip>
      ) : (
        <Button size="md" onClick={rerun} disabled={busy || job.running || !job.spec_version}>
          <Play />{job.running ? 'Berjalan...' : busy ? 'Memulai...' : `Jalankan ulang v${job.spec_version}`}
        </Button>
      )}
    </>
  )
}

function FullReport({ r, text, ctx }: { r: RunReport; text: string; ctx: JobCtx }) {
  const blocked = Object.keys(r.blocked ?? {})
  const read = r.nodes.filter((n) => n.kind === 'source').reduce((a, n) => a + n.rows_out, 0)
  const written = r.outputs.reduce((a, o) => a + o.rows, 0)
  const passed = r.checks.filter((c) => c.passed).length
  const failedErr = r.checks.some((c) => !c.passed && c.severity !== 'warn')
  const lost = r.verify?.lost.length ?? 0
  return (
    <>
      <PageHeader
        title={<span className="flex items-center gap-2.5">Run terakhir<Status s={r.status} /></span>}
        actions={<QuickActions ctx={ctx} />}
      >
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="neutral" className="font-mono">spec {r.ref}</Badge>
          <Badge variant="neutral" className="font-mono">sha {r.spec_sha256.slice(0, 8)}</Badge>
          <Badge variant="neutral" className="font-mono">moyung {r.engine_version}</Badge>
          <Badge variant="neutral" className="font-mono">{r.seconds.toFixed(2)} s</Badge>
        </div>
      </PageHeader>

      <KpiStrip>
        <Kpi icon={FileInput} value={fmtNum(read)} label="baris dibaca" />
        <Kpi icon={FileOutput} value={fmtNum(written)} label="baris ditulis" />
        <Kpi icon={Columns3} value={`${r.outputs.length} / ${r.outputs.length + blocked.length}`} label="output ditulis"
          tone={blocked.length ? 'warning' : 'success'} hint={blocked.length ? `Ditahan: ${blocked.join(', ')}` : undefined} />
        <Kpi icon={ShieldCheck} value={`${passed} / ${r.checks.length}`} label="check lolos"
          tone={!r.checks.length ? 'neutral' : passed === r.checks.length ? 'success' : failedErr ? 'error' : 'warning'} />
        <Kpi icon={lost ? CircleAlert : CheckCircle2} value={String(lost)} label="kolom LOST" tone={lost ? 'error' : 'success'}
          hint={lost ? 'Kolom sumber yang tidak sampai ke output mana pun dan tidak dikecualikan.' : 'Semua kolom angka sumber terlacak.'} />
      </KpiStrip>

      <div className="flex flex-col gap-2.5 px-6 pt-6">
        <h2 className={OVER}>Eksekusi</h2>
        <Timeline nodes={r.nodes} total={r.seconds} blocked={blocked} />
      </div>

      <div className="grid grid-cols-2 items-start gap-6 px-6 pt-6 pb-6">
        <div className="flex min-w-0 flex-col gap-2.5">
          <h2 className={OVER}>Checks</h2>
          {r.checks.length ? (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader><TableRow><TableHead>nama</TableHead><TableHead>kind</TableHead><TableHead>hasil</TableHead><TableHead className="text-right">bad</TableHead><TableHead>pesan</TableHead></TableRow></TableHeader>
                <TableBody>{r.checks.map((c) => (
                  <TableRow key={c.name}>
                    <TableCell className={cn('font-mono text-xs', c.passed ? 'text-t1' : 'text-error')}>{c.name}</TableCell>
                    <TableCell><Badge variant="success" className="font-mono text-[10.5px] opacity-80">{c.kind}</Badge></TableCell>
                    <TableCell><Badge variant={c.passed ? 'success' : c.severity === 'warn' ? 'warning' : 'error'} dot>{c.passed ? 'lolos' : 'gagal'}</Badge></TableCell>
                    <TableCell className={NUM}>{c.bad_rows}</TableCell>
                    <TableCell className={cn('whitespace-normal', c.passed ? 'text-t3' : 'text-error')}>{c.message || <span className="text-t3">-</span>}</TableCell>
                  </TableRow>))}
                </TableBody>
              </Table>
            </div>
          ) : <p className="m-0 text-xs text-t3">Spec ini tidak punya check.</p>}
          {(r.issues.length > 0 || r.warnings.length > 0) && (
            <div className="flex flex-col gap-1 rounded-lg border border-warning/30 bg-warning/[0.05] p-3 font-mono text-xs">
              {r.issues.map((x, i) => <div key={i} className="text-error">{x.where}: {x.message}</div>)}
              {r.warnings.map((w, i) => <div key={i} className="text-warning">{w}</div>)}
            </div>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-2.5">
          <h2 className={OVER}>Laporan run</h2>
          <RunLog text={text} filename={`run-${ctx.job.id}-${r.ref ?? 'latest'}.txt`} />
        </div>
      </div>
    </>
  )
}

/* ---------------- timeline (waterfall) ---------------- */

const KIND_VARIANT: Record<string, 'info' | 'agent' | 'success' | 'teal' | 'warning' | 'neutral'> = {
  source: 'info', step: 'agent', check: 'success', quality: 'success', output: 'teal', load: 'teal', ml: 'warning',
}

/** 3-6 "nice" ticks (0.05, 0.1, 0.2, 0.25, 0.5 ...) covering [0, span]. */
function ticks(span: number): number[] {
  const raw = span / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= 5) ?? mag * 10
  const out: number[] = []
  for (let t = 0; t <= span + 1e-9; t += step) out.push(Number(t.toFixed(6)))
  return out
}
const fmtSec = (s: number, span: number) => `${s.toFixed(span < 0.1 ? 3 : 2)}s`

function RowsDelta({ n }: { n: NodeStat }) {
  if (!n.rows_in || n.rows_in === n.rows_out) return null
  const pct = Math.round(((n.rows_out - n.rows_in) / n.rows_in) * 100)
  const big = n.rows_out < n.rows_in * 0.5
  const tip = big
    ? `Baris turun ${Math.abs(pct)}% (${fmtNum(n.rows_in)} → ${fmtNum(n.rows_out)}). Wajar untuk ${n.node === 'group_by' ? 'group_by' : 'agregasi atau filter ketat'}; periksa kalau tidak diharapkan.`
    : `${pct > 0 ? 'Bertambah' : 'Berkurang'} ${Math.abs(pct)}% (${fmtNum(n.rows_in)} → ${fmtNum(n.rows_out)})`
  const Icon = big ? TriangleAlert : pct > 0 ? ArrowUp : ArrowDown
  return (
    <Tip content={tip}>
      <span tabIndex={0} className={cn('inline-flex items-center gap-0.5 rounded px-1 font-mono text-[10.5px]', big ? 'bg-warning/10 text-warning' : 'text-t3')}>
        <Icon className="size-3" />{pct > 0 ? '+' : ''}{pct}%
      </span>
    </Tip>
  )
}

function Timeline({ nodes, total, blocked }: { nodes: NodeStat[]; total: number; blocked: string[] }) {
  const span = Math.max(total, nodes.reduce((a, n) => a + n.seconds, 0), 0.001)
  const starts = nodes.map((_, i) => nodes.slice(0, i).reduce((a, n) => a + n.seconds, 0))
  const tk = ticks(span)
  const pos = (t: number) => `${(t / span) * 100}%`
  const grid = (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {tk.map((t) => <span key={t} className="absolute inset-y-0 w-px bg-border/60" style={{ left: pos(t) }} />)}
    </div>
  )
  return (
    <div className="overflow-hidden rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>node</TableHead><TableHead>kind</TableHead><TableHead className="text-right">rows in</TableHead>
            <TableHead className="text-right">rows out</TableHead><TableHead className="text-right">detik</TableHead>
            <TableHead className="h-auto w-[38%] py-1.5 pr-5">
              <div className="relative h-[30px]">
                <span className="absolute top-0 left-0">waktu</span>
                {tk.map((t, i) => (
                  <span
                    key={t}
                    className={cn('absolute bottom-0 font-mono text-[10px] font-normal tracking-normal text-t3 normal-case tabular-nums', i === 0 ? '' : i === tk.length - 1 && t / span > 0.9 ? '-translate-x-full' : '-translate-x-1/2')}
                    style={{ left: pos(t) }}
                  >
                    {fmtSec(t, span)}
                  </span>
                ))}
              </div>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {nodes.map((n, i) => {
            const bad = blocked.includes(n.id)
            return (
              <TableRow key={n.id}>
                <TableCell className={cn('font-mono text-xs', bad ? 'text-error' : 'text-t1')}>{n.id}</TableCell>
                <TableCell><Badge variant={KIND_VARIANT[n.kind] ?? 'neutral'} className="font-mono text-[10.5px]">{n.node}</Badge></TableCell>
                <TableCell className={NUM}>{fmtNum(n.rows_in)}</TableCell>
                <TableCell className={NUM}>
                  <span className="inline-flex items-center justify-end gap-1.5">
                    <RowsDelta n={n} />
                    <span className={cn(n.rows_in && n.rows_out < n.rows_in * 0.5 && 'text-warning')}>{fmtNum(n.rows_out)}</span>
                  </span>
                </TableCell>
                <TableCell className={NUM}>{n.seconds.toFixed(2)}</TableCell>
                <TableCell className="pr-5">
                  <div className="relative h-5">
                    {grid}
                    <Tip content={`${n.id}: mulai ${fmtSec(starts[i], span)}, durasi ${n.seconds.toFixed(3)} s`}>
                      <div
                        tabIndex={0}
                        aria-label={`${n.id} ${n.seconds.toFixed(3)} detik`}
                        className={cn('absolute top-1/2 h-2.5 -translate-y-1/2 rounded-sm', bad ? 'bg-error' : 'bg-link/85 hover:bg-link')}
                        style={{ left: pos(starts[i]), width: `${Math.max((n.seconds / span) * 100, 0.6)}%` }}
                      />
                    </Tip>
                  </div>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

/* ---------------- older run: summary only ---------------- */

function SummaryView({ s, job, onBack }: { s: RunSummary; job: JobCtx['job']; onBack: () => void }) {
  const outRows = Object.values(s.rows).reduce((a, n) => a + n, 0)
  return (
    <>
      <PageHeader
        kicker="ringkasan run lama"
        title={<span className="flex items-center gap-2.5">Run {s.ref ?? ''}<Status s={s.status} /></span>}
        actions={<>
          <Button variant="ghost" size="md" className="text-t2" onClick={onBack}>Ke run terakhir</Button>
          <Button variant="outline" size="md" asChild><a href={`#/${encodeURIComponent(job.id)}/flow`}><Workflow />Lihat di Alur</a></Button>
        </>}
      >
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Badge variant="neutral" className="font-mono">{fmtTime(s.at)}</Badge>
          {s.spec_sha256 && <Badge variant="neutral" className="font-mono">sha {s.spec_sha256.slice(0, 8)}</Badge>}
          {s.engine_version && <Badge variant="neutral" className="font-mono">moyung {s.engine_version}</Badge>}
          <Badge variant="neutral" className="font-mono">{s.seconds.toFixed(2)} s</Badge>
        </div>
      </PageHeader>

      <div className="mx-6 mt-5 flex items-start gap-2.5 rounded-lg border border-link/25 bg-link/[0.05] px-3 py-2.5 text-[13px] text-t2">
        <FileClock className="mt-0.5 size-4 flex-none text-link" />
        Riwayat hanya menyimpan ringkasan: jumlah baris per node dan output, check yang gagal, dan file input. Waktu per node dan laporan lengkap tersedia untuk run terakhir.
      </div>

      <KpiStrip>
        <Kpi icon={FileOutput} value={fmtNum(outRows)} label="baris ditulis" />
        <Kpi icon={Columns3} value={String(Object.keys(s.rows).length)} label="output ditulis" tone={s.blocked.length ? 'warning' : 'success'}
          hint={s.blocked.length ? `Ditahan: ${s.blocked.join(', ')}` : undefined} />
        <Kpi icon={ShieldCheck} value={String(s.checks_failed.length)} label="check gagal" tone={s.checks_failed.length ? 'error' : 'success'}
          hint={s.checks_failed.length ? s.checks_failed.join(', ') : undefined} />
        <Kpi icon={TriangleAlert} value={String(s.blocked.length)} label="node ditahan" tone={s.blocked.length ? 'warning' : 'success'} />
        <Kpi icon={FileInput} value={String(Object.keys(s.files ?? {}).length || '-')} label="file input" />
      </KpiStrip>

      <div className="grid grid-cols-2 items-start gap-6 px-6 py-6">
        <div className="flex min-w-0 flex-col gap-2.5">
          <h2 className={OVER}>Baris per node</h2>
          {s.nodes?.length ? (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader><TableRow><TableHead>node</TableHead><TableHead className="text-right">rows in</TableHead><TableHead className="text-right">rows out</TableHead></TableRow></TableHeader>
                <TableBody>{s.nodes.map((n) => (
                  <TableRow key={n.id}>
                    <TableCell className={cn('font-mono text-xs', s.blocked.includes(n.id) ? 'text-error' : 'text-t1')}>{n.id}</TableCell>
                    <TableCell className={NUM}>{fmtNum(n.rows_in)}</TableCell>
                    <TableCell className={NUM}>
                      <span className="inline-flex items-center justify-end gap-1.5">
                        <RowsDelta n={{ ...n, kind: '', node: '', columns: 0, seconds: 0, note: '', schema_out: [] }} />{fmtNum(n.rows_out)}
                      </span>
                    </TableCell>
                  </TableRow>))}
                </TableBody>
              </Table>
            </div>
          ) : <p className="m-0 text-xs text-t3">Ringkasan run ini tidak menyimpan baris per node.</p>}
        </div>
        <div className="flex min-w-0 flex-col gap-2.5">
          <h2 className={OVER}>Output</h2>
          <div className="overflow-hidden rounded-lg border">
            <Table>
              <TableHeader><TableRow><TableHead>output</TableHead><TableHead className="text-right">baris</TableHead></TableRow></TableHeader>
              <TableBody>
                {Object.entries(s.rows).map(([o, n]) => <TableRow key={o}><TableCell className="font-mono text-xs text-t1">{o}</TableCell><TableCell className={NUM}>{fmtNum(n)}</TableCell></TableRow>)}
                {s.blocked.map((b) => <TableRow key={b}><TableCell className="font-mono text-xs text-error">{b}</TableCell><TableCell className="text-right"><Badge variant="error">ditahan</Badge></TableCell></TableRow>)}
              </TableBody>
            </Table>
          </div>
          {s.files && Object.keys(s.files).length > 0 && (
            <>
              <h2 className={cn(OVER, 'mt-3')}>File input</h2>
              <div className="flex flex-col gap-1">
                {Object.entries(s.files).map(([role, sha]) => (
                  <div key={role} className="flex items-center gap-2 rounded-md border bg-surface px-3 py-1.5 text-xs">
                    <span className="font-mono text-t1">{role}</span>
                    <span className="text-t2">{s.names?.[role] ?? ''}</span>
                    <span className="ml-auto font-mono text-t3">{sha.slice(0, 8)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          {s.drift && <p className="m-0 flex items-center gap-1.5 text-xs text-warning"><TriangleAlert className="size-3.5" />{s.drift}</p>}
        </div>
      </div>
    </>
  )
}
