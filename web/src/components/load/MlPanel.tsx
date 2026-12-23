import { useState } from 'react'
import { Brain, DatabaseZap, TriangleAlert } from 'lucide-react'
import { api } from '@/api'
import { useAsync, useDebounced } from '@/lib'
import type { JobCtx } from '@/route'
import { Callout, Empty, ErrorBox, Field, Loading, NativeSelect, Section, Status } from '@/ui'
import { SideBar } from '@/components/SideBar'
import { Input } from '@/components/ui/input'

export function MlPanel({ job }: JobCtx) {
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
          <Field label="Tabel" htmlFor="ml-table" hint="File CSV/Parquet/JSON, atau output eksekusi terakhir.">
            <NativeSelect id="ml-table" className="tabular-nums" value={table} onChange={(e) => setTable(e.target.value)}>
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
        {!table ? <Empty center icon={DatabaseZap} title="Belum ada tabel">Unggah file atau jalankan pipeline dulu.</Empty>
          : res.loading && !res.data ? <Loading />
          : res.error ? <ErrorBox error={res.error} onRetry={res.reload} />
          : res.data?.error ? (
            <Callout tone="warning" icon={TriangleAlert} role="alert">
              <pre className="m-0 font-mono text-xs whitespace-pre-wrap">{res.data.error}</pre>
            </Callout>
          ) : <pre className="m-0 overflow-auto rounded-md border bg-canvas p-3 font-mono text-xs leading-relaxed text-t1">{String(res.data?.text ?? '')}</pre>}
      </section>
    </>
  )
}
