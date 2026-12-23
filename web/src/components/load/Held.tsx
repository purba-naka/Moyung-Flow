import { api, type RunReport } from '@/api'
import { Button } from '@/components/ui/button'
import { fmtNum, useAsync } from '@/lib'
import { plain } from '@/plainSpec'
import { go } from '@/route'
import { versionOf } from '@/specChanges'

type Checks = Record<string, Record<string, unknown>>

/** Why this output has no file. */
export function Held({ jobId, name, held, report, version }: { jobId: string; name: string; held?: string[]; report: RunReport; version: number | null }) {
  const from = versionOf(report.ref)
  const checks = useAsync(async () => (held && from ? (JSON.parse((await api.spec(jobId, from)).text) as { checks?: Checks }).checks : undefined), [jobId, from, !!held])
  const now = (table: unknown) => report.nodes.find((n) => n.id === table)?.rows_out
  if (!held) {
    return (
      <section className="px-4 py-5 sm:px-6">
        <h2 className="m-0 text-title font-bold text-t1">{name} belum dibuat</h2>
        <p className="m-0 mt-1 mb-3 text-body text-t2">Output ini ada di pipeline v{version}, tapi eksekusi terakhir masih {report.ref}. Jalankan ulang untuk membuatnya.</p>
        <Button size="md" onClick={() => go(jobId, 'flow')}>Buka Alur</Button>
      </section>
    )
  }
  return (
    <section className="px-4 py-5 sm:px-6">
      <h2 className="m-0 text-title font-bold text-t1">{name} tidak ditulis</h2>
      <p className="m-0 mt-1 text-body text-t2">{held.length > 1 ? `${held.length} pemeriksaan gagal` : 'Satu pemeriksaan gagal'}, jadi filenya ditahan supaya data yang salah tidak terpakai.</p>
      <ul aria-label="Pemeriksaan yang gagal" className="m-0 my-3 list-none border border-border-strong bg-surface p-0 text-body">
        {held.map((c) => {
          const raw = checks.data?.[c], bad = report.checks.find((x) => x.name === c)?.bad_rows ?? 0
          return (
            <li key={c} className="flex flex-wrap items-baseline gap-x-4 border-t px-4 py-2.5 first:border-t-0">
              <span title={c} className="min-w-0 flex-1 basis-60 break-words text-t1">{raw ? plain({ section: 'checks', name: c, kind: String(raw.kind ?? ''), raw }) : c}</span>
              {raw?.kind === 'row_count' ? now(raw.table) != null && <span className="text-error tabular-nums">isinya {fmtNum(now(raw.table))} baris</span>
                : bad > 0 && <span className="text-error tabular-nums">{fmtNum(bad)} baris bermasalah</span>}
            </li>
          )
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="md" onClick={() => go(jobId, 'runs')}>Lihat di Eksekusi</Button>
        <Button size="md" variant="outline" onClick={() => go(jobId, 'flow')}>Buka Alur</Button>
      </div>
    </section>
  )
}
