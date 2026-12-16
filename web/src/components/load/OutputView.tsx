import { ArrowLeft, ArrowRight, CheckCircle2, Download, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api, type DownloadFormat, type OutputTotals, type RunReport } from '@/api'
import { fmtNum, useAsync } from '@/lib'
import { KindMark } from '@/components/FlowNode/KindMark'
import { Callout, Empty, ErrorBox, Field, Loading, MetaLine, NativeSelect, Tabs } from '@/ui'
import { DataGrid } from '@/components/discovery/DataGrid'
import { QualitySummary } from '@/components/discovery/Quality'
import { ProfileTable } from '@/components/ProfileTable'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { ParsedSample } from '@/discovery'
import { cn } from '@/utils'

type View = 'data' | 'profile' | 'quality' | 'recon' | 'lineage'
type Strategy = 'head' | 'tail' | 'random' | 'duplicates'
const STRATEGIES: [Strategy, string][] = [['head', 'Baris awal'], ['tail', 'Baris akhir'], ['random', 'Acak'], ['duplicates', 'Baris duplikat']]
const SIZES = [50, 100, 200]
const FORMATS: [DownloadFormat, string, string][] = [
  ['original', 'File asli', 'persis seperti yang ditulis pipeline'],
  ['csv', 'CSV', 'dipisah koma, header di baris pertama'],
  ['xlsx', 'Excel (.xlsx)', 'satu sheet; maks. 1.048.575 baris'],
]

/**
 * One output of the last run, opened like a dataset: rows, profile, quality, reconciliation
 * against its sources, and the steps that built it. Everything is read from the written file;
 * nothing here changes the project.
 */
export function OutputView({ jobId, name, report, onBack }: { jobId: string; name: string; report: RunReport; onBack: () => void }) {
  const out = report.outputs.find((o) => o.name === name)!
  const [view, setView] = useState<View>('data')
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3 sm:px-6">
        <Button variant="ghost" size="md" className="-ml-2 text-t2" onClick={onBack}><ArrowLeft />Semua output</Button>
        <div className="min-w-0">
          <div className="font-mono text-caption text-t3">Output · {out.format} · eksekusi {report.ref}</div>
          <h2 className="m-0 truncate text-lg font-semibold text-t1">{name}</h2>
        </div>
        <MetaLine className="mt-0 self-end" items={[`${fmtNum(out.rows)} baris`, `${out.columns} kolom`]} />
        <DownloadMenu jobId={jobId} name={name} rows={out.rows} />
      </div>
      <Tabs value={view} onChange={setView} page tabs={[['data', 'Data'], ['profile', 'Profil'], ['quality', 'Kualitas'], ['recon', 'Rekonsiliasi'], ['lineage', 'Lineage']]} />
      {view === 'data' ? <DataTab jobId={jobId} name={name} />
        : view === 'lineage' ? <LineageTab jobId={jobId} name={name} report={report} />
        : view === 'recon' ? <ReconTab jobId={jobId} name={name} />
        : <ProfileTab jobId={jobId} name={name} quality={view === 'quality'} />}
    </div>
  )
}

function DownloadMenu({ jobId, name, rows }: { jobId: string; name: string; rows: number }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="md" className="ml-auto"><Download />Unduh</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-1">
        <ul className="m-0 list-none p-0" aria-label="Format unduhan">
          {FORMATS.map(([f, label, hint]) => {
            const tooBig = f === 'xlsx' && rows > 1_048_575
            return (
              <li key={f}>
                {tooBig ? (
                  <span className="block rounded-sm px-3 py-2 text-t3"><span className="block text-body">{label}</span><span className="block text-caption">Terlalu banyak baris untuk Excel; pakai CSV.</span></span>
                ) : (
                  <a href={api.outputDownloadUrl(jobId, name, f)} download onClick={() => setOpen(false)} className="block rounded-sm px-3 py-2 text-t1 no-underline hover:bg-raised hover:no-underline">
                    <span className="block text-body font-medium">{label}</span>
                    <span className="block text-caption text-t3">{hint}</span>
                  </a>
                )}
              </li>
            )
          })}
        </ul>
      </PopoverContent>
    </Popover>
  )
}

function DataTab({ jobId, name }: { jobId: string; name: string }) {
  const [strategy, setStrategy] = useState<Strategy>('head')
  const [n, setN] = useState(50)
  const res = useAsync(() => api.outputSample(jobId, name, { strategy, n }), [jobId, name, strategy, n])
  const sample = useMemo<ParsedSample | null>(() => {
    const d = res.data
    if (!d) return null
    return { meta: '', heads: d.columns.map((c) => c.name), rows: d.rows.map((r) => r.map((v) => (v == null ? '' : String(v)))), notes: '' }
  }, [res.data])
  const scope = res.data
    ? res.data.rows.length >= res.data.total ? `seluruh ${fmtNum(res.data.total)} baris output`
      : `${STRATEGIES.find(([k]) => k === strategy)![1].toLowerCase()}: ${fmtNum(res.data.rows.length)} dari ${fmtNum(strategy === 'duplicates' ? res.data.matched : res.data.total)} baris`
    : ''
  return (
    <>
      <div className="flex flex-wrap items-end gap-2 border-b px-4 py-2.5 sm:px-6" role="group" aria-label="Pilihan data output">
        <Field label="Ambil baris" htmlFor="out-strategy" className="w-[170px]">
          <NativeSelect id="out-strategy" value={strategy} onChange={(e) => setStrategy(e.target.value as Strategy)}>
            {STRATEGIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        </Field>
        <Field label="Jumlah" htmlFor="out-n" className="w-[90px]">
          <NativeSelect id="out-n" value={n} onChange={(e) => setN(Number(e.target.value))}>
            {SIZES.map((k) => <option key={k} value={k}>{k}</option>)}
          </NativeSelect>
        </Field>
        <span className="ml-auto pb-1.5 text-caption text-t3">Dibaca dari file output; maks. 200 baris di browser. Unduh untuk data lengkap.</span>
      </div>
      <div className={cn('min-h-0 flex-1 px-4 py-4 sm:px-6', sample ? 'flex flex-col' : 'overflow-auto')}>
        {res.loading && !res.data ? <Loading /> : res.error ? <ErrorBox error={res.error} onRetry={res.reload} />
          : sample && sample.rows.length === 0 && strategy === 'duplicates' ? <Empty title="Tidak ada baris duplikat">Setiap baris output ini unik.</Empty>
          : sample ? <DataGrid sample={sample} scope={scope} /> : null}
      </div>
    </>
  )
}

function ProfileTab({ jobId, name, quality }: { jobId: string; name: string; quality: boolean }) {
  const res = useAsync(() => api.outputProfile(jobId, name), [jobId, name])
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 py-4 sm:px-6">
      {res.loading && !res.data ? <Loading /> : res.error ? <ErrorBox error={res.error} onRetry={res.reload} />
        : res.data ? (quality ? <QualitySummary p={res.data} /> : <ProfileTable p={res.data} />) : null}
    </div>
  )
}

const fmtTotal = (v: number) => (Number.isInteger(v) ? fmtNum(v) : v.toLocaleString('id-ID', { maximumFractionDigits: 4 }))

function ReconTab({ jobId, name }: { jobId: string; name: string }) {
  const res = useAsync(() => api.outputTotals(jobId, name), [jobId, name])
  if (res.loading && !res.data) return <div className="p-6"><Loading /></div>
  if (res.error) return <div className="p-6"><ErrorBox error={res.error} onRetry={res.reload} /></div>
  const t = res.data!
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 py-4 sm:px-6">
      <div className="max-w-[920px]">
        <Verification t={t} />
        <h3 className="m-0 mt-6 mb-1 text-sm font-semibold text-t1">Total kolom angka</h3>
        <p className="m-0 mb-3 text-caption text-t2">
          Jumlah setiap kolom angka di output, dibandingkan dengan kolom bernama sama di sumber. Selisih bukan berarti salah:
          filter dan agregasi memang mengubah total. Periksa apakah selisihnya masuk akal untuk langkah di tab Lineage.
        </p>
        <ReconTable t={t} />
        {t.sources.filter((s) => s.skipped).map((s) => (
          <p key={s.source} className="m-0 mt-2 text-caption text-t3"><span className="font-mono">{s.source}</span>: {s.skipped}</p>
        ))}
      </div>
    </div>
  )
}

function Verification({ t }: { t: OutputTotals }) {
  const v = t.verify
  if (!v) return <Callout tone="neutral" icon={TriangleAlert}>Eksekusi ini tidak menyimpan verifikasi angka moyung.</Callout>
  const ok = v.status !== 'unexplained'
  return (
    <Callout tone={ok ? 'info' : 'warning'} icon={ok ? CheckCircle2 : TriangleAlert} role="status">
      <div className="font-semibold text-t1">
        {v.status === 'ok' ? 'Verifikasi moyung: semua kolom angka sumber terlacak ke output'
          : v.status === 'explained' ? 'Verifikasi moyung: kolom yang tidak ada di output sudah dikecualikan dengan alasan'
          : 'Verifikasi moyung: ada kolom angka sumber yang tidak sampai ke output mana pun'}
      </div>
      <p className="m-0 mt-0.5 text-caption text-t2">{v.checked} kolom angka sumber diperiksa oleh moyung pada eksekusi {t.ref}, untuk semua output sekaligus.</p>
      {v.lost.length > 0 && <p className="m-0 mt-1 text-caption text-t1">Hilang: <span className="font-mono">{v.lost.join(', ')}</span></p>}
      {v.excluded.length > 0 && <p className="m-0 mt-1 text-caption text-t2">Dikecualikan: <span className="font-mono">{v.excluded.join(' · ')}</span></p>}
    </Callout>
  )
}

function ReconTable({ t }: { t: OutputTotals }) {
  const srcs = t.sources.filter((s) => s.totals)
  const cols = Object.keys(t.totals)
  if (!cols.length) return <p className="m-0 text-body text-t2">Output ini tidak punya kolom angka.</p>
  return (
    <div className="overflow-x-auto rounded-panel border bg-surface">
      <Table>
        <TableHeader><TableRow>
          <TableHead>KOLOM</TableHead>
          <TableHead className="text-right">OUTPUT</TableHead>
          {srcs.map((s) => <TableHead key={s.source} className="text-right">SUMBER {s.source}</TableHead>)}
          {srcs.length === 1 && <TableHead className="text-right">SELISIH</TableHead>}
        </TableRow></TableHeader>
        <TableBody>
          {cols.map((c) => {
            const o = t.totals[c]
            const s1 = srcs.length === 1 ? srcs[0].totals![c] : undefined
            return (
              <TableRow key={c}>
                <TableCell className="font-mono text-xs text-t1">{c}</TableCell>
                <TableCell className="text-right font-mono text-xs tabular-nums">{fmtTotal(o)}</TableCell>
                {srcs.map((s) => (
                  <TableCell key={s.source} className="text-right font-mono text-xs tabular-nums">
                    {s.totals![c] == null ? <span className="text-t3">tidak ada kolom ini</span> : fmtTotal(s.totals![c])}
                  </TableCell>
                ))}
                {srcs.length === 1 && (
                  <TableCell className="text-right font-mono text-xs tabular-nums">
                    {s1 == null ? <span className="text-t3">-</span>
                      : o === s1 ? <span className="text-success">sama</span>
                      : <span className="text-t1">{o - s1 > 0 ? '+' : '−'}{fmtTotal(Math.abs(o - s1))}{s1 ? ` (${((o - s1) / s1 * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%)` : ''}</span>}
                  </TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function LineageTab({ jobId, name, report }: { jobId: string; name: string; report: RunReport }) {
  const res = useAsync(() => api.outputTotals(jobId, name), [jobId, name])
  if (res.loading && !res.data) return <div className="p-6"><Loading /></div>
  if (res.error) return <div className="p-6"><ErrorBox error={res.error} onRetry={res.reload} /></div>
  const t = res.data!
  const stat = new Map(report.nodes.map((n) => [n.id, n]))
  const chain = [...t.sources.map((s) => s.source), ...t.steps]
  const out = report.outputs.find((o) => o.name === name)!
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 py-4 sm:px-6">
      <p className="m-0 mb-3 max-w-[760px] text-caption text-t2">
        Langkah yang membangun output ini pada eksekusi {report.ref}, dari sumber ke file. Angka berasal dari laporan eksekusi.
      </p>
      <ol className="m-0 flex max-w-[760px] list-none flex-col gap-1.5 p-0" aria-label="Lineage output">
        {chain.map((id, i) => {
          const n = stat.get(id)
          const dropped = n && n.rows_in ? n.rows_in - n.rows_out : 0
          return (
            <li key={id} className="flex items-center gap-3 rounded-panel border bg-surface px-3 py-2">
              <span className="w-5 text-right font-mono text-caption text-t3">{i + 1}</span>
              <KindMark category={i < t.sources.length ? 'source' : 'step'} kind={n?.node} />
              <span className="min-w-0 flex-1">
                <span className="block text-micro font-semibold tracking-wide text-t2 uppercase">{i < t.sources.length ? 'Sumber' : n?.node ?? 'Langkah'}</span>
                <span className="block truncate font-mono text-body text-t1">{id}</span>
              </span>
              {n ? (
                <span className="flex items-center gap-1.5 font-mono text-caption text-t2 tabular-nums">
                  {n.rows_in ? <>{fmtNum(n.rows_in)}<ArrowRight className="size-3 text-t3" aria-label="menjadi" /></> : null}{fmtNum(n.rows_out)} baris
                  {dropped > 0 && <span className="text-t3">(−{fmtNum(dropped)})</span>}
                  {dropped < 0 && <span className="text-t3">(+{fmtNum(-dropped)})</span>}
                </span>
              ) : <span className="text-caption text-t3">tidak dilaporkan</span>}
            </li>
          )
        })}
        <li className="flex items-center gap-3 rounded-panel border border-[var(--cat-output)]/50 bg-surface px-3 py-2">
          <span className="w-5 text-right font-mono text-caption text-t3">{chain.length + 1}</span>
          <KindMark category="output" kind={out.format} />
          <span className="min-w-0 flex-1">
            <span className="block text-micro font-semibold tracking-wide text-t2 uppercase">Output</span>
            <span className="block truncate font-mono text-body text-t1" title={out.path}>{name} → {out.path}</span>
          </span>
          <span className="font-mono text-caption text-t2 tabular-nums">{fmtNum(out.rows)} baris ditulis</span>
        </li>
      </ol>
    </div>
  )
}
