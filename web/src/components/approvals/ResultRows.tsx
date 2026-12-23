import { useState } from 'react'
import { api } from '@/api'
import { fmtNum, useAsync } from '@/lib'
import type { SpecItem } from '@/specChanges'
import { ErrorBox, Loading } from '@/ui'
import { cn } from '@/utils'

const ROWS = 6

/** The tables this version makes or makes differently, the finished ones first. */
export function resultTables(items: SpecItem[]): string[] {
  const touched = items.filter((i) => i.change === 'added' || i.change === 'changed')
  const of = (section: SpecItem['section']) => touched.filter((i) => i.section === section)
  return [...new Set([
    ...of('outputs').flatMap((i) => i.inputs), ...of('steps').map((i) => i.name).reverse(), ...of('checks').flatMap((i) => i.inputs), ...of('sources').map((i) => i.name),
  ])].slice(0, 6)
}

/** A few rows of what the waiting version would make, computed for looking only and only when asked. */
export function ResultRows({ job, tables, version }: { job: string; tables: string[]; version: number }) {
  const [picked, setPicked] = useState(tables[0])
  const name = tables.includes(picked) ? picked : tables[0]
  return (
    <div>
      {tables.length > 1 && (
        <div role="group" aria-label="Pilih tabel" className="mb-2 -ml-2.5 flex flex-wrap gap-0.5">
          {tables.map((t) => (
            <button key={t} type="button" aria-pressed={t === name} onClick={() => setPicked(t)}
              className={cn('tap cursor-pointer rounded-control border-0 px-2.5 py-1 text-body', t === name ? 'bg-accent font-medium text-t1' : 'bg-transparent text-t2 hover:text-t1')}>{t}</button>
          ))}
        </div>
      )}
      <Rows key={name} job={job} name={name} version={version} />
    </div>
  )
}

function Rows({ job, name, version }: { job: string; name: string; version: number }) {
  const res = useAsync(async () => api.draftTable(job, (await api.spec(job, version)).text, name), [job, name, version])
  if (res.error) return <ErrorBox error={res.error} onRetry={res.reload} />
  if (!res.data) return <Loading />
  const { columns, total } = res.data
  const rows = res.data.rows.slice(0, ROWS)
  const numeric = columns.map((c) => /INT|DOUBLE|FLOAT|DECIMAL|REAL/i.test(c.type))
  return (
    <>
      <div role="group" aria-label={`Baris tabel ${name}`} tabIndex={0} className="overflow-x-auto">
        <table aria-label={`Contoh hasil ${name}`} className="border-collapse text-left text-body">
          <thead className="text-caption text-t3"><tr className="border-b border-border/70">{columns.map((c, i) => <th key={c.name} scope="col" className={cn('py-1.5 pr-8 font-normal whitespace-nowrap', numeric[i] && 'text-right')}>{c.name}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((v, k) => <td key={k} className={cn('max-w-64 truncate py-1 pr-8 text-t1', numeric[k] && 'text-right tabular-nums')} title={v == null ? undefined : String(v)}>{v == null ? <span className="text-t3">kosong</span> : String(v)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 mt-1.5 text-caption text-t3">{rows.length < total ? `${fmtNum(rows.length)} dari ${fmtNum(total)} baris` : `${fmtNum(total)} baris`}. Dihitung untuk dilihat saja, belum ditulis ke mana pun.</p>
    </>
  )
}
