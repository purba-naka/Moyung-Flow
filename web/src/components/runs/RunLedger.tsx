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

/** Rows kept (solid) and dropped (hatched) or added (outlined), on one scale for the whole page. */
function RowBar({ row, scale }: { row: LedgerRow; scale: number }) {
  if (row.out == null) return null
  const single = row.ins.length === 1 ? row.ins[0] : row.out
  const kept = Math.min(single, row.out), dropped = Math.max(0, single - row.out), added = Math.max(0, row.out - single)
  const pct = (n: number) => `${(n / scale) * 100}%`
  const label = [`${row.name}: ${fmtNum(row.out)} ${TXT.rowsUnit}`, dropped > 0 && `${fmtNum(dropped)} dibuang`, added > 0 && `${fmtNum(added)} bertambah`].filter(Boolean).join(', ')
  return (
    <div role="img" aria-label={label} title={label} className="flex h-3 w-full">
      {kept > 0 && <span className="h-full min-w-px bg-t2" style={{ width: pct(kept) }} />}
      {added > 0 && <span className="h-full min-w-px border border-t2" style={{ width: pct(added) }} />}
      {dropped > 0 && <span className="h-full min-w-px border border-l-0 border-border-strong bg-[repeating-linear-gradient(135deg,var(--border-strong)_0_1px,transparent_1px_4px)]" style={{ width: pct(dropped) }} />}
    </div>
  )
}

/** A check, written under the table it tests. */
function CheckLine({ c, onOpen }: { c: LedgerCheck; onOpen?: (node: string) => void }) {
  const bad = !c.passed, warn = bad && c.severity === 'warn'
  const Icon = c.passed ? CircleCheck : warn ? TriangleAlert : CircleX
  const tone = c.passed ? 'text-success' : warn ? 'text-warning' : 'text-error'
  return (
    <tr data-check={c.name} className={cn(bad && !warn && 'bg-error/[0.07] shadow-[inset_3px_0_0_var(--error)]')}>
      <td colSpan={2} className="py-1 pr-3 pl-10 align-top @max-lg:pl-3">
        <span className="flex items-baseline gap-2">
          <Icon className={cn('size-3.5 flex-none translate-y-0.5', tone)} aria-hidden />
          <NameButton name={c.name} onClick={onOpen && (() => onOpen(`check:${c.name}`))} className={cn('font-medium', bad && !warn ? 'text-error' : 'text-t2')} />
          <span className="min-w-0 font-mono text-caption break-words text-t3">{c.rule ?? c.kind}</span>
        </span>
      </td>
      <td colSpan={5} className="px-3 py-1 text-caption">
        <span className={cn('font-medium', tone)}>{c.passed ? CHECK_RESULT.passed : warn ? CHECK_RESULT.warned : CHECK_RESULT.failed}</span>
        {c.actual != null && <span className="text-t2"> · nilai <span className="tabular-nums">{fmtNum(c.actual)}</span></span>}
        {bad && c.bad_rows > 0 && <span className="text-t2"> · {TXT.badRows(fmtNum(c.bad_rows))}</span>}
        {c.message && <span className="block text-t2">{c.message}</span>}
      </td>
    </tr>
  )
}

function NameButton({ name, onClick, className }: { name: string; onClick?: () => void; className?: string }) {
  if (!onClick) return <span className={cn('break-words', className)}>{name}</span>
  return <button type="button" onClick={onClick} title="Buka di Alur" className={cn('cursor-pointer border-0 bg-transparent p-0 text-left break-words underline-offset-4 hover:underline', className)}>{name}</button>
}

const STATE_ICON = { failed: CircleX, blocked: Ban, idle: CircleDashed }

function Line({ row, scale, seconds, onOpen }: { row: LedgerRow; scale: number; seconds: number; onOpen?: (node: string) => void }) {
  const off = row.state !== 'ok' ? row.state : null
  const Icon = off && STATE_ICON[off]
  return (
    <>
      <tr data-state={row.state} className={cn('border-t hover:bg-raised/60', off === 'failed' && 'bg-error/[0.07] shadow-[inset_3px_0_0_var(--error)]')}>
        <td className="py-2 pr-3 pl-3 @max-lg:px-2">
          <span className="flex items-center gap-1">
            <KindMark category={row.type} kind={row.type === 'output' ? '' : row.kind} className="@max-lg:hidden" />
            <NameButton name={row.name} onClick={onOpen && (() => onOpen(row.node))} className={cn('font-bold', off === 'failed' ? 'text-error' : off ? 'text-t2' : 'text-t1')} />
          </span>
        </td>
        <td className={cn('max-w-0 px-3 text-t2', WIDE)}>
          <span className="block truncate" title={[row.operation, row.rule].filter(Boolean).join(' · ')}>
            {row.operation}{row.rule && <span className="ml-2 font-narrow font-medium text-t3">{row.rule}</span>}
          </span>
        </td>
        {off && Icon ? (
          <td colSpan={5} className="px-3">
            <span className={cn('flex items-center gap-1.5', off === 'failed' ? 'font-medium text-error' : 'text-t2')} title={row.why}><Icon className="size-3.5 flex-none" aria-hidden /><span className="min-w-0 truncate">{off === 'failed' && 'berhenti di sini: '}{row.why}</span></span>
          </td>
        ) : (
          <>
            <td className={cn(NUM, 'text-t2', ROOMY)}>{row.ins.map(fmtNum).join(' + ')}</td>
            <td className={cn(NUM, 'text-t2')}>
              {row.change ? signed(row.change) : ''}
              {row.note && <span className="block text-caption text-t3">{row.note}</span>}
            </td>
            <td className={cn(NUM, 'font-bold text-t1')}>{row.out != null && fmtNum(row.out)}</td>
            <td className={cn('px-3', WIDE)}><RowBar row={row} scale={scale} /></td>
            {seconds > 0 && <td className={cn(NUM, 'text-t2', ROOMY)} title={row.seconds == null ? undefined : `${Math.round((row.seconds / seconds) * 100)}% dari waktu eksekusi`}>{row.seconds == null ? '-' : fmtDur(row.seconds)}</td>}
          </>
        )}
      </tr>
      {row.checks.map((c) => <CheckLine key={c.name} c={c} onOpen={onOpen} />)}
    </>
  )
}

function Group({ title, rows, children, ...rest }: { title: string; rows: LedgerRow[]; children?: ReactNode; scale: number; seconds: number; onOpen?: (node: string) => void }) {
  if (!rows.length && !children) return null
  return (
    <tbody>
      <tr className="border-t border-border-strong"><th scope="rowgroup" colSpan={7} className="px-3 pt-3 pb-1 text-left text-caption font-medium text-t3">{title}</th></tr>
      {rows.map((r) => <Line key={r.node} row={r} {...rest} />)}
      {children}
    </tbody>
  )
}

const sum = (rows: LedgerRow[]) => rows.reduce((a, r) => a + (r.out ?? 0), 0)

/**
 * A run as an account of rows. Read, processed, written: every line says how many rows went in, what
 * changed and how many came out, with the checks right under the table they test.
 */
export function RunLedger({ ledger: l, onOpen, timed = true }: { ledger: Ledger; onOpen?: (node: string) => void; /** False for a run whose rows carry no times. */ timed?: boolean }) {
  const rest = { scale: l.scale, seconds: timed ? l.seconds : 0, onOpen }
  return (
    <div className="@container overflow-x-auto border border-border-strong bg-surface">
      <table aria-label="Buku besar eksekusi" className="w-full border-collapse text-body table-fixed">
        <thead>
          <tr className="text-caption text-t2 [&>th]:h-9 [&>th]:px-3 [&>th]:font-medium @max-lg:[&>th]:px-2">
            <th scope="col" className="w-[22%] text-left @max-3xl:w-[34%] @max-lg:w-[46%]">Tabel</th>
            <th scope="col" className={cn('w-[24%] text-left', WIDE)}>Operasi</th>
            <th scope="col" className={cn('text-right', ROOMY)}>Masuk</th>
            <th scope="col" className="text-right @max-3xl:w-[18%] @max-lg:w-[27%]">Perubahan</th>
            <th scope="col" className="text-right @max-lg:w-[27%]">Keluar</th>
            <th scope="col" className={cn('w-[18%] text-left', WIDE)}>Baris</th>
            {timed && <th scope="col" className={cn('text-right', ROOMY)}>Waktu</th>}
          </tr>
        </thead>
        <Group title="Dibaca" rows={l.read} {...rest} />
        <Group title="Diolah" rows={l.made} {...rest} />
        <Group title="Ditulis" rows={l.written} {...rest} />
        {l.loose.length > 0 && <Group title="Pemeriksaan lain" rows={[]} {...rest}>{l.loose.map((c) => <CheckLine key={c.name} c={c} onOpen={onOpen} />)}</Group>}
        <tfoot>
          <tr className="border-t-[3px] border-double border-t1 font-bold text-t1">
            <td className="py-2.5 pr-3 pl-3">Total</td>
            <td className={WIDE} />
            <td className={cn(NUM, ROOMY)}>{fmtNum(sum(l.read))}<span className="block text-caption font-normal text-t3">dibaca</span></td>
            <td />
            <td className={NUM}>{fmtNum(sum(l.written))}<span className="block text-caption font-normal text-t3">ditulis</span></td>
            <td className={WIDE} />
            {timed && <td className={cn(NUM, ROOMY)}>
              {fmtDur(l.seconds)}
              <Tip content={l.unmeasured ? 'Membuka file, menulis hasil, dan waktu langkah yang tidak dicatat eksekusi ini.' : 'Membuka file, menyiapkan, dan memeriksa angka.'}>
                <span tabIndex={0} className="block text-caption font-normal whitespace-normal text-t3">{fmtDur(l.outside)} di luar tabel</span>
              </Tip>
            </td>}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
