import { Ban, CircleCheck, CircleDashed, CircleX, TriangleAlert } from 'lucide-react'
import { KindMark } from '@/components/FlowNode/KindMark'
import { Tip } from '@/components/tip'
import { CHECK_RESULT, TXT } from '@/labels'
import { fmtDur, fmtNum } from '@/lib'
import type { Ledger, LedgerCheck, LedgerRow } from '@/runLedger'
import { cn } from '@/utils'

/** Name, what was done, a picture of the rows, then figures. Narrow panels lose the picture first, then the words. */
const COLS = {
  plain: 'grid-cols-[minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,1.5fr)_4.5rem_4.5rem] @max-3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_4.5rem_4.5rem] @max-lg:grid-cols-[minmax(0,1fr)_4rem_4rem]',
  detail: 'grid-cols-[minmax(0,1.1fr)_minmax(0,1.9fr)_minmax(0,1.1fr)_5.5rem_4.5rem_4.5rem_4.5rem] @max-3xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_5rem_4.5rem_4.5rem_4rem] @max-lg:grid-cols-[minmax(0,1fr)_4rem_4rem]',
}
const WORDS = '@max-lg:hidden', PICTURE = '@max-3xl:hidden', ROOMY = '@max-lg:hidden'
const NUM = 'text-right tabular-nums whitespace-nowrap'
const signed = (n: number) => `${n < 0 ? '−' : '+'}${fmtNum(Math.abs(n))}`
const took = (s: number | null) => (s == null ? '-' : s < 0.005 ? '<0,01 s' : fmtDur(s))
const STATE_ICON = { failed: CircleX, blocked: Ban, idle: CircleDashed }

type Look = { scale: number; detail: boolean; onOpen?: (nodeId: string) => void }

function Name({ children, node, className, onOpen }: { children: string; node: string; className?: string; onOpen?: (nodeId: string) => void }) {
  const cls = cn('min-w-0 truncate font-medium', className)
  if (!onOpen) return <span className={cls} title={children}>{children}</span>
  return <button type="button" title={`${children}: tunjukkan di kanvas`} onClick={() => onOpen(node)} className={cn('tap-inset relative cursor-pointer border-0 bg-transparent p-0 text-left underline-offset-4 hover:underline', cls)}>{children}</button>
}

/** Rows kept (solid), dropped (hatched) or added (outlined), on one scale. The figures beside it say the same. */
function Bar({ row, scale }: { row: LedgerRow; scale: number }) {
  if (row.out == null) return null
  const from = row.ins.length === 1 ? row.ins[0] : row.out
  const width = (n: number) => ({ width: `${(n / scale) * 100}%` })
  return (
    <div aria-hidden className="flex h-1.5 w-full [&>:first-child]:rounded-l-full [&>:last-child]:rounded-r-full">
      <span className="h-full bg-t3" style={width(Math.min(from, row.out))} />
      {row.out > from && <span className="h-full border border-t3" style={width(row.out - from)} />}
      {from > row.out && <span className="h-full border border-l-0 border-border-strong bg-[repeating-linear-gradient(135deg,var(--border-strong)_0_1px,transparent_1px_4px)]" style={width(from - row.out)} />}
    </div>
  )
}

/** A check that failed, under the table it tests: what it found, then what it wanted. */
function Failed({ c, onOpen }: { c: LedgerCheck; onOpen?: (nodeId: string) => void }) {
  const warn = c.severity === 'warn', Icon = warn ? TriangleAlert : CircleX, tone = warn ? 'text-warning' : 'text-error'
  const word = warn ? CHECK_RESULT.warned : CHECK_RESULT.failed
  const found = c.actual != null ? `hasilnya ${fmtNum(c.actual)}` : c.bad_rows > 0 ? TXT.badRows(fmtNum(c.bad_rows)) : c.message
  return (
    <div role="row" data-check={c.name} className="flex min-h-[1.375rem] items-center px-4">
      <div role="cell" className="flex min-w-0 items-center gap-x-2 pl-7 @max-lg:flex-wrap @max-lg:pl-0" title={[c.message, c.rule].filter(Boolean).join('. ')}>
        <Icon className={cn('size-3.5 flex-none', tone)} aria-hidden />
        <Name node={`check:${c.name}`} onOpen={onOpen} className={cn('flex-none', tone)}>{c.name}</Name>
        <span className={cn('flex-none', tone)}>{word}{found && `, ${found}`}</span>
        <span className="min-w-0 truncate text-t3">{c.rule ?? c.kind}</span>
      </div>
    </div>
  )
}

function Line({ row, scale, detail, onOpen }: { row: LedgerRow } & Look) {
  const off = row.state !== 'ok' ? row.state : null
  const Icon = off && STATE_ICON[off]
  const passed = row.checks.filter((c) => c.passed)
  const names = passed.map((c) => c.name).join(', ')
  const what = [row.operation, row.rule].filter(Boolean).join(' ')
  return (
    <>
      <div role="row" data-state={row.state} className={cn('grid min-h-[1.375rem] items-center gap-x-4 px-4 transition-colors hover:bg-raised/60 max-md:min-h-9', COLS[detail ? 'detail' : 'plain'], off === 'failed' && 'bg-error/[0.07]')}>
        <div role="cell" className="flex min-w-0 items-center gap-1">
          <KindMark category={row.type} kind={row.type === 'output' ? '' : row.kind} className="text-t3 @max-lg:hidden!" />
          <Name node={row.node} onOpen={onOpen} className={off === 'failed' ? 'text-error' : off ? 'text-t2' : 'text-t1'}>{row.name}</Name>
          {passed.length > 0 && !detail && (
            <Tip content={`${passed.length} pemeriksaan lolos: ${names}`}><span tabIndex={0} role="img" aria-label={`${passed.length} pemeriksaan lolos: ${names}`} className="ml-1 flex-none text-success"><CircleCheck className="size-3.5" aria-hidden /></span></Tip>
          )}
        </div>
        <div role="cell" className={cn('flex min-w-0 items-center gap-3 text-t3', WORDS)}>
          <span className="min-w-0 truncate" title={what}>{what}{detail && row.note && `, ${row.note}`}</span>
          {detail && passed.length > 0 && <span className="flex min-w-0 flex-none items-center gap-1 text-success"><CircleCheck className="size-3.5 flex-none" aria-label="lolos" /><span className="max-w-48 truncate" title={names}>{names}</span></span>}
        </div>
        {off && Icon ? (
          <div role="cell" className={cn('flex min-w-0 items-center gap-1.5 [grid-column:3/-1] @max-lg:[grid-column:2/-1]', off === 'failed' ? 'font-medium text-error' : 'text-t2')} title={row.why}>
            <Icon className="size-3.5 flex-none" aria-hidden /><span className="min-w-0 truncate">{off === 'failed' && 'berhenti di sini: '}{row.why}</span>
          </div>
        ) : (
          <>
            <div className={PICTURE}><Bar row={row} scale={scale} /></div>
            {detail && <div role="cell" className={cn(NUM, ROOMY, 'text-t3')}>{row.type !== 'output' && row.ins.map(fmtNum).join(' + ')}</div>}
            <div role="cell" className={cn(NUM, 'text-t1')}>{row.out != null && fmtNum(row.out)}</div>
            <div role="cell" className={cn(NUM, 'text-t3')}>{row.change ? signed(row.change) : ''}</div>
            {detail && <div role="cell" className={cn(NUM, ROOMY, 'text-t3')}>{took(row.seconds)}</div>}
          </>
        )}
      </div>
      {row.checks.filter((c) => !c.passed).map((c) => <Failed key={c.name} c={c} onOpen={onOpen} />)}
    </>
  )
}

/**
 * A run in as few lines as it has tables: what was read, made and written, how many rows came out, and a check
 * that failed right under its table. `detail` adds rows in, times and the names of the checks that passed.
 */
export function RunLines({ ledger: l, detail, onOpen }: { ledger: Ledger; detail: boolean; onOpen?: (nodeId: string) => void }) {
  const look: Look = { scale: l.scale, detail, onOpen }
  const loose = l.loose.filter((c) => !c.passed)
  const groups = ([['Dibaca', l.read], ['Diolah', l.made], ['Ditulis', l.written]] as const).filter(([, rows]) => rows.length > 0)
  return (
    <div role="table" aria-label="Hasil per tabel" className="page-in @container pb-1.5 text-body">
      <div role="row" className={cn(detail ? 'grid gap-x-4 px-4 text-caption leading-5 text-t3' : 'sr-only', detail && COLS.detail)}>
        <span role="columnheader"><span className="sr-only">Tabel</span></span>
        <span role="columnheader" className={cn(detail && WORDS)}><span className="sr-only">Yang dilakukan</span></span>
        <span className={cn(detail && PICTURE)} aria-hidden />
        {detail && <span role="columnheader" className={cn(NUM, ROOMY)}>Masuk</span>}
        <span role="columnheader" className={NUM}>Baris</span>
        <span role="columnheader" className={NUM}>Selisih</span>
        {detail && <span role="columnheader" className={cn(NUM, ROOMY)}>Waktu</span>}
      </div>
      {groups.map(([title, rows], i) => (
        <div key={title} role="rowgroup" aria-label={title} className={cn(i > 0 && 'mt-0.5 border-t border-border/60 pt-0.5')}>
          {rows.map((r) => <Line key={r.node} row={r} {...look} />)}
        </div>
      ))}
      {loose.length > 0 && <div role="rowgroup" aria-label="Pemeriksaan lain" className="mt-0.5 border-t border-border/60 pt-0.5">{loose.map((c) => <Failed key={c.name} c={c} onOpen={onOpen} />)}</div>}
    </div>
  )
}
