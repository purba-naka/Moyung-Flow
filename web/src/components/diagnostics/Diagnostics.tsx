import { Activity, TriangleAlert } from 'lucide-react'
import type { Metrics } from '../../api'
import { fetchMetrics } from '../../metricsApi'
import { RUN_STATUS_LABEL } from '../../labels'
import { fmtNum, useAsync } from '../../lib'
import { sloWarnings } from '../../slo'
import { Callout, Loading } from '../../ui'

const ms = (v: number | null | undefined) => (v == null ? '-' : `${fmtNum(Math.round(v))} ms`)

export function DiagnosticsBody({ m }: { m: Metrics | null }) {
  if (!m) {
    return (
      <Callout tone="info" icon={Activity} data-testid="diag-empty">
        Metrik belum aktif. Jalankan server dengan <code className="font-mono">MOYUNG_FLOW_METRICS=1</code> (aktifkan dengan MOYUNG_FLOW_METRICS=1) lalu muat ulang halaman ini.
      </Callout>
    )
  }
  const warn = sloWarnings(m)
  return (
    <div className="flex flex-col gap-4">
      {warn.length > 0 && (
        <Callout tone="warning" icon={TriangleAlert} role="alert" aria-label="Peringatan SLO">
          <div className="font-semibold">Batas kinerja terlampaui</div>
          <ul className="m-0 pl-4">{warn.map((w) => <li key={w.key}>{w.text}</li>)}</ul>
        </Callout>
      )}
      <section aria-label="Endpoint">
        <h3 className="m-0 mb-1 text-xs font-semibold text-t2">Endpoint (15 menit terakhir)</h3>
        {m.endpoints.length === 0 ? <p className="m-0 text-xs text-t3">Belum ada permintaan.</p> : (
          <table className="w-full text-xs">
            <thead><tr className="text-left text-t3"><th className="py-1 font-medium">Endpoint</th><th className="text-right font-medium">n</th><th className="text-right font-medium">p50</th><th className="text-right font-medium">p95</th><th className="text-right font-medium">Error</th></tr></thead>
            <tbody>{m.endpoints.slice(0, 15).map((e) => (
              <tr key={e.endpoint} className="border-t font-mono tabular-nums"><td className="py-1 pr-2 break-all">{e.endpoint}</td><td className="text-right">{e.count}</td><td className="text-right">{ms(e.p50_ms)}</td><td className="text-right">{ms(e.p95_ms)}</td><td className="text-right">{e.errors}</td></tr>
            ))}</tbody>
          </table>
        )}
      </section>
      <section aria-label="Eksekusi">
        <h3 className="m-0 mb-1 text-xs font-semibold text-t2">Durasi eksekusi</h3>
        {m.runs.length === 0 ? <p className="m-0 text-xs text-t3">Belum ada eksekusi.</p> : (
          <ul className="m-0 list-none p-0 font-mono text-xs tabular-nums">{m.runs.slice(-10).reverse().map((r) => <li key={`${r.ts}${r.job_id}`}>{r.job_id} · {RUN_STATUS_LABEL[r.status] ?? r.status} · {r.seconds.toFixed(1)} d</li>)}</ul>
        )}
      </section>
      <section aria-label="LLM">
        <h3 className="m-0 mb-1 text-xs font-semibold text-t2">LLM</h3>
        <p className="m-0 font-mono text-xs tabular-nums">{m.llm.calls} panggilan · p50 {m.llm.p50_s?.toFixed(1) ?? '-'} d · p95 {m.llm.p95_s?.toFixed(1) ?? '-'} d · {fmtNum(m.llm.prompt_tokens)} token masuk / {fmtNum(m.llm.completion_tokens)} keluar · {m.llm.errors} gagal</p>
      </section>
      <section aria-label="Error terbaru">
        <h3 className="m-0 mb-1 text-xs font-semibold text-t2">Error terbaru</h3>
        {m.recent_errors.length === 0 ? <p className="m-0 text-xs text-t3">Tidak ada.</p> : (
          <ul className="m-0 list-none p-0 font-mono text-xs">{m.recent_errors.slice(-10).reverse().map((e, i) => <li key={i} className="break-all">{e.client ?? 'server'} · {e.route ?? '?'} · {e.message ?? ''}</li>)}</ul>
        )}
      </section>
    </div>
  )
}

export default function Diagnostics() {
  const q = useAsync(() => fetchMetrics(), [])
  return (
    <>
      <h2 className="m-0 mt-8 mb-2 text-sm font-semibold text-t1">Diagnostik</h2>
      {q.loading && q.data === undefined ? <Loading lines={1} /> : <DiagnosticsBody m={q.data ?? null} />}
    </>
  )
}
