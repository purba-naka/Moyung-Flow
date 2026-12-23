import { CircleAlert, MessageSquare } from 'lucide-react'
import { useState } from 'react'
import { api, type Job, type RunReport } from '@/api'
import { typeMark } from '@/components/FlowNode/typeMark'
import { Button } from '@/components/ui/button'
import { stageDraft } from '@/fixRequest'
import { fmtNum, fmtPct, useAsync } from '@/lib'
import { mlRequest, parseMl, type MlTarget, type MlUse } from '@/mlColumns'
import { words } from '@/plainSpec'
import { go } from '@/route'
import { ErrorBox, Loading, NativeSelect } from '@/ui'
import { cn } from '@/utils'

const USE: Record<MlUse, [string, string]> = { input: ['Bisa jadi masukan', 'text-t1'], change: ['Ubah dulu', 'text-warning'], id: ['Hanya untuk ID', 'text-t2'], skip: ['Jangan dipakai', 'text-t2'] }
const ORDER: MlUse[] = ['input', 'change', 'id', 'skip']
const PART: [string, string][] = [['_train', 'data latih'], ['_validation', 'data validasi'], ['_test', 'data uji']]

/** Which columns of this output can teach a model something. Nothing is trained here. */
export function MlPanel({ job, out, report, input }: { job: Job; out: RunReport['outputs'][number]; report: RunReport; input?: string }) {
  const [target, setTarget] = useState('')
  const res = useAsync(() => api.tool(job.id, 'ml_candidates', { table: out.name, target, limit: 500 }), [job.id, out.name, target, job.runs.length])
  if (res.error) return <ErrorBox error={res.error} onRetry={res.reload} />
  if (!res.data) return <Loading />
  if (res.data.error) return <ErrorBox error={res.data.error} onRetry={res.reload} />
  const text = String(res.data.text ?? '')
  const t = parseMl(text)
  if (!t) return <pre className="m-0 flex-1 overflow-auto p-6 font-mono text-caption text-t1">{text}</pre>
  const parts = report.nodes.filter((n) => n.kind === 'ml').map((n) => `${fmtNum(n.rows_out)} baris ${PART.find(([end]) => n.id.endsWith(end))?.[1] ?? n.id}`)
  const columns = t.columns.filter((c) => c.name !== target).sort((a, b) => ORDER.indexOf(a.use) - ORDER.indexOf(b.use))
  const ask = () => { stageDraft(job.id, mlRequest(input ?? out.name, target, t.columns)); go(job.id, 'flow') }
  return (
    <div className="@container min-h-0 flex-1 overflow-auto">
      <div className="px-4 py-5 sm:px-6 @min-[1000px]:grid @min-[1000px]:grid-cols-[minmax(0,1fr)_340px] @min-[1000px]:items-start @min-[1000px]:gap-x-8 @min-[1700px]:grid-cols-[minmax(0,1fr)_440px]">
        <section aria-labelledby="ml-goal" className="min-w-0 @min-[1000px]:order-2">
          <h2 id="ml-goal" className="m-0 text-title font-bold text-t1">Kolom apa yang ingin diprediksi?</h2>
          <NativeSelect aria-labelledby="ml-goal" className="mt-2 h-[var(--control-h)] bg-surface max-md:h-11" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="">Belum dipilih</option>
            {t.columns.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
          </NativeSelect>
          {target && t.target && <TargetFacts t={t.target} rows={t.rows} />}
          <Button size="md" className="mt-3" disabled={!target} onClick={ask}><MessageSquare />Minta Co-pilot menyiapkan</Button>
          <p className="m-0 mt-2 text-body text-t2">{target ? 'Permintaannya ditulis di Alur. Anda bisa mengubahnya sebelum mengirim.' : 'Data dibagi jadi data latih dan data uji. Tidak ada model yang dilatih di sini.'}</p>
          {parts.length > 0 && <p className="m-0 mt-4 border-t pt-3 text-body text-t1">Pipeline ini sudah membagi datanya: {words(parts)}.</p>}
        </section>
        <section aria-labelledby="ml-cols" className="min-w-0 @max-[1000px]:mt-7">
          <h2 id="ml-cols" className="m-0 mb-2 text-title font-bold text-t1">Kolom {out.name} untuk model</h2>
          <div className="overflow-x-auto border border-border-strong bg-surface">
            <table className="w-full border-collapse text-body">
              <thead>
                <tr className="border-b border-border-strong text-left text-t2">
                  <th scope="col" className="px-3 py-2 font-medium">Kolom</th><th scope="col" className="px-3 py-2 font-medium">Saran</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Nilai berbeda</th><th scope="col" className="px-3 py-2 text-right font-medium">Kosong</th>
                </tr>
              </thead>
              <tbody>
                {columns.map((c) => (
                  <tr key={c.name} className="border-t align-top first:border-t-0">
                    <th scope="row" className="px-3 py-2 text-left font-bold break-words text-t1"><span className="mr-1.5 text-caption font-normal text-t3" aria-hidden>{typeMark(c.type)}</span>{c.name}</th>
                    <td className="px-3 py-2"><span className={cn('font-medium', USE[c.use][1])}>{USE[c.use][0]}</span>{c.why && <span className="block text-t2">{c.why}</span>}</td>
                    <td className="px-3 py-2 text-right text-t1 tabular-nums">{fmtNum(c.distinct)}</td>
                    <td className="px-3 py-2 text-right text-t1 tabular-nums">{c.empty ? `${fmtNum(c.empty)} (${fmtPct(c.empty, t.rows)})` : <span className="text-t3">0</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  )
}

const SHOWN = 8
function TargetFacts({ t, rows }: { t: MlTarget; rows: number }) {
  return (
    <div className="mt-3 text-body">
      {t.number && <p className="m-0 text-t1">Angka dengan {fmtNum(t.distinct)} nilai berbeda. Model akan memperkirakan angkanya.</p>}
      {t.classes && t.classes.length > 1 && (
        <>
          <p className="m-0 mb-1 text-t1">Model akan memilih satu dari {t.classes.length} nilai:</p>
          <ul aria-label="Nilai yang ditebak" className="m-0 list-none border border-border-strong bg-surface p-0 py-0.5">
            {t.classes.slice(0, SHOWN).map(([v, n]) => (
              <li key={v} className="relative flex min-h-7 items-center gap-3 px-2">
                <span className="absolute inset-y-0.5 left-0 bg-raised" style={{ width: `${(n / (rows || 1)) * 100}%` }} aria-hidden />
                <span className="relative min-w-0 flex-1 truncate text-t1">{v}</span><span className="relative text-t2 tabular-nums">{fmtNum(n)} baris</span>
              </li>
            ))}
          </ul>
          {t.classes.length > SHOWN && <p className="m-0 mt-1 text-t2">dan {t.classes.length - SHOWN} lainnya</p>}
        </>
      )}
      {t.problems.map((p) => <p key={p} className="m-0 mt-1.5 flex items-start gap-1.5 text-warning"><CircleAlert className="mt-[3px] size-4 flex-none" aria-hidden />{p}</p>)}
    </div>
  )
}
