import { Check, ChevronRight, Columns3, Copy, FileCode2, Rows3, Sigma, TableProperties } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { isLikelyTotal, isNumeric, prettyJson, tokenizeJson, typeTone, type TableMap } from '@/discovery'
import { toast } from '@/lib'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tip } from '@/components/tip'
import { fmtNum } from '@/lib'
import { cn } from '@/utils'

const DELIM_NAME: Record<string, string> = { ',': 'koma', ';': 'titik koma', '\t': 'tab', '\\t': 'tab', '|': 'pipa', ' ': 'spasi' }

/** Metadata pills shown under the page title. */
export function MapMeta({ map }: { map: TableMap }) {
  const delim = map.delimiter == null ? null : DELIM_NAME[map.delimiter] ?? map.delimiter
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
      <Badge variant="info" className="font-mono uppercase">{map.kind}</Badge>
      {map.rows != null && <Badge variant="neutral"><Rows3 />{fmtNum(map.rows)} baris</Badge>}
      {map.columns != null && <Badge variant="neutral"><Columns3 />{map.columns} kolom</Badge>}
      {delim != null && (
        <Tip content={map.delimiterNote ? `Delimiter ${map.delimiterNote}` : undefined}>
          <Badge variant="neutral" tabIndex={map.delimiterNote ? 0 : undefined}>
            Delimiter {delim}{delim !== map.delimiter && <code className="rounded-sm bg-raised px-1 font-mono text-t1">{map.delimiter === '\t' ? '\\t' : map.delimiter}</code>}
          </Badge>
        </Tip>
      )}
    </div>
  )
}

function Block({ icon: Icon, title, meta, children }: { icon: typeof Rows3; title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <Icon className="size-4 text-t3" />
        <h2 className="m-0 text-body font-semibold text-t1">{title}</h2>
        {meta && <span className="text-xs text-t3">{meta}</span>}
      </div>
      {children}
    </section>
  )
}

export function MapView({ map }: { map: TableMap }) {
  const header = map.schema.map((s) => s.name)
  const numericCol = map.schema.map((s) => ['agent', 'teal'].includes(typeTone(s.type)))
  const skipped = map.rows != null ? map.rows - map.first.length - map.last.length : null

  return (
    <div className="flex max-w-5xl flex-col gap-7">
      <Block icon={TableProperties} title="Skema kolom" meta={`${map.schema.length} kolom`}>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
          {map.schema.map((c, i) => (
            <div key={c.name} className="flex items-center gap-2 rounded-md border bg-surface px-3 py-2">
              <span className="w-4 font-mono text-caption text-t3 tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-body text-t1" title={c.name}>{c.name}</span>
              <Badge variant={typeTone(c.type)} className="font-mono text-micro">{c.type}</Badge>
            </div>
          ))}
        </div>
      </Block>

      <Block icon={Rows3} title="Pratinjau data" meta={map.rows != null ? `${map.first.length} baris pertama dan ${map.last.length} baris terakhir dari ${fmtNum(map.rows)}` : undefined}>
        <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
          <Table>
            <TableHeader className="bg-surface">
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-10 pl-3 text-right">#</TableHead>
                {header.map((h, i) => <TableHead key={h} className={cn('font-mono normal-case tracking-normal', numericCol[i] && 'text-right')}>{h}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {map.first.map((r, k) => <PreviewRow key={`f${k}`} n={k + 1} row={r} numeric={numericCol} />)}
              {map.last.length > 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={header.length + 1} className="bg-canvas py-1 text-center font-mono text-caption text-t3">
                    {skipped && skipped > 0 ? `··· ${fmtNum(skipped)} baris tidak ditampilkan ···` : '···'}
                  </TableCell>
                </TableRow>
              )}
              {map.last.map((r, k) => (
                <PreviewRow
                  key={`l${k}`}
                  n={map.rows != null ? map.rows - map.last.length + k + 1 : undefined}
                  row={r}
                  numeric={numericCol}
                  total={isLikelyTotal(r, map.schema, true)}
                />
              ))}
            </TableBody>
          </Table>
        </div>
        {map.last.some((r) => isLikelyTotal(r, map.schema, true)) && (
          <p className="m-0 flex items-center gap-1.5 text-xs text-t3">
            <Sigma className="size-3.5 text-warning" />
            Baris yang ditandai terlihat seperti baris total. Pertimbangkan filter di spec agar tidak ikut dijumlahkan.
          </p>
        )}
      </Block>

      {map.source && <SourceBlock json={map.source} />}

      {map.extra.length > 0 && (
        <pre className="m-0 rounded-md border bg-canvas px-3 py-2 font-mono text-xs whitespace-pre-wrap text-t2">{map.extra.join('\n')}</pre>
      )}
    </div>
  )
}

function PreviewRow({ n, row, numeric, total }: { n?: number; row: string[]; numeric: boolean[]; total?: boolean }) {
  return (
    <TableRow className={cn(total && 'bg-warning/[0.07] hover:bg-warning/10 [&>td:first-child]:shadow-[inset_2px_0_0_var(--warning)]')}>
      <TableCell className="w-10 pl-3 text-right font-mono text-caption text-t3 tabular-nums">{n ?? ''}</TableCell>
      {row.map((c, i) => (
        <TableCell key={i} className={cn('font-mono text-xs text-t1', (numeric[i] || isNumeric(c)) && 'text-right tabular-nums', !c && 'text-t3')}>
          {i === 0 && total ? (
            <span className="inline-flex items-center gap-2">
              {c || <span className="text-t3">∅</span>}
              <Badge variant="warning" className="h-[18px] px-1.5 font-sans text-micro"><Sigma />Potensi baris total</Badge>
            </span>
          ) : c || <span className="text-t3">∅</span>}
        </TableCell>
      ))}
    </TableRow>
  )
}

const TOKEN_CLS = { key: 'text-link', str: 'text-success', num: 'text-agent', lit: 'text-warning', punct: 'text-t3', ws: '' } as const

/** Collapsible, syntax-coloured source JSON with a copy button. */
export function SourceBlock({ json }: { json: string }) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const pretty = prettyJson(json)
  const copy = () => navigator.clipboard?.writeText(pretty).then(() => {
    setCopied(true); toast('JSON source disalin'); window.setTimeout(() => setCopied(false), 1500)
  }, () => toast('Gagal menyalin', { error: true }))
  return (
    <section className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-2 bg-surface pr-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex flex-1 cursor-pointer items-center gap-2 px-3 py-2.5 text-left"
        >
          <ChevronRight className={cn('size-4 text-t3 transition-transform', open && 'rotate-90')} />
          <FileCode2 className="size-4 text-t3" />
          <span className="text-body font-semibold text-t1">Blok source untuk spec</span>
          <span className="text-xs text-t3">tempel ke <code className="font-mono">sources</code>; ganti <code className="font-mono">&lt;role&gt;</code></span>
        </button>
        <Tip content={copied ? 'Tersalin' : 'Salin JSON'}>
          <Button variant="ghost" size="icon-sm" className="size-7 text-t2" onClick={copy} aria-label="Salin JSON source">
            {copied ? <Check className="text-success" /> : <Copy />}
          </Button>
        </Tip>
      </div>
      {open && (
        <pre className="m-0 overflow-auto border-t bg-canvas px-4 py-3 font-mono text-xs leading-relaxed">
          {tokenizeJson(pretty).map((tk, i) => <span key={i} className={TOKEN_CLS[tk.t]}>{tk.v}</span>)}
        </pre>
      )}
    </section>
  )
}
