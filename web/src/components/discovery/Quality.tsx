import { CheckCircle2, TriangleAlert } from 'lucide-react'
import type { Profile } from '@/api'
import { fmtNum } from '@/lib'
import { qualityFindings } from '@/discovery'
import { cn } from '@/utils'

export function QualitySummary({ p }: { p: Profile }) {
  const findings = qualityFindings(p)
  const warns = findings.filter((f) => f.tone === 'warn').length
  return (
    <div className="max-w-[860px]">
      <div className={cn('mb-3 flex items-center gap-2 text-body font-medium', warns ? 'text-warning' : 'text-success')} role="status">
        {warns ? <TriangleAlert className="size-4" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />}
        {warns ? `${warns} temuan perlu diperiksa` : 'Tidak ada temuan kualitas'}
      </div>
      <p className="m-0 mb-4 text-caption text-t3">Basis: profil penuh semua {fmtNum(p.rows)} baris × {p.columns.length} kolom · <span className="tabular-nums">{p.label}</span></p>
      {findings.length > 0 && (
        <ul className="m-0 list-none divide-y rounded-panel border bg-surface p-0">
          {findings.map((f) => (
            <li key={f.title} className="flex gap-3 px-4 py-3">
              <span className={cn('mt-1.5 size-2 flex-none rounded-full', f.tone === 'warn' ? 'bg-warning' : 'bg-t3')} aria-hidden />
              <div className="min-w-0">
                <div className="text-body font-semibold text-t1">{f.title}</div>
                <div className="text-caption text-t2">{f.detail}</div>
                {f.cols.length > 0 && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {f.cols.slice(0, 12).map((c) => <span key={c} className="rounded-sm bg-raised px-1.5 py-0.5 tabular-nums text-caption text-t1">{c}</span>)}
                    {f.cols.length > 12 && <span className="text-caption text-t3">+{f.cols.length - 12} lainnya</span>}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
