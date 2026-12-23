import { ChevronDown, Table2 } from 'lucide-react'
import { Suspense, lazy, useId, useMemo, useState } from 'react'
import { api, type RunSummary } from '@/api'
import { useAsync } from '@/lib'
import { plain, plainExpr } from '@/plainSpec'
import { changeGraph, compareSpecs, exactRule, type SpecItem } from '@/specChanges'
import { Button } from '@/components/ui/button'
import { ErrorBox, Loading } from '@/ui'
import { cn } from '@/utils'
import { CHANGE } from './change'
import { Evidence } from './parts'
import { SampleRows, feedingTables } from './SampleRows'

const ChangeFlow = lazy(() => import('./ChangeFlow'))

export async function loadSpec(job: string, version: number): Promise<Record<string, unknown>> {
  return JSON.parse((await api.spec(job, version)).text)
}

/** The waiting version against the one approved last; `to: null` when this decision is not about a version. */
export function useSpecChanges(job: string, from: number | null, to: number | null) {
  return useAsync(async () => {
    if (to == null) return null
    const [before, after] = await Promise.all([from ? loadSpec(job, from) : null, loadSpec(job, to)])
    return compareSpecs(before, after)
  }, [job, from, to])
}

export function SpecEvidence({ job, from, to, last, changes }: { job: string; from: number | null; to: number; last: RunSummary | undefined; changes: ReturnType<typeof useSpecChanges> }) {
  return (
    <Evidence title={from ? `Yang berubah sejak v${from}` : `Isi v${to}`}>
      {changes.error ? <ErrorBox error={changes.error} onRetry={changes.reload} /> : !changes.data ? <Loading /> : <Changes job={job} items={changes.data} from={from} to={to} last={last} />}
    </Evidence>
  )
}

function Changes({ job, items, from, to, last }: { job: string; items: SpecItem[]; from: number | null; to: number; last: RunSummary | undefined }) {
  const graph = useMemo(() => changeGraph(items), [items])
  const tables = useMemo(() => feedingTables(items, last), [items, last])
  const [rows, setRows] = useState(false)
  const [seen, setSeen] = useState(false)
  const rowsId = useId()
  const shown = items.filter((i) => i.change !== 'same')
  if (!shown.length) return <p className="m-0 text-body text-t1">{from ? `Isi v${to} sama persis dengan v${from}.` : `v${to} masih kosong.`}</p>
  const drawn = graph.nodes.length > 1
  return (
    <div className="@container">
      <div className={cn('grid gap-3', drawn && '@min-[1400px]:grid-cols-2 @min-[1400px]:items-start @min-[1400px]:gap-x-10')}>
        <ul aria-label="Perubahan" className="m-0 min-w-0 list-none p-0">
          {shown.map((i) => <Line key={`${i.section}:${i.name}`} item={i} compared={from != null} />)}
        </ul>
        {drawn && <div className="min-w-0"><Suspense fallback={<Loading />}><ChangeFlow graph={graph} compared={from != null} /></Suspense></div>}
      </div>
      <Button variant="ghost" size="md" className="mt-2 -ml-3 text-t2" aria-expanded={rows} aria-controls={rowsId} onClick={() => { setRows(!rows); setSeen(true) }}><Table2 />{rows ? 'Tutup data' : 'Lihat data'}</Button>
      <div id={rowsId} hidden={!rows} className="fold">{seen && <div className="pt-2"><SampleRows job={job} tables={tables} last={last} version={`v${to}`} /></div>}</div>
    </div>
  )
}

const say = (key: string, v: string) => (key === 'where' || key === 'expr' ? plainExpr(v) : v)

/** One part: what it does in plain words. The rule as written in the spec opens under it. */
function Line({ item: i, compared }: { item: SpecItem; compared: boolean }) {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(false)
  const id = useId()
  const mark = compared && i.change !== 'same' ? CHANGE[i.change] : null
  const gone = i.change === 'removed'
  const text = plain(i)
  return (
    <li className="border-t first:border-t-0">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => { setOpen(!open); setSeen(true) }}
        className="flex min-h-9 w-full cursor-pointer items-start gap-2.5 border-0 bg-transparent py-2 text-left text-body hover:bg-raised/60 max-md:min-h-11">
        {mark && <span className="pt-[3px]"><mark.icon className={cn('size-3.5', mark.tone)} aria-hidden /><span className="sr-only">{mark.label}: </span></span>}
        <span className="min-w-0 flex-1">
          <span className={cn('block break-words text-t1', gone && 'line-through decoration-error')}>{text}</span>
          {i.change === 'changed' && i.fields.map((f) => {
            const was = f.before !== undefined ? <del className="decoration-error">{say(f.key, f.before)}</del> : <span className="text-t3">belum ada</span>
            // The sentence above already says the new value: only the old one is missing.
            if (f.after !== undefined && text.includes(say(f.key, f.after))) return <span key={f.key} className="block break-words text-t2">sebelumnya: {was}</span>
            return (
              <span key={f.key} className="block break-words text-t2">
                {f.label}: {was}<span aria-hidden> → </span><span className="sr-only"> menjadi </span>
                {f.after !== undefined ? <ins className="font-medium text-t1 no-underline">{say(f.key, f.after)}</ins> : <span className="text-t3">dihapus</span>}
              </span>
            )
          })}
          <span className="block wrap-anywhere text-caption text-t3 sm:hidden">{i.name}</span>
        </span>
        <span className="max-w-[40%] flex-none pl-2 text-right wrap-anywhere text-t3 max-sm:hidden">{i.name}</span>
        <ChevronDown className={cn('mt-[3px] size-3.5 flex-none text-t3 transition-transform duration-200', open && 'rotate-180')} aria-hidden />
      </button>
      <div id={id} hidden={!open} className="fold">
        <dl aria-label={`Aturan ${i.name}`} className={cn('m-0 mb-2.5 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-caption', mark && 'ml-6')}>
          {seen && <>
            {i.kind && <><dt className="text-t3">jenis</dt><dd className="m-0 text-t1">{i.kind}</dd></>}
            {exactRule(i).map((f) => <div key={f.key} className="contents"><dt className="text-t3">{f.label}</dt><dd className="m-0 font-mono break-words whitespace-pre-wrap text-t1">{f.after}</dd></div>)}
          </>}
        </dl>
      </div>
    </li>
  )
}
