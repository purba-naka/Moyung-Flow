import { CircleAlert, FileOutput, TriangleAlert, Workflow } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { api, type RunReport } from '../api'
import { fmtTime, useAsync, useNarrow } from '../lib'
import { go, type JobCtx } from '../route'
import { sendState, type OutputSpec } from '../sendModel'
import { Empty, ErrorBox, Loading } from '../ui'
import { Tabs } from '@/components/TabRow'
import { DownloadMenu } from '@/components/load/DownloadMenu'
import { Held } from '@/components/load/Held'
import { MlPanel } from '@/components/load/MlPanel'
import { Numbers } from '@/components/load/Numbers'
import { OutputCards, type Item } from '@/components/load/OutputCards'
import { OutputRows } from '@/components/load/OutputRows'
import { SendPanel } from '@/components/load/SendPanel'
import { useSavedPlan } from '@/components/load/savedPlan'
import { Button } from '@/components/ui/button'

type Tab = 'rows' | 'numbers' | 'send' | 'ml'
export type Spec = { outputs?: Record<string, OutputSpec>; ml?: unknown }

/** What the last run wrote: look at it, check its numbers, take it along or send it to a database. */
export function LoadPage(ctx: JobCtx) {
  const { job } = ctx
  const run = job.runs.at(-1)
  const last = useAsync(() => api.lastRun(job.id), [job.id, job.runs.length, run?.at])
  const spec = useAsync(async () => { const s = await api.spec(job.id); return (s.text ? JSON.parse(s.text) : {}) as Spec }, [job.id, job.spec_version])
  const error = last.error ?? spec.error
  if (error) return <div className="flex-1"><ErrorBox error={error} onRetry={() => { last.reload(); spec.reload() }} /></div>
  if (!last.data || !spec.data) return <Loading />
  const r = last.data.report
  if (!r || r.status === 'failed') {
    return (
      <section className="flex min-w-0 flex-1 flex-col">
        <h1 className="sr-only">Hasil</h1>
        {r ? (
          <Empty center icon={CircleAlert} title="Eksekusi terakhir gagal" action={<Button size="md" variant="outline" onClick={() => go(job.id, 'runs')}>Lihat penyebabnya</Button>}>
            Tidak ada hasil yang ditulis. Perbaiki penyebabnya, lalu jalankan lagi.
          </Empty>
        ) : (
          <Empty center icon={FileOutput} title="Belum ada hasil" action={<Button size="md" variant="outline" onClick={() => go(job.id, 'flow')}><Workflow />Buka Alur</Button>}>
            Hasil muncul di sini setelah pipeline dijalankan dari Alur.
          </Empty>
        )}
      </section>
    )
  }
  return <Results {...ctx} report={r} spec={spec.data} />
}

function Results({ report: r, spec, ...ctx }: JobCtx & { report: RunReport; spec: Spec }) {
  const { job } = ctx
  const run = job.runs.at(-1)
  const [saved, setSaved] = useSavedPlan(job.id)
  const outputs = spec.outputs ?? {}
  const items: Item[] = [
    ...r.outputs.map((o) => ({ name: o.name, out: o, state: sendState(job, o.name, outputs[o.name]?.load, saved), table: outputs[o.name]?.load?.table })),
    ...Object.entries(r.blocked ?? {}).map(([name, held]) => ({ name, held })),
    ...Object.keys(outputs).filter((n) => !r.blocked?.[n] && !r.outputs.some((o) => o.name === n)).map((name) => ({ name })),
  ]
  // Work that was left halfway comes first: SQL was made, and how it went is not recorded yet.
  const waiting = items.find((i) => i.state?.kind === 'waiting')
  const [chosen, setChosen] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>(waiting ? 'send' : 'rows')
  const at = items.find((i) => i.name === chosen) ?? waiting ?? items[0]
  const lost = r.verify?.lost.length ?? 0
  const stale = job.spec_version != null && r.ref !== `v${job.spec_version}`
  const out = at?.out
  const narrow = useNarrow()
  const download = out && <DownloadMenu jobId={job.id} name={out.name} rows={out.rows} />
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="flex-none px-4 pt-4 pb-3 sm:px-6">
        <div className="flex items-center gap-3"><h1 className="m-0 flex-1 text-xl leading-tight font-bold tracking-tight text-t1">Hasil</h1>{narrow && download}</div>
        <p className="m-0 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-t2">
          <span>Dari eksekusi {r.ref}{run ? `, ${fmtTime(run.at)}` : ''}</span>
          {stale && <Warn>Pipeline sudah v{job.spec_version} sejak itu. <a className="tap inline-flex items-center font-medium" href={`#/${encodeURIComponent(job.id)}/flow`}>Jalankan ulang di Alur</a></Warn>}
          {lost > 0 && <Warn>{lost} kolom angka sumber tidak masuk ke hasil mana pun{out && tab !== 'numbers' && <Button variant="link" size="sm" className="h-auto p-0 text-body" onClick={() => setTab('numbers')}>Lihat</Button>}</Warn>}
        </p>
        {items.length > 0 && <OutputCards items={items} chosen={at?.name} onChoose={setChosen} />}
      </header>
      {!at ? <Empty title="Tidak ada yang ditulis">Pipeline ini belum punya output. Tambahkan output di Alur, lalu jalankan lagi.</Empty>
        : !out ? <Held jobId={job.id} name={at.name} held={at.held} report={r} version={job.spec_version} />
        : (
          <>
            <div className="flex flex-none items-center gap-3 border-b md:pr-6">
              <Tabs value={tab} onChange={setTab} page className="min-w-0 flex-1 [&_[data-slot=tabs-list]]:border-b-0"
                tabs={[['rows', 'Isi'], ['numbers', 'Periksa angka'], ['send', 'Kirim ke database'], ['ml', 'Siapkan untuk ML']]} />
              {!narrow && download}
            </div>
            {tab === 'rows' ? <OutputRows key={`${out.name}:${run?.at}`} jobId={job.id} name={out.name} run={run?.at} />
              : tab === 'numbers' ? <Numbers key={out.name} jobId={job.id} out={out} report={r} run={run?.at} />
              : tab === 'send' ? <SendPanel key={out.name} {...ctx} out={out} report={r} outputs={outputs} saved={saved} onSaved={setSaved} />
              : <MlPanel key={out.name} job={job} out={out} report={r} input={outputs[out.name]?.input} />}
          </>
        )}
    </div>
  )
}

function Warn({ children }: { children: ReactNode }) {
  return <span className="inline-flex flex-wrap items-center gap-x-1.5 text-warning"><TriangleAlert className="size-4 flex-none" aria-hidden />{children}</span>
}
