import { SideBar } from '@/components/SideBar'
import { useMemo, useState } from 'react'
import { api } from '../api'
import { ProfileTable } from '../components/ProfileTable'
import { useAsync } from '../lib'
import type { JobCtx } from '../route'
import { Callout, Empty, ErrorBox, Field, Loading, PageHeader, Section, Tabs } from '../ui'
import { FileText, FileUp, Plus, TriangleAlert } from 'lucide-react'
import { FileItem, UploadDialog } from '@/components/discovery/Files'
import { MapMeta, MapView } from '@/components/discovery/MapView'
import { useRowCap } from '@/components/discovery/cap'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { parseTableMap, splitSummary } from '@/discovery'
import { cn } from '@/utils'

type View = 'map' | 'profile' | 'sample' | 'propose'

export function DiscoveryPage({ job, reload }: JobCtx) {
  const [chosen, setFile] = useState<string | null>(null)
  const file = chosen ?? (job.files.length ? 'F1' : '')
  const [ref, setRef] = useState('')
  const [view, setView] = useState<View>('map')
  const [uploading, setUploading] = useState(false)
  const picked = job.files[Number(file.slice(1)) - 1]
  const isTable = !!picked && picked.kind != null && !['xlsx', 'xlsm', 'excel'].includes(picked.kind)
  const target = ref || (isTable ? file : '')
  const needsRef = (view === 'profile' || view === 'sample') && !target
  const nameCount = new Map<string, number>()
  for (const f of job.files) nameCount.set(f.filename, (nameCount.get(f.filename) ?? 0) + 1)

  // The map is loaded for every tab: its summary feeds the header pills.
  const mapRes = useAsync(async () => (file ? api.tool(job.id, 'workbook_map', { file }) : null), [job.id, file])
  const mapText = String(mapRes.data?.text ?? '')
  const map = mapRes.data && !mapRes.data.error ? parseTableMap(mapText) : null

  const result = useAsync(async () => {
    if (!file || needsRef || view === 'map') return null
    if (view === 'profile') return { profile: await api.profile(job.id, file, target) }
    if (view === 'propose') return { tool: await api.tool(job.id, 'propose_datasets', { file }) }
    return { tool: await api.tool(job.id, 'sample_data', { file, ref: target, strategy: 'head_tail', n: 20 }) }
  }, [job.id, file, view, target])

  const body = view === 'map'
    ? (mapRes.loading && !mapRes.data ? <Loading />
      : mapRes.error ? <ErrorBox error={mapRes.error} onRetry={mapRes.reload} />
      : mapRes.data?.error ? <Callout tone="warning" icon={TriangleAlert} role="alert"><pre className={PRE}>{mapRes.data.error}</pre></Callout>
      : map ? <MapView map={map} />
      : <ToolText text={mapText} labels={MAP_HEADERS} />)
    : needsRef ? <Empty title="Pilih region">Workbook punya banyak tabel. Lihat id region di tab Peta (mis. {file}.S1.R1), lalu isi kolom Region di atas.</Empty>
    : result.loading ? <Loading />
    : result.error ? <ErrorBox error={result.error} onRetry={result.reload} />
    : result.data?.profile ? <ProfileTable p={result.data.profile} />
    : result.data?.tool?.error ? <Callout tone="warning" icon={TriangleAlert} role="alert"><pre className={PRE}>{result.data.tool.error}</pre></Callout>
    : <ToolText text={String(result.data?.tool?.text ?? '')} />

  return (
    <>
      <SideBar
        id="discovery" label="daftar file" title="File" count={job.files.length} railCount={job.files.length} icon={FileText} defaultWidth="sm"
        actions={<Button variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-xs text-t2" onClick={() => setUploading(true)}><Plus className="size-3.5" />Unggah</Button>}
      >
        <Section bordered={false}>
          {job.files.length === 0 && (
            <button
              type="button"
              onClick={() => setUploading(true)}
              className="flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-lg border border-dashed border-input px-3 py-6 text-center text-xs text-t3 hover:border-link/60 hover:text-t2"
            >
              <FileUp className="size-5" />Belum ada file. Klik untuk mengunggah.
            </button>
          )}
          <div className="flex flex-col gap-1">
            {job.files.map((f, i) => (
              <FileItem
                key={f.id}
                jobId={job.id}
                f={f}
                index={i}
                on={file === `F${i + 1}`}
                duplicate={(nameCount.get(f.filename) ?? 0) > 1}
                onSelect={() => { setFile(`F${i + 1}`); setRef('') }}
              />
            ))}
          </div>
        </Section>
      </SideBar>
      <UploadDialog open={uploading} onOpenChange={setUploading} jobId={job.id} onDone={() => { setUploading(false); reload() }} />
      <section className="flex min-w-0 flex-1 flex-col">
        {!file ? (
          <Empty center icon={FileUp} title="Unggah file dulu" action={<Button size="md" onClick={() => setUploading(true)}><Plus />Unggah file</Button>}>
            Excel, CSV, Parquet, atau JSON. State job menyimpan hash file, bukan isinya.
          </Empty>
        ) : (
          <>
            <PageHeader
              kicker={target || file}
              title={picked?.filename}
              className="border-b-0 pb-3"
              actions={!isTable && (
                <Field label="Region untuk Profil dan Contoh data" htmlFor="discovery-ref" className="w-[220px]">
                  <Input id="discovery-ref" className="font-mono" value={ref} onChange={(e) => setRef(e.target.value.trim())} placeholder={`${file}.S1.R1`} />
                </Field>
              )}
            >
              <div className="min-h-[22px]">{map && <MapMeta map={map} />}</div>
            </PageHeader>
            <Tabs value={view} onChange={setView} tabs={[['map', 'Peta'], ['profile', 'Profil'], ['sample', 'Contoh data'], ['propose', 'Usulan dataset']]} page />
            <div className="min-h-0 flex-1 overflow-auto px-6 py-5">{body}</div>
          </>
        )}
      </section>
    </>
  )
}

const PRE = 'm-0 font-mono text-xs leading-relaxed whitespace-pre-wrap text-t1'

/** Column titles of workbook_map in Indonesian. Only for that tool: other tables show the user's own column names. */
const MAP_HEADERS: Record<string, string> = { id: 'ID', name: 'Nama', used: 'Area terpakai', cells: 'Sel', regions: 'Region', 'formula%': 'Rumus %', role: 'Peran' }
const NUMERIC = /^-?[\d.,]+[kKmM%]?$/

/** Tool text as moyung returns it. A block of `a|b|c` lines becomes a table. */
function ToolText({ text, labels }: { text: string; labels?: Record<string, string> }) {
  const blocks = useMemo(() => {
    const out: { pipe: boolean; lines: string[] }[] = []
    for (const l of text.split('\n')) {
      const pipe = l.includes('|') && !l.startsWith(' ')
      const last = out.at(-1)
      if (last && last.pipe === pipe) last.lines.push(l)
      else out.push({ pipe, lines: [l] })
    }
    return out
  }, [text])
  return (
    <>
      {blocks.map((b, i) => b.pipe && b.lines.length >= 3
        ? <PipeTable key={i} lines={b.lines} labels={labels} />
        : <pre key={i} className={cn(PRE, 'my-1.5')}>{b.lines.join('\n')}</pre>)}
    </>
  )
}

function PipeTable({ lines, labels }: { lines: string[]; labels?: Record<string, string> }) {
  const { summary, heads, rows, numeric } = useMemo(() => {
    const { summary, header } = splitSummary(lines[0])
    const heads = header.split('|')
    const rows = lines.slice(1).map((r) => r.split('|'))
    return { summary, heads, rows, numeric: heads.map((_, c) => rows.every((r) => !r[c] || NUMERIC.test(r[c]))) }
  }, [lines])
  const { visible, more } = useRowCap(rows)
  const shownSummary = labels ? summary.replace(/^(\S+) (\d+) sheets?\.?$/, '$1 · $2 lembar') : summary
  return (
    <div className="mt-1.5 mb-3.5">
      {shownSummary && <pre className={cn(PRE, 'mb-1.5')}>{shownSummary}</pre>}
      <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
        <Table>
          <TableHeader><TableRow>{heads.map((c, k) => <TableHead key={k} className={numeric[k] ? 'text-right' : undefined}>{labels?.[c] ?? c}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{visible.map((r, k) => <TableRow key={k}>{r.map((c, m) => <TableCell key={m} className={cn('font-mono text-xs', numeric[m] && 'text-right tabular-nums')}>{c}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
        {more}
      </div>
    </div>
  )
}
