import { Suspense, lazy } from 'react'
import { Info, ShieldCheck, ShieldOff, TriangleAlert } from 'lucide-react'
import { SideBar } from '@/components/SideBar'
import { api } from '../api'
import { detectWeakDevice, type LiteSetting } from '../device'
import { setLiteSetting, useLiteSetting } from '../deviceTuning'
import { useAsync } from '../lib'
import { Callout, ErrorBox, Loading, Meta, PageHeader, Section, Status } from '../ui'
import { Badge } from '@/components/ui/badge'

function Row({ k, v, src = 'env' }: { k: string; v: string; src?: string }) {
  return (
    <div className="border-b py-2.5">
      <div className="flex items-center gap-2"><span className="text-xs font-medium text-t2">{k}</span><Badge variant={src === 'env' ? 'info' : 'neutral'} className="ml-auto">{src}</Badge></div>
      <div className="mt-1 font-mono text-xs text-t1 tabular-nums">{v || <span className="text-t3">(tidak di-set)</span>}</div>
    </div>
  )
}

const Diagnostics = lazy(() => import('../components/diagnostics/Diagnostics'))

function LiteMode() {
  const v = useLiteSetting()
  const opts: [LiteSetting, string][] = [['auto', 'Otomatis'], ['on', 'Hidup'], ['off', 'Mati']]
  return (
    <div className="border-b py-2.5">
      <div className="text-xs font-medium text-t2">Mode ringan</div>
      <div className="mt-1 text-xs text-t3">Untuk laptop 4 inti / 4 GB: tanpa minimap dan animasi garis, node disederhanakan lebih awal, tanpa prefetch. Otomatis: {detectWeakDevice() ? 'perangkat ini terdeteksi terbatas' : 'perangkat ini cukup kuat'}.</div>
      <div role="radiogroup" aria-label="Mode ringan" className="mt-2 flex gap-1.5">
        {opts.map(([k, label]) => (
          <button key={k} type="button" role="radio" aria-checked={v === k} onClick={() => setLiteSetting(k)}
            className={`rounded-md border px-3 py-1 text-xs ${v === k ? 'border-accent bg-raised text-t1' : 'text-t2'}`}>{label}</button>
        ))}
      </div>
    </div>
  )
}

export function SettingsPage() {
  const s = useAsync(() => api.settings(), [])
  if (s.loading && !s.data) return <Loading />
  if (s.error || !s.data) return <ErrorBox error={s.error} onRetry={s.reload} />
  const d = s.data
  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        <PageHeader title="Pengaturan" description="Dibaca dari env saat server mulai. Ubah env lalu restart server; halaman ini hanya menampilkan." />
        <div className="max-w-[720px] px-6 py-5">
          {(d.problems ?? []).length > 0 && (
            <Callout tone="warning" icon={TriangleAlert} role="alert" aria-label="Masalah konfigurasi" className="mb-5">
              <div className="mb-1 font-semibold">Co-pilot mungkin tidak berjalan</div>
              <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
                {d.problems.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </Callout>
          )}
          <h2 className="m-0 mb-1 text-sm font-semibold text-t1">Model</h2>
          <Row k="MOYUNG_FLOW_MODEL" v={d.model.MOYUNG_FLOW_MODEL} />
          <Row k="OPENAI_API_BASE" v={d.model.OPENAI_API_BASE} />
          <div className="border-b py-2.5">
            <div className="flex items-center gap-2"><span className="text-xs font-medium text-t2">API key</span><Badge variant="info" className="ml-auto">env</Badge></div>
            <div className="mt-1">{d.model.api_key_set ? <Status s="ok">terisi (nilainya tidak pernah dikirim ke UI)</Status> : <Status s="waiting">belum di-set: co-pilot tidak bisa memanggil model</Status>}</div>
          </div>
          <div className="mt-2 text-xs text-t3">Nama model LiteLLM: provider/model, misalnya openai/gpt-4.1 atau anthropic/claude-sonnet-4-5.</div>

          <h2 className="m-0 mt-8 mb-1 text-sm font-semibold text-t1">Batas agent</h2>
          <div className="text-xs text-t3">Per giliran chat. Nilai bawaan di kode Agent.</div>
          <Row k="max_steps" v={String(d.agent.max_steps)} src="kode" />
          <Row k="max_parallel sub-agent" v={String(d.agent.max_parallel)} src="kode" />
          <Row k="token_budget" v={d.agent.token_budget.toLocaleString('id-ID')} src="kode" />

          <h2 className="m-0 mt-8 mb-1 text-sm font-semibold text-t1">Lanjutan</h2>
          <div className="mb-2 text-xs text-t3">Tidak perlu diubah untuk pemakaian biasa.</div>
          <LiteMode />
          <Meta rows={Object.entries(d.workspace).map(([k, v]) => [k, String(v ?? 'mati')])} />
          <Suspense fallback={null}><Diagnostics /></Suspense>
        </div>
      </div>
      <SideBar id="settings-right" label="batasan agent" title="Batasan agent" icon={ShieldCheck} defaultWidth="lg" className="order-first">
        <Section title="Tidak pernah diberikan ke model">
          <div className="text-xs text-t3">Dijaga oleh kode, bukan prompt.</div>
        </Section>
        <Section>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {d.never_for_models.map((t) => <li key={t} className="flex items-center gap-2 font-mono text-xs text-t1"><ShieldOff className="size-3.5 text-error" />{t}</li>)}
          </ul>
          <Callout tone="info" icon={Info} className="mt-3">Agent hanya bisa request_run; Anda yang menekan Run dan Approve.</Callout>
        </Section>
        <Section title="Sub-agent" bordered={false}>
          {Object.entries(d.subagents).map(([role, tools]) => (
            <details key={role} className="py-1">
              <summary className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-raised"><span className="font-mono text-xs text-t1">{role}</span><span className="ml-auto font-mono text-xs text-t3 tabular-nums">{tools.length} tool</span></summary>
              <div className="py-1 pl-3 font-mono text-xs text-t2">{tools.join(', ')}</div>
            </details>
          ))}
          <div className="mt-2 text-xs text-t3">Sub-agent tidak bisa spawn, tidak bisa ask_human, tidak bisa run.</div>
        </Section>
      </SideBar>
    </div>
  )
}
