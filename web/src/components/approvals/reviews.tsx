import { useState } from 'react'
import { ArrowRight, Check, CircleHelp, Info, Play, TriangleAlert, Workflow } from 'lucide-react'
import { api, type Gate, type Pending } from '@/api'
import { riskOf, toast, useAction, useRun } from '@/lib'
import { runBlockers, type JobCtx } from '@/route'
import { confirm } from '@/confirm'
import { gateReason } from '@/gates'
import { KindMark } from '@/components/FlowNode/KindMark'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ActionBar, Block, Callout, Header } from './parts'
import { BLOCKS_LABEL, EFFECT, NOT_DONE, RISK_LABEL, RISK_TEXT, RISK_VARIANT, TITLE, WHY, type Risk } from './model'

export function GateReview({ job, reload, gate }: JobCtx & { gate: Gate }) {
  const cp = gate.checkpoint
  const risk = riskOf(cp) as Risk
  const effects = EFFECT[cp] ?? ['Langkah yang ditahan checkpoint ini boleh lanjut.']
  const title = TITLE[cp] ?? cp
  const [busy, act] = useAction()
  const approve = async () => {
    if (risk === 'tinggi' && !(await confirm({
      title: `Setujui ${title.toLowerCase()} untuk ${gate.ref}?`,
      description: 'Risiko tinggi. Pastikan perubahan di halaman ini sudah Anda periksa.',
      details: effects,
      confirmLabel: `Setujui ${gate.ref}`,
      tone: 'warning',
    }))) return
    act(async () => {
      await api.approve(job.id, cp, gate.ref ?? '')
      toast(`${title} disetujui untuk ${gate.ref}`)
      reload()
    })
  }
  const drift = gate.drift ? Object.keys(gate.drift) : []
  const excluded = gate.excluded ? Object.values(gate.excluded).reduce((n, c) => n + Object.keys(c).length, 0) : 0
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <Header
        kicker={`Keputusan · menahan ${BLOCKS_LABEL[gate.blocks]}`}
        kickerTone="text-warning"
        title={title}
        meta={<>
          <span className="text-caption text-t2">versi {gate.ref}</span>
          <Badge variant={RISK_VARIANT[risk]} dot>Risiko {RISK_LABEL[risk].toLowerCase()}</Badge>
        </>}
      />
      <div className="max-w-3xl divide-y">
        <Block title="Mengapa diperlukan">
          <p className="m-0 text-body text-t1">{WHY[cp] ?? 'Checkpoint ini menahan langkah berikutnya sampai disetujui.'}</p>
          {gate.reason && <p className="m-0 mt-1.5 text-caption text-t2" title={gate.reason}>{gateReason(gate.reason)}</p>}
        </Block>

        <Block title="Cakupan">
          <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-body">
            <dt className="text-t3">Proyek</dt><dd className="m-0 text-t1">{job.title || job.id}</dd>
            <dt className="text-t3">Versi</dt><dd className="m-0 font-mono text-t1">{gate.ref ?? '-'}</dd>
            <dt className="text-t3">Menahan</dt><dd className="m-0 text-t1">{gate.blocks === 'run' ? 'Eksekusi pipeline' : 'Pembuatan rencana pemuatan'}</dd>
            <dt className="text-t3">Data terdampak</dt>
            <dd className="m-0 text-t1">
              {drift.length ? <>Sumber {drift.map((d) => <code key={d} className="mr-1 font-mono">{d}</code>)}</>
                : gate.outputs?.length ? <>Output {gate.outputs.map((o) => <code key={o} className="mr-1 font-mono">{o}</code>)}</>
                : excluded ? `${excluded} kolom (rincian di bawah)`
                : <span className="text-t2">Tidak disebut per dataset; keputusan berlaku untuk seluruh versi ini.</span>}
            </dd>
          </dl>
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
            <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-1.5 p-0">{gate.outputs.map((o) => <li key={o} className="inline-flex items-center gap-2 font-mono text-xs text-t1"><KindMark category="output" />{o}</li>)}</ul>
          </Block>
        )}

        {gate.excluded && (
          <Block title="Kolom yang dibuang">
            <div className="overflow-hidden rounded-panel border bg-surface">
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

        <Block title="Risiko">
          <Callout tone={risk === 'tinggi' ? 'warning' : risk === 'sedang' ? 'info' : 'neutral'} icon={risk === 'tinggi' ? TriangleAlert : Info}>
            <div className="flex items-center gap-2">
              <Badge variant={RISK_VARIANT[risk]}>{RISK_LABEL[risk]}</Badge>
              <span className="text-t2">{RISK_TEXT[risk]}</span>
            </div>
          </Callout>
        </Block>

        <details className="group px-6 py-4">
          <summary className="cursor-pointer text-caption font-semibold tracking-wider text-t3 uppercase hover:text-t2">Detail teknis</summary>
          <dl className="m-0 mt-2.5 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 font-mono text-caption">
            <dt className="text-t3">checkpoint</dt><dd className="m-0 text-t1">{cp}</dd>
            <dt className="text-t3">ref</dt><dd className="m-0 text-t1">{gate.ref ?? '-'}</dd>
            <dt className="text-t3">mode</dt><dd className="m-0 text-t1">{gate.mode}</dd>
            <dt className="text-t3">blocks</dt><dd className="m-0 text-t1">{gate.blocks}</dd>
            {gate.reason && <><dt className="text-t3">reason</dt><dd className="m-0 break-words whitespace-pre-wrap text-t2">{gate.reason}</dd></>}
          </dl>
        </details>
      </div>
      <ActionBar>
        <Button variant="outline" size="md" asChild>
          <a href={`#/${encodeURIComponent(job.id)}/flow`}><Workflow />Buka Alur</a>
        </Button>
        <span className="order-first flex min-w-0 basis-full items-center gap-1.5 text-caption text-t2 sm:order-none sm:flex-1 sm:basis-auto"><Info className="size-3.5 flex-none text-t3" aria-hidden />{NOT_DONE[gate.blocks]}</span>
        <span className="flex-1 sm:hidden" />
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
        kicker={<span title={`ask_human ${q.id}`}>Pertanyaan dari agent</span>}
        kickerTone="text-agent"
        title="Pertanyaan agent"
        meta={<>
          <Badge variant="agent">{q.kind}</Badge>
          {q.ref && <span className="font-mono text-caption text-t2">ref {q.ref}</span>}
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
      title: n > 1 ? `Tolak semua ${n} permintaan eksekusi?` : 'Tolak permintaan eksekusi ini?',
      description: 'Agent atau folder pantauan perlu meminta lagi kalau Anda berubah pikiran.',
      confirmLabel: n > 1 ? `Tolak ${n}` : 'Tolak',
      tone: 'danger',
    }))) return
    act(async () => { await api.declineRuns(job.id); toast('permintaan eksekusi ditolak'); reload() })
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto">
      <Header
        kicker={<span title="request_run">Permintaan eksekusi dari {by === 'watch' ? 'folder pantauan' : 'agent'}</span>}
        kickerTone="text-agent"
        title={`Jalankan spesifikasi v${job.spec_version}`}
        meta={n > 1 ? <Badge variant="agent">{n} permintaan</Badge> : undefined}
      />
      <div className="max-w-3xl divide-y">
        <Block title="Alasan"><p className="m-0 text-body text-t1">{reason}</p></Block>
        {blockers.length > 0 && (
          <Block title="Ditahan">
            <Callout tone="warning" icon={TriangleAlert}>
              <p className="m-0 text-t1">Eksekusi belum bisa dimulai. Setujui dulu:</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {blockers.map((g) => <Badge key={g.checkpoint} variant="warning" title={g.checkpoint}>{TITLE[g.checkpoint] ?? g.checkpoint}</Badge>)}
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
