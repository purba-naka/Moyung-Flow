import { ArrowDown, Check, TriangleAlert } from 'lucide-react'
import { api, type OutputTotals, type RunReport } from '@/api'
import { fmtNum, useAsync } from '@/lib'
import { plain, words } from '@/plainSpec'
import { versionOf } from '@/specChanges'
import { ErrorBox, Loading } from '@/ui'
import { cn } from '@/utils'

type Out = RunReport['outputs'][number]
const total = (v: number) => v.toLocaleString('id-ID', { maximumFractionDigits: 4 })
const pct = (part: number, whole: number) => (whole ? ` (${((part / Math.abs(whole)) * 100).toLocaleString('id-ID', { maximumFractionDigits: 1 })}%)` : '')

/** Do the numbers in the file agree with the source, and which steps explain the difference. */
export function Numbers({ jobId, out, report, run }: { jobId: string; out: Out; report: RunReport; run?: string }) {
  const res = useAsync(() => api.outputTotals(jobId, out.name), [jobId, out.name, run])
  if (res.error) return <ErrorBox error={res.error} onRetry={res.reload} />
  if (!res.data) return <Loading />
  const t = res.data
  return (
    <div className="@container min-h-0 flex-1 overflow-auto">
      <div className="px-4 py-5 sm:px-6 @min-[1000px]:grid @min-[1000px]:grid-cols-[minmax(0,1fr)_minmax(340px,38%)] @min-[1000px]:items-start @min-[1000px]:gap-x-8">
        <section aria-labelledby="sums" className="min-w-0">
          <h2 id="sums" className="m-0 text-title font-bold text-t1">Jumlah tiap kolom angka</h2>
          <Totals t={t} />
          <Lost t={t} />
        </section>
        <Steps jobId={jobId} t={t} out={out} report={report} />
      </div>
    </div>
  )
}

function Totals({ t }: { t: OutputTotals }) {
  const srcs = t.sources.filter((s) => s.totals)
  const cols = Object.keys(t.totals)
  const one = srcs.length === 1 ? srcs[0].totals! : null
  const both = one ? cols.filter((c) => one[c] != null) : []
  const off = both.filter((c) => t.totals[c] !== one![c])
  if (!cols.length) return <p className="m-0 mt-1 text-body text-t2">Hasil ini tidak punya kolom angka.</p>
  return (
    <>
      <p className="m-0 mt-1 mb-3 text-body text-t2">
        {srcs.length > 1 ? 'Dibandingkan dengan kolom bernama sama di tiap sumber.'
          : both.length === 0 ? 'Tidak ada kolom sumber dengan nama yang sama untuk dibandingkan langsung.'
          : off.length === 0 ? <span className="inline-flex items-center gap-1.5 text-success"><Check className="size-4" aria-hidden />Sama persis dengan sumbernya</span>
          : <>{words(off)} berbeda dari sumbernya. Itu wajar kalau ada baris yang sengaja dibuang; cocokkan dengan langkah pembuatannya.</>}
      </p>
      <div className="overflow-x-auto border border-border-strong bg-surface">
        <table className="w-full border-collapse text-body">
          <thead>
            <tr className="border-b border-border-strong text-t2">
              <th scope="col" className="px-3 py-2 text-left font-medium">Kolom</th>
              {srcs.map((s) => <th key={s.source} scope="col" className="px-3 py-2 text-right font-medium">Di sumber {s.source}</th>)}
              <th scope="col" className="px-3 py-2 text-right font-medium">Di hasil</th>
              {one && <th scope="col" className="px-3 py-2 text-right font-medium">Selisih</th>}
            </tr>
          </thead>
          <tbody>
            {cols.map((c) => {
              const v = t.totals[c], was = one?.[c]
              return (
                <tr key={c} className="border-t first:border-t-0">
                  <th scope="row" className="px-3 py-2 text-left font-bold break-words text-t1">{c}</th>
                  {srcs.map((s) => <td key={s.source} className="px-3 py-2 text-right text-t1 tabular-nums">{s.totals![c] == null ? <span className="text-t3">tidak ada</span> : total(s.totals![c])}</td>)}
                  <td className="px-3 py-2 text-right text-t1 tabular-nums">{total(v)}</td>
                  {one && <td className="px-3 py-2 text-right tabular-nums">{was == null ? <span className="text-t3">kolom baru</span> : v === was ? <span className="text-success">sama</span> : <span className="text-t1">{v > was ? '+' : '−'}{total(Math.abs(v - was))}{pct(Math.abs(v - was), was)}</span>}</td>}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {t.sources.filter((s) => s.skipped).map((s) => (
        <p key={s.source} className="m-0 mt-2 text-body text-t2">{s.source} tidak dibandingkan: {s.skipped!.startsWith('sumber Excel') ? 'jumlah di file Excel tidak dihitung di sini.' : `${s.skipped}.`}</p>
      ))}
    </>
  )
}

/** The engine's own check of the whole run: did every number column of the sources end up somewhere. */
function Lost({ t }: { t: OutputTotals }) {
  const v = t.verify
  if (!v) return null
  const lost = v.lost.map(String), left = v.excluded.map(String)
  return (
    <section aria-labelledby="lost" className="mt-6">
      <h2 id="lost" className="m-0 text-title font-bold text-t1">Kolom angka sumber</h2>
      <p className={cn('m-0 mt-1 flex items-start gap-1.5 text-body', lost.length ? 'text-warning' : 'text-success')}>
        {lost.length ? <TriangleAlert className="mt-[3px] size-4 flex-none" aria-hidden /> : <Check className="mt-[3px] size-4 flex-none" aria-hidden />}
        <span>{lost.length ? `Tidak masuk ke hasil mana pun: ${words(lost, 20)}.` : left.length ? 'Yang tidak dipakai semuanya punya alasan.' : `Semuanya (${v.checked}) masuk ke hasil.`}</span>
      </p>
      {lost.length > 0 && <p className="m-0 mt-1 text-body text-t2">Hasil tidak bisa dikirim ke database sampai kolom ini dimasukkan, atau dikecualikan dengan alasan di Alur.</p>}
      {left.length > 0 && <ul aria-label="Kolom yang sengaja tidak dipakai" className="m-0 mt-1.5 list-none p-0 text-body text-t2">{left.map((x) => <li key={x} className="break-words">{x}</li>)}</ul>}
    </section>
  )
}

type RunSpec = { steps?: { id: string; node: string; inputs?: string[]; config?: Record<string, unknown> }[] }

function Steps({ jobId, t, out, report }: { jobId: string; t: OutputTotals; out: Out; report: RunReport }) {
  const from = versionOf(report.ref)
  const spec = useAsync(async () => (from ? JSON.parse((await api.spec(jobId, from)).text) as RunSpec : null), [jobId, from])
  const stat = new Map(report.nodes.map((n) => [n.id, n]))
  const chain = [
    ...t.sources.map((s) => ({ id: s.source, text: `Membaca ${s.file ?? s.source}`, inputs: 1 })),
    ...t.steps.map((id) => {
      const s = spec.data?.steps?.find((x) => x.id === id)
      return { id, text: s ? plain({ section: 'steps', name: id, kind: s.node, raw: { ...s.config, inputs: s.inputs } }) : id, inputs: s?.inputs?.length ?? 1 }
    }),
  ]
  return (
    <section aria-labelledby="made" className="min-w-0 @max-[1000px]:mt-7">
      <h2 id="made" className="m-0 mb-2 text-title font-bold text-t1">Cara hasil ini dibuat</h2>
      <ol aria-label="Langkah pembuatan" className="m-0 list-none border border-border-strong bg-surface p-0 text-body">
        {chain.map(({ id, text, inputs }) => {
          const n = stat.get(id)
          // The rows of a join or union come from several tables: a difference would mean nothing.
          const change = n?.rows_in && inputs === 1 ? n.rows_out - n.rows_in : 0
          return (
            <li key={id} className="flex flex-wrap items-baseline gap-x-4 border-t px-4 py-2.5 first:border-t-0">
              <span className="min-w-0 flex-1 basis-52 break-words text-t1">{text}</span>
              {n && <span className="text-t2 tabular-nums">{fmtNum(n.rows_out)} baris{change !== 0 && ` (${change > 0 ? '+' : '−'}${fmtNum(Math.abs(change))})`}</span>}
            </li>
          )
        })}
        <li className="flex flex-wrap items-baseline gap-x-4 border-t border-border-strong px-4 py-2.5">
          <span className="flex min-w-0 flex-1 basis-52 items-baseline gap-1.5 text-t1"><ArrowDown className="size-3.5 flex-none translate-y-0.5 text-t3" aria-hidden /><span className="min-w-0 wrap-anywhere">Ditulis ke {out.path}</span></span>
          <span className="text-t2 tabular-nums">{fmtNum(out.rows)} baris</span>
        </li>
      </ol>
    </section>
  )
}
