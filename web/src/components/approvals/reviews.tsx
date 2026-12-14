import { useState } from 'react'
import { ArrowRight, Check, CircleHelp, Info, Play, TriangleAlert, Workflow } from 'lucide-react'
import { api, type Gate, type Pending } from '@/api'
import { riskOf, toast, useAction, useRun } from '@/lib'
import { runBlockers, type JobCtx } from '@/route'
import { confirm } from '@/confirm'
import { gateReason } from '@/gates'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ActionBar, Block, Callout, Header } from './parts'
import { EFFECT, RISK_TEXT, RISK_VARIANT, TITLE, type Risk } from './model'

export function GateReview({ job, reload, gate }: JobCtx & { gate: Gate }) {
  const cp = gate.checkpoint
  const risk = riskOf(cp) as Risk
  const effects = EFFECT[cp] ?? ['Langkah yang ditahan checkpoint ini boleh lanjut.']
  const [busy, act] = useAction()
  const approve = async () => {
    if (risk === 'tinggi' && !(await confirm({
      title: `Setujui ${cp} untuk ${gate.ref}?`,
      description: 'Risiko tinggi. Pastikan perubahan di halaman ini sudah Anda periksa.',
      details: effects,
      confirmLabel: `Setujui ${gate.ref}`,
      tone: 'warning',
    }))) return
    act(async () => {
      await api.approve(job.id, cp, gate.ref ?? '')
      toast(`${cp} disetujui untuk ${gate.ref}`)
      reload()
    })
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <Header
        kicker={cp}
        kickerTone="text-warning"
        title={TITLE[cp] ?? cp}
        meta={<>
          <Badge variant="neutral" className="font-mono">ref {gate.ref}</Badge>
          <Badge variant="neutral" className="font-mono">mode {gate.mode}</Badge>
          <Badge variant="warning" dot>menahan {gate.blocks === 'run' ? 'run' : 'muat'}</Badge>
        </>}
      />
      <div className="max-w-3xl divide-y">
        <Block title="Risiko">
          <Callout tone={risk === 'tinggi' ? 'warning' : risk === 'sedang' ? 'info' : 'neutral'} icon={risk === 'tinggi' ? TriangleAlert : Info}>
            <div className="flex items-center gap-2">
              <Badge variant={RISK_VARIANT[risk]}>{risk}</Badge>
              <span className="text-t2">{RISK_TEXT[risk]}</span>
            </div>
            <p className="m-0 mt-2 text-xs text-t2" title={gate.reason}>{gateReason(gate.reason)}</p>
          </Callout>
        </Block>

        {gate.drift && (
          <Block title="Perubahan">
            <div className="flex flex-col gap-3">
              {Object.entries(gate.drift).map(([src, d]) => (
                <div key={src} className="overflow-hidden rounded-lg border border-warning/35">
                  <div className="flex items-center gap-2 border-b border-warning/25 bg-warning/[0.06] px-3 py-2">
                    <span className="font-mono text-xs text-t1">{src}</span>
                    <Badge variant="warning" className="ml-auto">{d.status}</Badge>
                  </div>
                  <pre className="m-0 bg-canvas px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-t1">{d.diff.join('\n')}</pre>
                  {d.message && <p className="m-0 border-t px-3 py-2 text-xs text-t2">{d.message}</p>}
                </div>
              ))}
            </div>
          </Block>
        )}

        {gate.outputs && (
          <Block title="Output dengan muat">
            <div className="flex flex-wrap gap-1.5">{gate.outputs.map((o) => <Badge key={o} variant="teal" className="font-mono">{o}</Badge>)}</div>
          </Block>
        )}

        {gate.excluded && (
          <Block title="Kolom yang dibuang">
            <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
              <table className="w-full border-collapse text-body">
                <thead className="bg-raised/50 text-left text-caption tracking-wider text-t3 uppercase">
                  <tr><th className="px-3 py-2 font-semibold">Kolom</th><th className="px-3 py-2 font-semibold">Alasan</th></tr>
                </thead>
                <tbody className="divide-y">
                  {Object.entries(gate.excluded).flatMap(([src, cols]) => Object.entries(cols).map(([c, why]) => (
                    <tr key={`${src}.${c}`}><td className="px-3 py-2 font-mono text-xs">{src}.{c}</td><td className="px-3 py-2 text-t2">{why}</td></tr>
                  )))}
                </tbody>
              </table>
            </div>
          </Block>
        )}

        <Block title="Kalau disetujui">
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {effects.map((s) => (
              <li key={s} className="flex gap-2.5 text-body text-t1">
                <span className="mt-0.5 grid size-4 flex-none place-items-center rounded-full bg-success/15 text-success"><Check className="size-3" /></span>
                {s}
              </li>
            ))}
          </ul>
        </Block>
      </div>
      <ActionBar>
        <Button variant="outline" size="md" asChild>
          <a href={`#/${encodeURIComponent(job.id)}/flow`}><Workflow />Buka Alur</a>
        </Button>
        <span className="flex-1" />
        <Button size="md" onClick={approve} disabled={busy}><Check />{busy ? 'Menyetujui...' : `Setujui ${gate.ref}`}</Button>
      </ActionBar>
    </div>
  )
}

export function QuestionReview({ job, reload, q }: JobCtx & { q: Pending }) {
  const [reply, setReply] = useState('')
  const [busy, act] = useAction()
  const send = (value: string) => {
    if (!value.trim()) return
    act(async () => { await api.answer(job.id, q.id, value); toast('jawaban terkirim'); setReply(''); reload() })
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <Header
        kicker={`ask_human ${q.id}`}
        kickerTone="text-agent"
        title="Pertanyaan agent"
        meta={<>
          <Badge variant="agent">{q.kind}</Badge>
          {q.ref && <Badge variant="neutral" className="font-mono">ref {q.ref}</Badge>}
        </>}
      />
      <div className="flex max-w-2xl flex-col gap-4 px-6 py-5">
        <Callout tone="neutral" icon={CircleHelp}>
          <p className="m-0 text-title leading-relaxed whitespace-pre-wrap text-t1">{q.question}</p>
        </Callout>
        {q.kind === 'confirm' ? (
          <div className="flex gap-2">
            <Button size="md" disabled={busy} onClick={() => send('yes')}><Check />Ya</Button>
            <Button size="md" variant="outline" disabled={busy} onClick={() => send('no')}>Tidak</Button>
          </div>
        ) : q.kind === 'choose' ? (
          <div className="flex flex-wrap gap-2">
            {q.options.map((o) => <Button key={o} size="md" variant="outline" disabled={busy} onClick={() => send(o)}>{o}</Button>)}
          </div>
        ) : (
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); send(reply) }}>
            <textarea
              className="min-h-24 w-full resize-y rounded-md border border-input bg-canvas px-3 py-2 text-body text-t1 outline-none placeholder:text-t3 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"
              rows={4} value={reply} onChange={(e) => setReply(e.target.value)} aria-label="Jawaban" placeholder="Jawaban Anda"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(reply) }}
            />
            <div className="flex items-center gap-3">
              <Button size="md" type="submit" disabled={!reply.trim() || busy}>{busy ? 'Mengirim...' : 'Kirim jawaban'}</Button>
              <span className="text-xs text-t3">Ctrl+Enter untuk kirim</span>
            </div>
          </form>
        )}
        <p className="m-0 text-xs text-t3">Jawaban masuk ke qa_log job dan bisa dicari agent lewat lookup_knowledge.</p>
      </div>
    </div>
  )
}

export function RunReview({ job, gates, reload, reason, by }: JobCtx & { reason: string; by?: string }) {
  const blockers = runBlockers(gates)
  const n = job.run_requests.length
  const [busy, act] = useAction()
  const [runBusy, run] = useRun(job, reload, 'run dimulai')
  const decline = async () => {
    if (!(await confirm({
      title: n > 1 ? `Tolak semua ${n} permintaan run?` : 'Tolak permintaan run ini?',
      description: 'Agent atau folder pantauan perlu meminta lagi kalau Anda berubah pikiran.',
      confirmLabel: n > 1 ? `Tolak ${n}` : 'Tolak',
      tone: 'danger',
    }))) return
    act(async () => { await api.declineRuns(job.id); toast('permintaan run ditolak'); reload() })
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <Header
        kicker={`${by === 'watch' ? 'folder pantauan' : 'agent'} · request_run`}
        kickerTone="text-agent"
        title={`Jalankan spec v${job.spec_version}`}
        meta={n > 1 ? <Badge variant="agent">{n} permintaan</Badge> : undefined}
      />
      <div className="max-w-3xl divide-y">
        <Block title="Alasan"><p className="m-0 text-body text-t1">{reason}</p></Block>
        {blockers.length > 0 && (
          <Block title="Ditahan">
            <Callout tone="warning" icon={TriangleAlert}>
              <p className="m-0 text-t1">Run belum bisa jalan. Setujui dulu:</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {blockers.map((g) => <Badge key={g.checkpoint} variant="warning" className="font-mono">{g.checkpoint}</Badge>)}
              </div>
            </Callout>
          </Block>
        )}
      </div>
      <ActionBar>
        <Button variant="outline" size="md" className="border-error/50 text-error hover:bg-error/10 hover:text-error" onClick={decline} disabled={busy || runBusy}>
          {n > 1 ? `Tolak semua (${n})` : 'Tolak'}
        </Button>
        <span className="flex-1" />
        {blockers.length > 0
          ? <Button variant="blocked" size="md" disabled>Menunggu persetujuan<ArrowRight /></Button>
          : <Button size="md" onClick={run} disabled={busy || runBusy || job.running}><Play />{busy || runBusy ? 'Memulai...' : `Jalankan v${job.spec_version}`}</Button>}
      </ActionBar>
    </div>
  )
}
