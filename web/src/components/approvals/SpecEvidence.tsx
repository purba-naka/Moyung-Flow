import { Suspense, lazy, useMemo } from 'react'
import { api } from '@/api'
import { useAsync } from '@/lib'
import { plain, plainExpr } from '@/plainSpec'
import { changeGraph, compareSpecs, exactRule, type SpecItem } from '@/specChanges'
import { ErrorBox, Loading } from '@/ui'
import { cn } from '@/utils'
import { CHANGE } from './change'
import { Evidence } from './parts'
import { ResultRows, resultTables } from './ResultRows'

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

/** `detail` adds the name and exact rule of every part, `rows` a look at what the version makes. */
export type Looking = { detail: boolean; rows: boolean }

export function SpecEvidence({ job, from, to, changes, ...looking }: { job: string; from: number | null; to: number; changes: ReturnType<typeof useSpecChanges> } & Looking) {
  return (
    <Evidence quiet title={from ? `Yang berubah sejak v${from}` : `Isi v${to}`}>
      {changes.error ? <ErrorBox error={changes.error} onRetry={changes.reload} /> : !changes.data ? <Loading /> : <Changes job={job} items={changes.data} from={from} to={to} {...looking} />}
    </Evidence>
  )
}

function Changes({ job, items, from, to, detail, rows }: { job: string; items: SpecItem[]; from: number | null; to: number } & Looking) {
  const graph = useMemo(() => changeGraph(items), [items])
  const tables = useMemo(() => resultTables(items), [items])
  const shown = items.filter((i) => i.change !== 'same')
  if (!shown.length) return <p className="m-0 text-body text-t1">{from ? `Isi v${to} sama persis dengan v${from}.` : `v${to} masih kosong.`}</p>
  const drawn = graph.nodes.length > 1
  return (
    <div className="@container flex flex-col gap-4">
      <div className={cn('grid gap-4', drawn && '@min-[1400px]:grid-cols-2 @min-[1400px]:items-start @min-[1400px]:gap-x-10')}>
        <ul aria-label="Perubahan" className="m-0 flex min-w-0 list-none flex-col gap-2 p-0">
          {shown.map((i) => <Line key={`${i.section}:${i.name}`} item={i} compared={from != null} detail={detail} />)}
        </ul>
        {drawn && <div className="min-w-0"><Suspense fallback={<Loading />}><ChangeFlow graph={graph} compared={from != null} /></Suspense></div>}
      </div>
      {rows && tables.length > 0 && <div className="page-in"><ResultRows job={job} tables={tables} version={to} /></div>}
    </div>
  )
}

const NOUN: Record<SpecItem['section'], string> = { sources: 'sumber', steps: 'langkah', checks: 'pemeriksaan', outputs: 'output', other: 'bagian' }
const say = (key: string, v: string) => (key === 'where' || key === 'expr' ? plainExpr(v) : v)

/** One part: what it does in plain words, and with `detail` the rule exactly as the spec has it. The flow beside it has the names. */
function Line({ item: i, compared, detail }: { item: SpecItem; compared: boolean; detail: boolean }) {
  const mark = compared && i.change !== 'same' ? CHANGE[i.change] : null
  const text = plain(i)
  return (
    <li className="flex items-start gap-2.5 text-body">
      {mark && <span className="pt-[3px]"><mark.icon className={cn('size-3.5', mark.tone)} aria-hidden /><span className="sr-only">{mark.label}: </span></span>}
      <div className="min-w-0 flex-1">
        <span className={cn('block break-words text-t1', i.change === 'removed' && 'line-through decoration-error')}>{text}</span>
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
        {detail && (
          <dl aria-label={`Aturan ${i.name}`} className="page-in m-0 mt-1 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-caption">
            <dt className="text-t3">{NOUN[i.section]}</dt><dd className="m-0 break-words text-t1">{i.name}</dd>
            {i.kind && <><dt className="text-t3">jenis</dt><dd className="m-0 text-t1">{i.kind}</dd></>}
            {exactRule(i).map((f) => <div key={f.key} className="contents"><dt className="text-t3">{f.label}</dt><dd className="m-0 font-mono break-words whitespace-pre-wrap text-t1">{f.after}</dd></div>)}
          </dl>
        )}
      </div>
    </li>
  )
}
