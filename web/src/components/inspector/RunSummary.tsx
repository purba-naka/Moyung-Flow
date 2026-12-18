import { CircleX, ShieldAlert, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Fact, Facts } from './Facts'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import { OVERLINE } from '../../uiStyle'
import type { RunReport } from '../../api'
import { parseLost, splitWhere } from './runParse'
import { VERIFY_LABEL, VERIFY_ACTION, VERIFY_SHORT } from '../../labels'
import { fmtNum } from '../../lib'

type Tone = 'ok' | 'warn' | 'error'

const TONE: Record<Tone, { box: string; text: string }> = {
  ok: { box: 'border-success/30 bg-success/5', text: 'text-success' },
  warn: { box: 'border-warning/30 bg-warning/5', text: 'text-warning' },
  error: { box: 'border-error/30 bg-error/5', text: 'text-error' },
}

const PREVIEW = 4

function Notice({ tone, icon: Icon, title, count, children }: { tone: Tone; icon: LucideIcon; title: string; count?: number; children: ReactNode }) {
  return (
    <section className={cn('rounded-lg border px-3 py-2.5', TONE[tone].box)}>
      <h3 className={cn(OVERLINE, 'mb-2 flex items-center gap-1.5', TONE[tone].text)}>
        <Icon className="size-3.5" aria-hidden />{title}
        {count != null && <span className="font-mono font-normal tracking-normal">{count}</span>}
      </h3>
      {children}
    </section>
  )
}

function Entry({ where, children }: { where?: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-1 border-t border-border/60 py-2 text-body leading-snug first:border-t-0 first:pt-0 last:pb-0">
      {where && <code className="w-fit max-w-full truncate rounded bg-raised px-1.5 py-0.5 font-mono text-caption text-t2" title={where}>{where}</code>}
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
            <li key={s} className="flex items-baseline gap-2 border-t border-border/60 py-1.5 text-body first:border-t-0 first:pt-0">
              <span className="min-w-0 flex-1 break-words text-t1" title={p.column}>{p.column}</span>
              {p.nonZero != null && <span className="flex-none font-mono text-caption text-t3 tabular-nums">{fmtNum(p.nonZero)} nilai</span>}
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
 * What the last run reported, without its outcome: the toolbar already says whether it succeeded.
 * Facts as a list, then only what needs attention (issues, a verification that found something,
 * warnings), each as a card. A clean verification is one line. Everything comes from the report.
 */
export function RunPanel({ report }: { report: RunReport }) {
  const v = report.verify
  const lost = (v?.lost ?? []).map(String)
  const flagged = v?.status === 'unexplained'
  return (
    <div className="flex flex-col gap-4">
      <Facts label="Hasil eksekusi">
        <Fact k="Tabel diproses">{report.nodes.length}</Fact>
        <Fact k="Output">{report.outputs.length}</Fact>
        <Fact k="Mesin" mono>{report.engine_version}</Fact>
        {v && !flagged && (
          <Fact k="Verifikasi angka">{VERIFY_SHORT[v.status] ?? v.status} · {fmtNum(v.checked)} kolom</Fact>
        )}
      </Facts>

      {report.issues.length > 0 && (
        <Notice tone="error" icon={CircleX} title="Masalah" count={report.issues.length}>
          <ul className="m-0 flex list-none flex-col p-0">
            {report.issues.map((i, k) => <Entry key={k} where={i.where}>{i.message}</Entry>)}
          </ul>
        </Notice>
      )}

      {v && flagged && (
        <Notice tone="warn" icon={ShieldAlert} title="Verifikasi angka">
          <p className="m-0 text-body text-t1">
            {VERIFY_LABEL[v.status] ?? v.status}
            <span className="text-t3"> · {fmtNum(v.checked)} kolom angka diperiksa</span>
          </p>
          {lost.length > 0 && (
            <div className="mt-2.5">
              <div className={cn(OVERLINE, 'mb-1.5 font-normal')}>Tidak ada di output ({lost.length})</div>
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
