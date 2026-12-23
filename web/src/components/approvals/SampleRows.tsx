import { useState } from 'react'
import { api, type RunSummary } from '@/api'
import { fmtNum, useAsync } from '@/lib'
import type { SpecItem } from '@/specChanges'
import { ErrorBox, Loading } from '@/ui'
import { cn } from '@/utils'

const ROWS = 8

/** Tables that feed the changes and that the last run made. Steps that are new have no rows yet. */
export function feedingTables(items: SpecItem[], last: RunSummary | undefined): string[] {
  if (!last) return []
  const existing = new Set(items.filter((i) => (i.section === 'sources' || i.section === 'steps') && i.change !== 'added').map((i) => i.name))
  const ran = last.nodes?.length ? new Set(last.nodes.map((n) => n.id)) : null
  return [...new Set(items.filter((i) => i.change !== 'same').flatMap((i) => i.inputs))].filter((t) => existing.has(t) && (!ran || ran.has(t)))
}

/** A few real rows going into the change, computed from the last run, only when asked for. */
export function SampleRows({ job, tables, last, version }: { job: string; tables: string[]; last: RunSummary | undefined; version: string }) {
  const [picked, setPicked] = useState(tables[0])
  const name = tables.includes(picked) ? picked : tables[0]
  if (!name) {
    return <p className="m-0 text-body text-t2">{last ? 'Eksekusi terakhir tidak punya tabel yang masuk ke perubahan ini.' : `Belum ada data untuk dilihat. Baris muncul setelah ${version} disetujui dan dijalankan.`}</p>
  }
  return (
    <div>
      {tables.length > 1 && (
        <div role="group" aria-label="Pilih tabel" className="mb-2 flex flex-wrap gap-1">
          {tables.map((t) => (
            <button key={t} type="button" aria-pressed={t === name} onClick={() => setPicked(t)}
              className={cn('tap cursor-pointer rounded-control border px-2.5 py-1 text-body', t === name ? 'border-t1 font-medium text-t1' : 'border-border bg-transparent text-t2 hover:text-t1')}>{t}</button>
          ))}
        </div>
      )}
      <Rows key={name} job={job} name={name} run={last?.ref ?? null} />
    </div>
  )
}

function Rows({ job, name, run }: { job: string; name: string; run: string | null }) {
  const res = useAsync(() => api.tableSample(job, name, ROWS), [job, name, run])
  if (res.error) return <ErrorBox error={res.error} onRetry={res.reload} />
  if (!res.data) return <Loading />
  const { columns, rows, total } = res.data
  const numeric = columns.map((c) => /INT|DOUBLE|FLOAT|DECIMAL|REAL/i.test(c.type))
  return (
    <>
      <div role="group" aria-label={`Baris tabel ${name}`} tabIndex={0} className="overflow-x-auto border">
        <table aria-label={`Contoh data ${name}`} className="w-full border-collapse text-left text-body">
          <thead className="bg-raised text-caption text-t2"><tr>{columns.map((c, i) => <th key={c.name} scope="col" className={cn('px-2.5 py-1.5 font-medium whitespace-nowrap', numeric[i] && 'text-right')}>{c.name}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t">
                {r.map((v, k) => <td key={k} className={cn('max-w-64 truncate px-2.5 py-1 text-t1', numeric[k] && 'text-right tabular-nums')} title={v == null ? undefined : String(v)}>{v == null ? <span className="text-t3">kosong</span> : String(v)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 mt-1.5 text-caption text-t2">{name}: {fmtNum(rows.length)} dari {fmtNum(total)} baris, eksekusi {run ?? 'terakhir'}. Langkah baru belum punya data sampai dijalankan.</p>
    </>
  )
}
