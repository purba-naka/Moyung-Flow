import { Ban, CircleCheck, CircleDashed, CircleX, TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { KindMark } from '@/components/FlowNode/KindMark'
import { Tip } from '@/components/tip'
import { cn } from '@/utils'
import { CHECK_RESULT, TXT } from '../../labels'
import { fmtDur, fmtNum } from '../../lib'
import type { Ledger, LedgerCheck, LedgerRow } from '../../runLedger'

const NUM = 'px-3 text-right tabular-nums whitespace-nowrap @max-lg:px-2'
const WIDE = '@max-3xl:hidden'
const ROOMY = '@max-lg:hidden'
const signed = (n: number) => `${n < 0 ? '−' : '+'}${fmtNum(Math.abs(n))}`
/** A step that took no time worth naming does not say "0,00 s". */
const took = (s: number) => (s < 0.005 ? '<0,01 s' : fmtDur(s))

type Rest = { scale: number; seconds: number; detail: boolean; /** Columns of the table. */ span: number; onOpen?: (node: string) => void }

/** Rows kept (solid) and dropped (hatched) or added (outlined), on one scale for the whole page. */
function RowBar({ row, scale }: { row: LedgerRow; scale: number }) {
  if (row.out == null) return null
  const single = row.ins.length === 1 ? row.ins[0] : row.out
  const kept = Math.min(single, row.out), dropped = Math.max(0, single - row.out), added = Math.max(0, row.out - single)
  const pct = (n: number) => `${(n / scale) * 100}%`
  const label = [`${row.name}: ${fmtNum(row.out)} ${TXT.rowsUnit}`, dropped > 0 && `${fmtNum(dropped)} dibuang`, added > 0 && `${fmtNum(added)} bertambah`].filter(Boolean).join(', ')
  return (
    <div role="img" aria-label={label} title={label} className="flex h-2 w-full [&>:first-child]:rounded-l-full [&>:last-child]:rounded-r-full">
      {kept > 0 && <span className="h-full min-w-px bg-t3" style={{ width: pct(kept) }} />}
      {added > 0 && <span className="h-full min-w-px border border-t3" style={{ width: pct(added) }} />}
      {dropped > 0 && <span className="h-full min-w-px border border-l-0 border-border-strong bg-[repeating-linear-gradient(135deg,var(--border-strong)_0_1px,transparent_1px_4px)]" style={{ width: pct(dropped) }} />}
    </div>
  )
}

/** What a check found, in as few words as the run allows. */
function finding(c: LedgerCheck): string | undefined {
  if (c.passed) return undefined
  if (c.actual != null) return `hasilnya ${fmtNum(c.actual)}`
  return c.bad_rows > 0 ? TXT.badRows(fmtNum(c.bad_rows)) : c.message || undefined
}

/** A check, written under the table it tests. Those that passed are only listed on request. */
function CheckLine({ c, span, detail, onOpen }: { c: LedgerCheck; span: number; detail: boolean; onOpen?: (node: string) => void }) {
  const bad = !c.passed, warn = bad && c.severity === 'warn'
  const Icon = c.passed ? CircleCheck : warn ? TriangleAlert : CircleX
  const tone = c.passed ? 'text-success' : warn ? 'text-warning' : 'text-error'
  const found = finding(c)
  return (
    <tr data-check={c.name}>
      <td colSpan={span} className="pt-0 pr-3 pb-2 pl-10 @max-lg:pl-3">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <Icon className={cn('size-3.5 flex-none translate-y-0.5', tone)} aria-hidden />
          <NameButton name={c.name} onClick={onOpen && (() => onOpen(`check:${c.name}`))} className={cn('font-medium', bad ? tone : 'text-t2')} />
          <span className={tone}>{c.passed ? CHECK_RESULT.passed : warn ? CHECK_RESULT.warned : CHECK_RESULT.failed}{found && `: ${found}`}</span>
          <span className="min-w-0 break-words text-t3">{c.rule ?? c.kind}</span>
          {detail && c.message && c.message !== found && <span className="basis-full pl-5.5 text-caption text-t3">{c.message}</span>}
        </span>
      </td>
    </tr>
  )
}

function NameButton({ name, onClick, className }: { name: string; onClick?: () => void; className?: string }) {
  if (!onClick) return <span className={cn('break-words', className)}>{name}</span>
  return <button type="button" onClick={onClick} title="Buka di Alur" className={cn('cursor-pointer border-0 bg-transparent p-0 text-left break-words underline-offset-4 hover:underline', className)}>{name}</button>
}

const STATE_ICON = { failed: CircleX, blocked: Ban, idle: CircleDashed }

function Line({ row, scale, seconds, detail, span, onOpen }: { row: LedgerRow } & Rest) {
  const off = row.state !== 'ok' ? row.state : null
  const Icon = off && STATE_ICON[off]
  const passed = row.checks.filter((c) => c.passed)
  const timed = detail && seconds > 0
  return (
    <>
      <tr data-state={row.state} className={cn('transition-colors hover:bg-raised/60', off === 'failed' && 'bg-error/[0.07]')}>
        <td className="py-2 pr-3 pl-3 @max-lg:px-2">
          <span className="flex items-center gap-1">
            <KindMark category={row.type} kind={row.type === 'output' ? '' : row.kind} className="text-t3 @max-lg:hidden!" />
            <NameButton name={row.name} onClick={onOpen && (() => onOpen(row.node))} className={cn('font-medium', off === 'failed' ? 'text-error' : off ? 'text-t2' : 'text-t1')} />
          </span>
        </td>
        <td className={cn('max-w-0 px-3 text-t3', WIDE)}>
          <span className="block truncate" title={[row.operation, row.rule].filter(Boolean).join(' ')}>{row.operation}{row.rule && ` ${row.rule}`}</span>
        </td>
        {off && Icon ? (
          <td colSpan={span - 2} className="px-3">
            <span className={cn('flex items-center gap-1.5', off === 'failed' ? 'font-medium text-error' : 'text-t2')} title={row.why}><Icon className="size-3.5 flex-none" aria-hidden /><span className="min-w-0 truncate">{off === 'failed' && 'berhenti di sini: '}{row.why}</span></span>
          </td>
        ) : (
          <>
            <td className={cn('px-3', WIDE)}><RowBar row={row} scale={scale} /></td>
            {detail && <td className={cn(NUM, 'text-t3', ROOMY)}>{row.type !== 'output' && row.ins.map(fmtNum).join(' + ')}</td>}
            <td className={cn(NUM, 'text-t1')}>{row.out != null && fmtNum(row.out)}</td>
            <td className={cn(NUM, 'text-t3')}>
              {row.change ? signed(row.change) : ''}
              {detail && row.note && <span className="block text-caption whitespace-normal">{row.note}</span>}
            </td>
            {timed && <td className={cn(NUM, 'text-t3', ROOMY)} title={row.seconds == null ? undefined : `${Math.round((row.seconds / seconds) * 100)}% dari waktu eksekusi`}>{row.seconds == null ? '-' : took(row.seconds)}</td>}
            {!detail && (
              <td className="pr-3 text-right">
                {passed.length > 0 && (
                  <Tip content={`${passed.length} pemeriksaan lolos: ${passed.map((c) => c.name).join(', ')}`}>
                    <span tabIndex={0} role="img" aria-label={`${passed.length} pemeriksaan lolos: ${passed.map((c) => c.name).join(', ')}`} className="inline-flex align-middle text-success"><CircleCheck className="size-3.5" aria-hidden /></span>
                  </Tip>
                )}
              </td>
            )}
          </>
        )}
      </tr>
      {row.checks.filter((c) => detail || !c.passed).map((c) => <CheckLine key={c.name} c={c} span={span} detail={detail} onOpen={onOpen} />)}
    </>
  )
}

/** Read, processed, written. The gap between them is enough; the words come with the details. */
function Group({ title, rows, children, ...rest }: { title: string; rows: LedgerRow[]; children?: ReactNode } & Rest) {
  if (!rows.length && !children) return null
  return (
    <tbody className="border-t border-border/70 after:block after:h-1.5 after:content-['']">
      <tr><th scope="rowgroup" colSpan={rest.span} className={cn('px-3 text-left text-caption font-normal text-t3', rest.detail ? 'pt-3 pb-1' : 'h-1.5 p-0')}><span className={cn(!rest.detail && 'sr-only')}>{title}</span></th></tr>
      {rows.map((r) => <Line key={r.node} row={r} {...rest} />)}
      {children}
    </tbody>
  )
}

const sum = (rows: LedgerRow[]) => rows.reduce((a, r) => a + (r.out ?? 0), 0)

/**
 * A run as an account of rows: every line says what was done to a table and how many rows came out, with
 * a failed check right under the table it tests. `detail` adds what only a closer look needs: rows in,
 * time, the checks that passed and the totals. Column widths add up to the whole table at every size: a
 * hidden column still counts for a cell that spans the row, and would take the room that is left.
 */
export function RunLedger({ ledger: l, onOpen, detail = false, timed = true }: { ledger: Ledger; onOpen?: (node: string) => void; detail?: boolean; /** False for a run whose rows carry no times. */ timed?: boolean }) {
  const span = 6 + (detail && timed ? 1 : 0)
  const rest: Rest = { scale: l.scale, seconds: timed ? l.seconds : 0, detail, span, onOpen }
  const loose = l.loose.filter((c) => detail || !c.passed)
  return (
    <div className="page-in @container overflow-x-auto paper">
      <table aria-label="Buku besar eksekusi" className="w-full table-fixed border-collapse text-body">
        <thead>
          <tr className="text-caption text-t3 [&>th]:h-9 [&>th]:px-3 [&>th]:font-normal @max-lg:[&>th]:px-2">
            <th scope="col" className="w-[20%] text-left @max-3xl:w-[36%] @max-lg:w-[48%]">Tabel</th>
            <th scope="col" className={cn('w-[24%] text-left', WIDE)}>Yang dilakukan</th>
            <th scope="col" className={WIDE}><span className="sr-only">Gambar jumlah baris</span></th>
            {detail && <th scope="col" className={cn('w-28 text-right @max-3xl:w-[16%]', ROOMY)}>Masuk</th>}
            <th scope="col" className={cn('w-28 text-right', detail ? '@max-3xl:w-[16%] @max-lg:w-[26%]' : '@max-3xl:w-[27%] @max-lg:w-[22%]')}>Baris</th>
            <th scope="col" className={cn('w-28 text-right', detail ? '@max-3xl:w-[16%] @max-lg:w-[26%]' : '@max-3xl:w-[27%] @max-lg:w-[22%]')}>{detail ? 'Selisih' : <span className="sr-only">Selisih</span>}</th>
            {detail && timed && <th scope="col" className={cn('w-40 text-right @max-3xl:w-[16%]', ROOMY)}>Waktu</th>}
            {!detail && <th scope="col" className="w-10 @max-3xl:w-[10%] @max-lg:w-[8%]"><span className="sr-only">Pemeriksaan</span></th>}
          </tr>
        </thead>
        <Group title="Dibaca" rows={l.read} {...rest} />
        <Group title="Diolah" rows={l.made} {...rest} />
        <Group title="Ditulis" rows={l.written} {...rest} />
        {loose.length > 0 && <Group title="Pemeriksaan lain" rows={[]} {...rest}>{loose.map((c) => <CheckLine key={c.name} c={c} span={span} detail={detail} onOpen={onOpen} />)}</Group>}
        {detail && (
          <tfoot>
            <tr className="border-t border-border-strong text-t1 [&>td]:py-2.5 [&>td]:align-top">
              <td className="px-3 font-medium">Total</td>
              <td className={WIDE} />
              <td className={WIDE} />
              <td className={cn(NUM, ROOMY)}>{fmtNum(sum(l.read))}<span className="block text-caption text-t3">dibaca</span></td>
              <td className={NUM}>{fmtNum(sum(l.written))}<span className="block text-caption text-t3">ditulis</span></td>
              <td />
              {timed && <td className={cn(NUM, ROOMY)}>
                {fmtDur(l.seconds)}
                <Tip content={l.unmeasured ? 'Membuka file, menulis hasil, dan waktu langkah yang tidak dicatat eksekusi ini.' : 'Membuka file, menyiapkan, dan memeriksa angka.'}>
                  <span tabIndex={0} className="block text-caption whitespace-normal text-t3">{fmtDur(l.outside)} di luar tabel</span>
                </Tip>
              </td>}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  )
}
