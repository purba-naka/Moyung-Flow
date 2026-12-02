import { CircleAlert, CircleCheck, CircleX, ShieldAlert, ShieldCheck, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import type { RunReport, RunSummary as RunRow } from '../../api'
import { parseLost, splitWhere } from './runParse'
import { RUN_STATUS_LABEL, VERIFY_LABEL, VERIFY_ACTION } from '../../labels'
import { fmtDur, fmtNum, fmtTime } from '../../lib'

type Tone = 'ok' | 'warn' | 'error'

const TONE: Record<Tone, { box: string; text: string }> = {
  ok: { box: 'border-success/30 bg-success/5', text: 'text-success' },
  warn: { box: 'border-warning/30 bg-warning/5', text: 'text-warning' },
  error: { box: 'border-error/30 bg-error/5', text: 'text-error' },
}

const STATUS_VIEW: Record<string, { tone: Tone; icon: LucideIcon }> = {
  ok: { tone: 'ok', icon: CircleCheck },
  partial: { tone: 'warn', icon: TriangleAlert },
  failed: { tone: 'error', icon: CircleX },
}

const PREVIEW = 4

function Tile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border bg-surface px-3 py-2">
      <div className="truncate text-[10.5px] tracking-normal text-t3 uppercase" title={label}>{label}</div>
      <div className="truncate font-mono text-[13px] font-medium text-t1 tabular-nums" title={typeof value === 'string' ? value : undefined}>{value}</div>
    </div>
  )
}

function Notice({ tone, icon: Icon, title, count, children }: { tone: Tone; icon: LucideIcon; title: string; count?: number; children: ReactNode }) {
  return (
    <section className={cn('rounded-lg border px-3 py-2.5', TONE[tone].box)}>
      <h3 className={cn('m-0 mb-2 flex items-center gap-1.5 text-[11px] font-semibold tracking-wider uppercase', TONE[tone].text)}>
        <Icon className="size-3.5" aria-hidden />{title}
        {count != null && <span className="font-mono font-normal tracking-normal">{count}</span>}
      </h3>
      {children}
    </section>
  )
}

function Entry({ where, children }: { where?: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-1 border-t border-border/60 py-2 text-[12.5px] leading-snug first:border-t-0 first:pt-0 last:pb-0">
      {where && <code className="w-fit max-w-full truncate rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-t2" title={where}>{where}</code>}
      <span className="text-t1">{children}</span>
    </li>
  )
}

function LostColumns({ items }: { items: string[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, PREVIEW)
  return (
    <>
      <ul className="m-0 flex list-none flex-col p-0">
        {shown.map((s) => {
          const p = parseLost(s)
          return (
            <li key={s} className="flex items-baseline gap-2 border-t border-border/60 py-1.5 text-[12.5px] first:border-t-0 first:pt-0">
              <span className="min-w-0 flex-1 break-words text-t1" title={p.column}>{p.column}</span>
              {p.nonZero != null && <span className="flex-none font-mono text-[11px] text-t3 tabular-nums">{fmtNum(p.nonZero)} nilai</span>}
            </li>
          )
        })}
      </ul>
      {items.length > PREVIEW && (
        <Button variant="ghost" size="sm" className="mt-1 -ml-2 text-t2" onClick={() => setAll((v) => !v)}>
          {all ? 'Ringkas' : `Tampilkan ${items.length - PREVIEW} lagi`}
        </Button>
      )}
    </>
  )
}

/**
 * Last run of the whole pipeline: outcome first, then facts, then what needs attention
 * (issues, verification, warnings), each as its own card. Everything shown comes from the report.
 */
export function RunPanel({ report, lastRun }: { report: RunReport; lastRun?: RunRow }) {
  const view = STATUS_VIEW[report.status] ?? { tone: 'warn' as Tone, icon: CircleAlert }
  const StatusIcon = view.icon
  const when = lastRun?.at ? fmtTime(lastRun.at) : ''
  const v = report.verify
  const lost = (v?.lost ?? []).map(String)
  const verifyTone: Tone = !v ? 'ok' : v.status === 'unexplained' ? 'warn' : 'ok'
  return (
    <div className="flex flex-col gap-3">
      <div className={cn('flex items-center gap-3 rounded-lg border px-3 py-2.5', TONE[view.tone].box)}>
        <StatusIcon className={cn('size-5 flex-none', TONE[view.tone].text)} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className={cn('text-[13px] font-semibold', TONE[view.tone].text)}>{RUN_STATUS_LABEL[report.status] ?? report.status}</div>
          <div className="truncate text-xs text-t3">{[when, fmtDur(report.seconds)].filter(Boolean).join(' · ')}</div>
        </div>
        {report.ref && <span className="flex-none rounded-md border bg-canvas px-2 py-0.5 font-mono text-xs text-t2">{report.ref}</span>}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Tile label="node diproses" value={report.nodes.length} />
        <Tile label="output" value={report.outputs.length} />
        <Tile label="mesin" value={report.engine_version} />
      </div>

      {report.issues.length > 0 && (
        <Notice tone="error" icon={CircleX} title="Masalah" count={report.issues.length}>
          <ul className="m-0 flex list-none flex-col p-0">
            {report.issues.map((i, k) => <Entry key={k} where={i.where}>{i.message}</Entry>)}
          </ul>
        </Notice>
      )}

      {v && (
        <Notice tone={verifyTone} icon={verifyTone === 'ok' ? ShieldCheck : ShieldAlert} title="Verifikasi angka">
          <p className="m-0 text-[12.5px] text-t1">
            {VERIFY_LABEL[v.status] ?? v.status}
            <span className="text-t3"> · {fmtNum(v.checked)} kolom angka diperiksa</span>
          </p>
          {lost.length > 0 && (
            <div className="mt-2.5">
              <div className="mb-1.5 text-[11px] tracking-wider text-t3 uppercase">Tidak ada di output ({lost.length})</div>
              <LostColumns items={lost} />
              {VERIFY_ACTION[v.status] && <p className="m-0 mt-2 text-xs text-t3">{VERIFY_ACTION[v.status]}</p>}
            </div>
          )}
          {v.excluded.length > 0 && <p className="m-0 mt-2 text-xs text-t3">{v.excluded.length} kolom dikecualikan dengan alasan.</p>}
        </Notice>
      )}

      {report.warnings.length > 0 && (
        <Notice tone="warn" icon={TriangleAlert} title="Peringatan" count={report.warnings.length}>
          <ul className="m-0 flex list-none flex-col p-0">
            {report.warnings.map((w, k) => { const p = splitWhere(w); return <Entry key={k} where={p.where}>{p.message}</Entry> })}
          </ul>
        </Notice>
      )}
    </div>
  )
}
