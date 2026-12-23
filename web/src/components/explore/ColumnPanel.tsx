import { EyeOff, Pin, PinOff, TriangleAlert, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ColumnProfile } from '@/api'
import { chartBars, columnIssues, isDate, kindWord, nullsQuery, valueQuery, type RowQuery } from '@/columnFacts'
import { Button } from '@/components/ui/button'
import { fmtNum } from '@/lib'
import { share } from './ColumnShape'

const num = (v: number) => fmtNum(Math.round(v * 100) / 100)

function Fact({ k, children }: { k: string; children: ReactNode }) {
  return <div className="flex items-baseline gap-3 border-t py-1.5 first:border-t-0"><dt className="text-t2">{k}</dt><dd className="m-0 ml-auto text-right break-words text-t1 tabular-nums">{children}</dd></div>
}

/** Everything known about one column. Anything that stands for rows can be clicked to see them. */
export function ColumnPanel({ c, rows, pinned, onPin, onHide, onShow, onClose }: {
  c: ColumnProfile; rows: number; pinned: boolean; onPin: () => void; onHide: () => void; onShow: (q: RowQuery) => void; onClose: () => void
}) {
  const issues = columnIssues(c, rows)
  const bars = chartBars(c)
  const most = Math.max(1, ...bars.map((b) => b.count))
  const top = c.top ?? []
  const plain = (v: number | string | undefined) => (v == null ? '-' : typeof v === 'number' ? num(v) : isDate(c.type) ? String(v).slice(0, 10) : String(v))
  return (
    <div className="flex flex-col gap-4 p-4">
      <header className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-title font-bold wrap-anywhere text-t1">{c.name}</h2>
          <p className="m-0 text-body text-t2" title={c.type}>{kindWord(c.type)}</p>
        </div>
        <Button variant="ghost" size="icon-md" className="text-t3" aria-label="Tutup ringkasan kolom" onClick={onClose}><X /></Button>
      </header>

      {issues.length > 0 && (
        <ul aria-label="Perlu dicek" className="m-0 flex list-none flex-col gap-1.5 rounded-control bg-warning/10 px-3 py-2 text-body">
          {issues.map((i) => (
            <li key={i.text} className="flex flex-wrap items-baseline gap-x-2 text-t1">
              <span><TriangleAlert className="mr-1.5 inline size-3.5 -translate-y-px text-warning" aria-hidden />{i.text}</span>
              {i.query && <Button variant="link" size="sm" className="h-auto p-0 text-body" onClick={() => onShow(i.query!)}>Lihat barisnya</Button>}
            </li>
          ))}
        </ul>
      )}

      {bars.length > 1 && (
        <section aria-label="Sebaran nilai">
          <div className="flex h-24 items-end gap-0.5 border-b border-border-strong">
            {bars.map((b) => (
              <button key={b.label} type="button" disabled={!b.count} title={`${b.label}: ${fmtNum(b.count)} baris`} aria-label={`${b.label}: ${fmtNum(b.count)} baris`} onClick={() => onShow(b.query)}
                className="group flex h-full min-w-0! flex-1 cursor-pointer items-end border-0 bg-transparent p-0 disabled:cursor-default">
                <span className="w-full rounded-t-[3px] bg-t3 transition-colors group-enabled:group-hover:bg-link" style={{ height: b.count ? `${Math.max(3, (b.count / most) * 100)}%` : 0 }} />
              </button>
            ))}
          </div>
          <div className="mt-1 flex justify-between text-caption text-t2 tabular-nums"><span>{plain(c.min)}</span><span>{plain(c.max)}</span></div>
        </section>
      )}

      {top.length > 0 && top[0][1] > 1 && (
        <section aria-label="Nilai terbanyak">
          <h3 className="m-0 mb-1 text-body font-bold text-t1">Nilai terbanyak</h3>
          <ul className="m-0 list-none p-0">
            {top.map(([v, n]) => (
              <li key={v}>
                <button type="button" onClick={() => onShow(valueQuery(c, v))} aria-label={`Lihat baris dengan ${v}, ${fmtNum(n)} baris`}
                  className="relative flex min-h-8 w-full cursor-pointer items-center gap-3 border-0 bg-transparent px-2 text-left text-body text-t1 hover:bg-raised max-md:min-h-11">
                  <span className="absolute inset-y-0.5 left-0 -z-0 bg-raised" style={{ width: `${(n / (rows || 1)) * 100}%` }} aria-hidden />
                  <span className="relative min-w-0 flex-1 truncate">{v}</span><span className="relative text-t2 tabular-nums">{fmtNum(n)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <dl className="m-0 text-body">
        <Fact k="Kosong">{fmtNum(c.null)} baris{c.null > 0 && ` (${share(c.null, rows)})`}{c.null > 0 && c.null < rows && <Button variant="link" size="sm" className="ml-2 h-auto p-0 text-body" onClick={() => onShow(nullsQuery(c))}>Lihat</Button>}</Fact>
        <Fact k="Nilai berbeda">{fmtNum(c.distinct)}{c.unique && ', tidak ada yang sama'}</Fact>
        {c.min != null && c.len_min == null && <><Fact k={isDate(c.type) ? 'Paling awal' : 'Terkecil'}>{plain(c.min)}</Fact><Fact k={isDate(c.type) ? 'Paling akhir' : 'Terbesar'}>{plain(c.max)}</Fact></>}
        {c.mean != null && <Fact k="Rata-rata">{num(c.mean)}</Fact>}
        {c.median != null && <Fact k="Nilai tengah">{num(c.median)}</Fact>}
        {c.len_min != null && <Fact k="Panjang teks">{c.len_min === c.len_max ? c.len_min : `${c.len_min} sampai ${c.len_max}`} huruf</Fact>}
      </dl>

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="md" aria-pressed={pinned} onClick={onPin}>{pinned ? <PinOff /> : <Pin />}{pinned ? 'Lepas dari kiri' : 'Tahan di kiri'}</Button>
        <Button variant="outline" size="md" onClick={onHide}><EyeOff />Sembunyikan</Button>
      </div>
    </div>
  )
}
