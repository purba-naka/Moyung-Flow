import { SideBar } from '@/components/SideBar'
import { useMemo, useState } from 'react'
import { api } from '../api'
import { ProfileTable } from '../components/ProfileTable'
import { useAsync } from '../lib'
import type { JobCtx } from '../route'
import { Callout, Empty, ErrorBox, Field, Loading, NativeSelect, PageHeader, Section, Tabs } from '../ui'
import { FileText, FileUp, Plus, Search, TriangleAlert, Workflow } from 'lucide-react'
import { FileItem, UploadDialog } from '@/components/discovery/Files'
import { MapMeta, MapView } from '@/components/discovery/MapView'
import { useRowCap } from '@/components/discovery/cap'
import { DataGrid } from '@/components/discovery/DataGrid'
import { QualitySummary } from '@/components/discovery/Quality'
import { go } from '../route'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { parseSample, parseTableMap, splitSummary } from '@/discovery'
import { cn } from '@/utils'

type View = 'map' | 'profile' | 'quality' | 'sample' | 'propose'
type Strategy = 'head_tail' | 'head' | 'tail' | 'random' | 'duplicates' | 'nulls' | 'where'
const STRATEGIES: [Strategy, string][] = [
  ['head_tail', 'Awal + akhir'], ['head', 'Baris awal'], ['tail', 'Baris akhir'], ['random', 'Acak'],
  ['duplicates', 'Baris duplikat'], ['nulls', 'Kosong pada kolom'], ['where', 'Memenuhi kondisi'],
]
const SIZES = [20, 50, 100, 200]
const SCOPE: Record<Strategy, (n: number) => string> = {
  head_tail: (n) => `contoh: ${n / 2} baris awal + ${n / 2} akhir`, head: (n) => `contoh: ${n} baris awal`, tail: (n) => `contoh: ${n} baris akhir`,
  random: (n) => `contoh acak ${n} baris`, duplicates: (n) => `maks. ${n} baris duplikat`, nulls: (n) => `maks. ${n} baris dengan kolom kosong`, where: (n) => `maks. ${n} baris yang memenuhi kondisi`,
}

export function DiscoveryPage({ job, reload }: JobCtx) {
  const [chosen, setFile] = useState<string | null>(null)
  const file = chosen ?? (job.files.length ? 'F1' : '')
  const [ref, setRef] = useState('')
  const [uploading, setUploading] = useState(false)
  const picked = job.files[Number(file.slice(1)) - 1]
  const isTable = !!picked && picked.kind != null && !['xlsx', 'xlsm', 'excel'].includes(picked.kind)
  // Tables open on their data; workbooks on their structure (a region has to be chosen first).
  const [view, setView] = useState<View>(() => (isTable ? 'sample' : 'map'))
  const [strategy, setStrategy] = useState<Strategy>('head_tail')
  const [n, setN] = useState(20)
  const [column, setColumn] = useState('')
  const [where, setWhere] = useState('')
  const [fileQ, setFileQ] = useState('')
  const target = ref || (isTable ? file : '')
  const needsRef = (view === 'profile' || view === 'quality' || view === 'sample') && !target
  const needsArg = view === 'sample' && ((strategy === 'nulls' && !column) || (strategy === 'where' && !where))
  const fetchKind = view === 'quality' ? 'profile' : view
  const nameCount = new Map<string, number>()
  for (const f of job.files) nameCount.set(f.filename, (nameCount.get(f.filename) ?? 0) + 1)

  // The map is loaded for every tab: its summary feeds the header pills.
  const mapRes = useAsync(async () => (file ? api.tool(job.id, 'workbook_map', { file }) : null), [job.id, file])
  const mapText = String(mapRes.data?.text ?? '')
  const map = mapRes.data && !mapRes.data.error ? parseTableMap(mapText) : null

  const result = useAsync(async () => {
    if (!file || needsRef || needsArg || fetchKind === 'map') return null
    if (fetchKind === 'profile') return { profile: await api.profile(job.id, file, target) }
    if (fetchKind === 'propose') return { tool: await api.tool(job.id, 'propose_datasets', { file }) }
    const args: Record<string, unknown> = { file, ref: target, strategy, n }
    if (strategy === 'nulls') args.column = column
    if (strategy === 'where') args.where = where
    return { tool: await api.tool(job.id, 'sample_data', args) }
  }, [job.id, file, fetchKind, target, strategy, n, strategy === 'nulls' ? column : '', strategy === 'where' ? where : ''])
  const sample = view === 'sample' && result.data?.tool && !result.data.tool.error ? parseSample(String(result.data.tool.text ?? '')) : null

  const body = view === 'map'
    ? (mapRes.loading && !mapRes.data ? <Loading />
      : mapRes.error ? <ErrorBox error={mapRes.error} onRetry={mapRes.reload} />
      : mapRes.data?.error ? <Callout tone="warning" icon={TriangleAlert} role="alert"><pre className={PRE}>{mapRes.data.error}</pre></Callout>
      : map ? <MapView map={map} />
      : <ToolText text={mapText} labels={MAP_HEADERS} />)
    : needsRef ? <Empty title="Pilih region">Workbook punya banyak tabel. Lihat id region di tab Peta (mis. {file}.S1.R1), lalu isi kolom Region di atas.</Empty>
    : needsArg ? <Empty title={strategy === 'nulls' ? 'Pilih kolom' : 'Tulis kondisi'}>{strategy === 'nulls' ? 'Isi nama kolom untuk melihat baris yang kosong pada kolom itu.' : 'Tulis kondisi seperti "Qty" < 0, aturan yang sama dengan langkah filter.'}</Empty>
    : result.loading && !result.data ? <Loading />
    : result.error ? <ErrorBox error={result.error} onRetry={result.reload} />
    : result.data?.profile ? (view === 'quality' ? <QualitySummary p={result.data.profile} /> : <ProfileTable p={result.data.profile} />)
    : sample ? (
      <>
        <DataGrid sample={sample} scope={sampleScope(sample.meta, strategy, n)} />
        {sample.notes && <pre className={cn(PRE, 'mt-2 text-t2')}>{sample.notes}</pre>}
      </>
    )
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
            {job.files.length > 4 && (
              <div className="relative mb-1">
                <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-t3" aria-hidden />
                <Input value={fileQ} onChange={(e) => setFileQ(e.target.value)} placeholder="Cari file" aria-label="Cari file" className="h-8 pl-7 text-body" />
              </div>
            )}
            {job.files.map((f, i) => (!fileQ || `${f.filename} ${f.id} F${i + 1}`.toLowerCase().includes(fileQ.toLowerCase())) && (
              <FileItem
                key={f.id}
                jobId={job.id}
                f={f}
                index={i}
                on={file === `F${i + 1}`}
                duplicate={(nameCount.get(f.filename) ?? 0) > 1}
                onSelect={() => {
                  setFile(`F${i + 1}`); setRef('')
                  const table = f.kind != null && !['xlsx', 'xlsm', 'excel'].includes(f.kind)
                  if (!table && view === 'sample') setView('map')
                }}
              />
            ))}
          </div>
        </Section>
      </SideBar>
      <UploadDialog open={uploading} onOpenChange={setUploading} jobId={job.id} onDone={() => { setUploading(false); reload() }} />
      <section className="flex min-w-0 flex-1 flex-col">
        {!file ? (
          <Empty center icon={FileUp} title="Unggah file dulu" action={<Button size="md" onClick={() => setUploading(true)}><Plus />Unggah file</Button>}>
            Excel, CSV, Parquet, atau JSON. Setelah diunggah, Anda bisa melihat data, struktur, profil kolom, dan temuan kualitas.
          </Empty>
        ) : (
          <>
            <PageHeader
              kicker={`${(picked?.kind ?? 'xlsx').toUpperCase()} · ${target || file}`}
              title={picked?.filename}
              className="border-b-0 pb-3"
              actions={(
                <div className="flex items-end gap-2">
                  {!isTable && (
                    <Field label="Region untuk Data dan Profil" htmlFor="discovery-ref" className="w-[200px]">
                      <Input id="discovery-ref" className="font-mono" value={ref} onChange={(e) => setRef(e.target.value.trim())} placeholder={`${file}.S1.R1`} />
                    </Field>
                  )}
                  <Button variant="outline" size="md" onClick={() => go(job.id, 'flow')}><Workflow />Buka Alur</Button>
                </div>
              )}
            >
              <div className="min-h-[22px]">{map && <MapMeta map={map} />}</div>
            </PageHeader>
            <Tabs value={view} onChange={setView} tabs={[['sample', 'Data'], ['map', 'Struktur'], ['profile', 'Profil'], ['quality', 'Kualitas'], ['propose', 'Usulan dataset']]} page />
            {view === 'sample' && !needsRef && (
              <div className="flex flex-wrap items-end gap-2 border-b px-6 py-2.5" role="group" aria-label="Pilihan contoh data">
                <Field label="Ambil baris" htmlFor="sample-strategy" className="w-[180px]">
                  <NativeSelect id="sample-strategy" value={strategy} onChange={(e) => setStrategy(e.target.value as Strategy)}>
                    {STRATEGIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </NativeSelect>
                </Field>
                <Field label="Jumlah" htmlFor="sample-n" className="w-[90px]">
                  <NativeSelect id="sample-n" value={n} onChange={(e) => setN(Number(e.target.value))}>
                    {SIZES.map((k) => <option key={k} value={k}>{k}</option>)}
                  </NativeSelect>
                </Field>
                {strategy === 'nulls' && (
                  <Field label="Kolom" htmlFor="sample-col" className="w-[180px]">
                    <Input id="sample-col" className="font-mono" list="sample-cols" value={column} onChange={(e) => setColumn(e.target.value)} placeholder="nama kolom" />
                    <datalist id="sample-cols">{(sample?.heads ?? []).map((h) => <option key={h} value={h} />)}</datalist>
                  </Field>
                )}
                {strategy === 'where' && <WhereField value={where} onApply={setWhere} />}
                <span className="ml-auto pb-1.5 text-caption text-t3">Dibaca seperti pipeline membacanya. Tidak pernah memuat seluruh file ke browser.</span>
              </div>
            )}
            <div className={cn('min-h-0 flex-1 px-6 py-4', view === 'sample' && sample ? 'flex flex-col' : 'overflow-auto')}>{body}</div>
          </>
        )}
      </section>
    </>
  )
}

/** Plain-language scope of the rows shown; says "seluruh" only when moyung reports every row was shown. */
function sampleScope(meta: string, strategy: Strategy, n: number) {
  const m = /(\d+) rows? matched, (\d+) shown/.exec(meta)
  if (!m) return SCOPE[strategy](n)
  const [matched, shown] = [Number(m[1]), Number(m[2])]
  if (matched === shown && ['head_tail', 'head', 'tail', 'random'].includes(strategy)) return `seluruh ${matched.toLocaleString('id-ID')} baris file`
  return `${SCOPE[strategy](n)} · ${shown.toLocaleString('id-ID')} dari ${matched.toLocaleString('id-ID')} baris cocok`
}

const PRE = 'm-0 font-mono text-xs leading-relaxed whitespace-pre-wrap text-t1'

/** The condition is sent on Enter / Terapkan, not on every keystroke (each one is a backend query). */
function WhereField({ value, onApply }: { value: string; onApply: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  return (
    <form className="flex items-end gap-1.5" onSubmit={(e) => { e.preventDefault(); onApply(draft.trim()) }}>
      <Field label="Kondisi" htmlFor="sample-where" className="w-[260px]">
        <Input id="sample-where" className="font-mono" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={'"Qty" < 0'} />
      </Field>
      <Button type="submit" variant="outline" size="md">Terapkan</Button>
    </form>
  )
}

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
      <div className="overflow-hidden rounded-panel border bg-surface">
        <Table>
          <TableHeader><TableRow>{heads.map((c, k) => <TableHead key={k} className={numeric[k] ? 'text-right' : undefined}>{labels?.[c] ?? c}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{visible.map((r, k) => <TableRow key={k}>{r.map((c, m) => <TableCell key={m} className={cn('tabular-nums text-xs', numeric[m] && 'text-right tabular-nums')}>{c}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
        {more}
      </div>
    </div>
  )
}
