import {
  ArrowRight, Check, CheckCircle2, CircleHelp, Inbox, Info, Play, ShieldAlert, TriangleAlert, Workflow, type LucideIcon,
} from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { api, type Gate, type Pending } from '../api'
import { fmtTime, riskOf, toast, useAction } from '../lib'
import { runBlockers, type JobCtx } from '../route'
import { confirm } from '@/confirm'
import { gateReason } from '@/gates'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'

type Item =
  | { type: 'gate'; key: string; gate: Gate }
  | { type: 'question'; key: string; q: Pending }
  | { type: 'run'; key: string; reason: string; by?: string }

type Risk = 'tinggi' | 'sedang' | 'info'

const TITLE: Record<string, string> = {
  after_propose_datasets: 'Dataset usulan perlu disetujui',
  after_spec: 'Spec perlu disetujui',
  on_rebind_drift: 'Sumber berubah bentuk',
  after_run: 'Run terakhir tidak ok',
  before_load: 'Muat ke warehouse perlu disetujui',
  accept_exclusions: 'Kolom yang sengaja dibuang perlu disetujui',
}

const EFFECT: Record<string, string[]> = {
  after_propose_datasets: ['Run boleh jalan untuk dataset yang sudah dipilih.'],
  after_spec: ['Spec versi ini boleh dijalankan.', 'Setiap simpan spec berikutnya butuh persetujuan baru.'],
  on_rebind_drift: [
    'Run berikutnya boleh jalan pada bentuk file baru ini.',
    'Setelah run itu berhasil, bentuk ini menjadi baseline yang baru.',
    'Spec tidak berubah. Kalau step merujuk kolom lama, validasi akan menolaknya.',
  ],
  after_run: ['Output yang sudah ditulis boleh dipakai dan dimuat walau run tidak ok.'],
  before_load: ['plan_load boleh membuat rencana SQL untuk output ini.', 'Library tidak menjalankan SQL; host yang menjalankan lalu mencatat hasilnya.'],
  accept_exclusions: ['Kolom di bawah boleh tidak masuk output mana pun.'],
}

const RISK_TEXT: Record<Risk, string> = {
  tinggi: 'Mengubah data atau baseline di luar spec. Periksa perubahan di bawah sebelum menyetujui.',
  sedang: 'Mengizinkan langkah berikutnya untuk versi ini saja.',
  info: 'Hanya informasi; tidak mengubah data.',
}
const RISK_VARIANT = { tinggi: 'warning', sedang: 'info', info: 'neutral' } as const

const riskOfItem = (it: Item): Risk => (it.type === 'gate' ? (riskOf(it.gate.checkpoint) as Risk) : it.type === 'run' ? 'sedang' : 'info')

const TYPE_META: Record<Item['type'], { icon: LucideIcon; label: string; tone: string }> = {
  gate: { icon: ShieldAlert, label: 'Gate', tone: 'text-warning bg-warning/10' },
  question: { icon: CircleHelp, label: 'Pertanyaan agent', tone: 'text-agent bg-agent/10' },
  run: { icon: Play, label: 'Permintaan run', tone: 'text-agent bg-agent/10' },
}

export function ApprovalsPage({ job, gates, reload }: JobCtx) {
  const items: Item[] = [
    ...gates.filter((g) => g.blocking).map((g) => ({ type: 'gate' as const, key: `g:${g.checkpoint}`, gate: g })),
    ...job.pending.map((q) => ({ type: 'question' as const, key: `q:${q.id}`, q })),
    ...job.run_requests.map((r, i) => ({ type: 'run' as const, key: `r:${i}`, reason: r.reason, by: r.by })),
  ]
  const [sel, setSel] = useState<string | null>(null)
  const current = items.find((i) => i.key === sel) ?? items[0]
  const history = Object.entries(job.approvals).sort((a, b) => b[1].at.localeCompare(a[1].at))

  return (
    <>
      <aside className="flex w-[360px] flex-none flex-col overflow-auto border-r bg-surface">
        <div className="flex items-center gap-2 px-4 pt-4 pb-2">
          <h2 className="text-[15px] font-semibold">Menunggu keputusan</h2>
          <Badge variant={items.length ? 'warning' : 'neutral'} className="font-mono">{items.length}</Badge>
        </div>
        <div className="flex flex-col gap-1 px-2 pb-3" role="listbox" aria-label="Item yang menunggu">
          {items.length === 0 && <p className="px-2 py-3 text-xs text-t3">Tidak ada yang menunggu.</p>}
          {items.map((it) => {
            const meta = TYPE_META[it.type]
            const risk = riskOfItem(it)
            const on = current?.key === it.key
            const Icon = meta.icon
            return (
              <button
                key={it.key}
                role="option"
                aria-selected={on}
                onClick={() => setSel(it.key)}
                className={cn(
                  'group flex w-full cursor-pointer gap-3 rounded-md border border-transparent p-2.5 text-left transition-colors',
                  on ? 'border-border bg-raised' : 'hover:bg-raised/60',
                )}
              >
                <span className={cn('mt-0.5 grid size-7 flex-none place-items-center rounded-md', meta.tone)}><Icon className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-mono text-[11px] text-t3">
                      {it.type === 'gate' ? it.gate.checkpoint : it.type === 'question' ? `ask_human ${it.q.id}` : 'request_run'}
                    </span>
                    <Badge variant={RISK_VARIANT[risk]} className="ml-auto h-[18px] px-1.5 text-[10.5px]">{risk}</Badge>
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug font-medium text-t1">
                    {it.type === 'gate' ? TITLE[it.gate.checkpoint] ?? it.gate.checkpoint : it.type === 'question' ? it.q.question : it.reason}
                  </span>
                  {it.type === 'gate' && (
                    <span className="mt-1 block font-mono text-[11px] text-t3">ref {it.gate.ref} · menahan {it.gate.blocks === 'run' ? 'run' : 'muat'}</span>
                  )}
                </span>
              </button>
            )
          })}
        </div>

        <div className="mt-auto border-t px-4 py-3">
          <h3 className="mb-2 text-[11px] font-semibold tracking-wider text-t3 uppercase">Keputusan sebelumnya</h3>
          {history.length === 0 && <p className="text-xs text-t3">Belum ada.</p>}
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {history.map(([cp, a]) => (
              <li key={cp} className="flex gap-2">
                <CheckCircle2 className="mt-0.5 size-3.5 text-success" />
                <span className="min-w-0">
                  <span className="block truncate font-mono text-xs text-t1">{cp}</span>
                  <span className="block font-mono text-[11px] text-t3">{a.ref ?? '-'} · {a.by} · {fmtTime(a.at)}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col">
        {!current ? (
          <div className="grid flex-1 place-items-center p-8">
            <div className="flex max-w-sm flex-col items-center gap-2 text-center">
              <span className="mb-2 grid size-11 place-items-center rounded-xl border bg-raised text-t3"><Inbox className="size-5" /></span>
              <h1 className="text-[15px] font-semibold">Tidak ada yang menunggu</h1>
              <p className="m-0 text-xs text-t3">Gate dari moyung, pertanyaan agent, dan permintaan run akan muncul di sini.</p>
            </div>
          </div>
        ) : current.type === 'gate' ? <GateReview key={current.key} job={job} gates={gates} reload={reload} gate={current.gate} />
          : current.type === 'question' ? <QuestionReview key={current.key} job={job} gates={gates} reload={reload} q={current.q} />
          : <RunReview key={current.key} job={job} gates={gates} reload={reload} reason={current.reason} by={current.by} />}
      </section>
    </>
  )
}

/* ---------- building blocks ---------- */

function Header({ kicker, kickerTone, title, meta }: { kicker: ReactNode; kickerTone: string; title: ReactNode; meta?: ReactNode }) {
  return (
    <header className="border-b px-6 pt-5 pb-4">
      <div className={cn('font-mono text-xs', kickerTone)}>{kicker}</div>
      <h1 className="mt-1 text-xl leading-tight font-semibold text-t1">{title}</h1>
      {meta && <div className="mt-2 flex flex-wrap items-center gap-1.5">{meta}</div>}
    </header>
  )
}

function Block({ title, children, className }: { title: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn('px-6 py-4', className)}>
      <h2 className="mb-2.5 text-[11px] font-semibold tracking-wider text-t3 uppercase">{title}</h2>
      {children}
    </section>
  )
}

function Callout({ tone, icon: Icon, children }: { tone: 'warning' | 'info' | 'neutral' | 'error'; icon: LucideIcon; children: ReactNode }) {
  const cls = {
    warning: 'border-warning/35 bg-warning/[0.06] [&>svg]:text-warning',
    info: 'border-link/30 bg-link/[0.06] [&>svg]:text-link',
    neutral: 'border-border bg-raised/50 [&>svg]:text-t3',
    error: 'border-error/35 bg-error/[0.06] [&>svg]:text-error',
  }[tone]
  return (
    <div className={cn('flex gap-3 rounded-lg border p-3 text-[13px]', cls)}>
      <Icon className="mt-0.5 size-4 flex-none" />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

function ActionBar({ children }: { children: ReactNode }) {
  return <footer className="sticky bottom-0 mt-auto flex items-center gap-2 border-t bg-canvas/95 px-6 py-3 backdrop-blur">{children}</footer>
}

/* ---------- reviews ---------- */

function GateReview({ job, reload, gate }: JobCtx & { gate: Gate }) {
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
            <div className="overflow-hidden rounded-lg border">
              <table className="w-full border-collapse text-[13px]">
                <thead className="bg-raised/50 text-left text-[11px] tracking-wider text-t3 uppercase">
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
              <li key={s} className="flex gap-2.5 text-[13px] text-t1">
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

function QuestionReview({ job, reload, q }: JobCtx & { q: Pending }) {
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
          <p className="m-0 text-[14px] leading-relaxed whitespace-pre-wrap text-t1">{q.question}</p>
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
              className="min-h-24 w-full resize-y rounded-md border border-input bg-canvas px-3 py-2 text-[13px] text-t1 outline-none placeholder:text-t3 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"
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

function RunReview({ job, gates, reload, reason, by }: JobCtx & { reason: string; by?: string }) {
  const blockers = runBlockers(gates)
  const n = job.run_requests.length
  const [busy, act] = useAction()
  const run = () => act(async () => { await api.run(job.id); toast('run dimulai'); reload() })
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
        <Block title="Alasan"><p className="m-0 text-[13px] text-t1">{reason}</p></Block>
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
        <Button variant="outline" size="md" className="border-error/50 text-error hover:bg-error/10 hover:text-error" onClick={decline} disabled={busy}>
          {n > 1 ? `Tolak semua (${n})` : 'Tolak'}
        </Button>
        <span className="flex-1" />
        {blockers.length > 0
          ? <Button variant="blocked" size="md" disabled>Menunggu persetujuan<ArrowRight /></Button>
          : <Button size="md" onClick={run} disabled={busy || job.running}><Play />{busy ? 'Memulai...' : `Jalankan v${job.spec_version}`}</Button>}
      </ActionBar>
    </div>
  )
}
