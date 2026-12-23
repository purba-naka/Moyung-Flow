import { useMemo } from 'react'
import { api } from '@/api'
import { useRowCap } from '@/components/discovery/cap'
import { MapMeta, MapView } from '@/components/discovery/MapView'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { parseTableMap, splitSummary } from '@/discovery'
import { useAsync } from '@/lib'
import { ErrorBox, Loading } from '@/ui'
import { cn } from '@/utils'

const PRE = 'm-0 font-mono text-caption leading-relaxed whitespace-pre-wrap text-t1'

/** How the engine sees the file: for whoever writes the pipeline by hand. Loaded only when opened. */
export default function FileDetails({ job, file, name, sha, workbook, onClose }: { job: string; file: string; name: string; sha: string; workbook: boolean; onClose: () => void }) {
  const res = useAsync(async () => {
    const [map, proposal] = await Promise.all([api.tool(job, 'workbook_map', { file }), workbook ? api.tool(job, 'propose_datasets', { file }) : null])
    if (map.error) throw new Error(map.error)
    return { map: String(map.text ?? ''), proposal: proposal && !proposal.error ? String(proposal.text ?? '') : '' }
  }, [job, file, workbook])
  const map = res.data ? parseTableMap(res.data.map) : null
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[85vh] overflow-auto bg-surface sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="text-title">Rincian {name}</DialogTitle>
          <DialogDescription className="text-body break-all text-t2">Di pipeline dan co-pilot file ini disebut {file}. Sidik isi {sha.slice(0, 16)}.</DialogDescription>
        </DialogHeader>
        {res.error ? <ErrorBox error={res.error} onRetry={res.reload} /> : !res.data ? <Loading />
          : map ? <><MapMeta map={map} /><MapView map={map} /></>
          : <>
            <ToolText text={res.data.map} labels={MAP_HEADERS} />
            {res.data.proposal && <section><h2 className="m-0 mb-2 text-body font-bold text-t1">Usulan dataset</h2><ToolText text={res.data.proposal} /></section>}
          </>}
      </DialogContent>
    </Dialog>
  )
}

/** Column titles of workbook_map in Indonesian. Only for that tool: other tables show the user's own column names. */
const MAP_HEADERS: Record<string, string> = { id: 'ID', name: 'Nama', used: 'Area terpakai', cells: 'Sel', regions: 'Tabel', 'formula%': 'Rumus %', role: 'Peran' }
const NUMERIC = /^-?[\d.,]+[kKmM%]?$/

/** Tool text as moyung returns it. A block of `a|b|c` lines becomes a table. */
export function ToolText({ text, labels }: { text: string; labels?: Record<string, string> }) {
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
    <div>
      {blocks.map((b, i) => b.pipe && b.lines.length >= 2
        ? <PipeTable key={i} lines={b.lines} labels={labels} />
        : <pre key={i} className={cn(PRE, 'my-1.5')}>{b.lines.join('\n')}</pre>)}
    </div>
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
      <div className="overflow-x-auto border">
        <Table>
          <TableHeader><TableRow>{heads.map((c, k) => <TableHead key={k} className={numeric[k] ? 'text-right' : undefined}>{labels?.[c] ?? c}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{visible.map((r, k) => <TableRow key={k}>{r.map((c, m) => <TableCell key={m} className={cn('text-xs', numeric[m] && 'text-right tabular-nums')}>{c}</TableCell>)}</TableRow>)}</TableBody>
        </Table>
        {more}
      </div>
    </div>
  )
}
