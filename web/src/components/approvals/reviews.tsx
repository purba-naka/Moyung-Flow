import { useState } from 'react'
import { api, type Gate, type Pending } from '@/api'
import { fmtNum, fmtTime, riskOf, toast, useAction, useAsync, useRun } from '@/lib'
import { go, runBlockers, type JobCtx } from '@/route'
import { confirm } from '@/confirm'
import { stageFixRequest } from '@/fixRequest'
import { driftLines } from '@/drift'
import { gateReason, requestReason } from '@/gates'
import { summarizeChanges, words } from '@/plainSpec'
import { summaryLevel } from '@/runModel'
import { fmtValue, versionOf } from '@/specChanges'
import { ErrorBox } from '@/ui'
import { RunStatusBadge } from '@/components/runs/RunStatus'
import { Button } from '@/components/ui/button'
import { DecisionCard } from './DecisionCard'
import { Evidence } from './parts'
import { SpecEvidence, loadSpec, useSpecChanges } from './SpecEvidence'
import { BLOCKS_LABEL, EFFECT, RISK, TASK, TITLE } from './model'

const link = (job: string, tab: string) => `#/${encodeURIComponent(job)}/${tab}`

/** Which card is open is up to the page. */
export type Fold = { open: boolean; onOpenChange: (open: boolean) => void }

/** A gate that is answered by looking at what is in the spec version. */
export const isAboutSpec = (g: Gate) => versionOf(g.ref) != null && !g.drift && !g.excluded && g.checkpoint !== 'before_load' && g.checkpoint !== 'after_run'

/** `sameAs` names an earlier decision on the page that already shows the same spec changes. */
export function GateReview({ job, reload, gate, sameAs, ...fold }: JobCtx & Fold & { gate: Gate; sameAs?: string }) {
  const cp = gate.checkpoint
  const ref = gate.ref ?? ''
  const title = TITLE[cp] ?? cp
  const [busy, act] = useAction()
  const to = versionOf(gate.ref)
  const was = versionOf(gate.approval?.ref)
  const about = isAboutSpec(gate) && !sameAs
  const changes = useSpecChanges(job.id, was, about ? to : null)
  const last = job.runs.at(-1)
  // A drift is approved by a hash of the difference; that is for the server, not for people.
  const yes = gate.drift ? 'Terima perubahan' : `Setujui ${ref}`.trim()
  const approve = async () => {
    if (riskOf(cp) === 'tinggi' && !(await confirm({
      title: gate.drift ? 'Terima perubahan struktur sumber ini?' : `Setujui ${title.toLowerCase()} untuk ${gate.ref}?`,
      description: 'Risiko tinggi. Pastikan perubahan di halaman ini sudah Anda periksa.',
      details: EFFECT[cp],
      confirmLabel: yes,
      tone: 'warning',
    }))) return
    act(async () => {
      await api.approve(job.id, cp, ref)
      toast(gate.blocks === 'run' ? `${title} disetujui. Eksekusi dimulai dari Alur, tidak otomatis.` : `${title} disetujui. SQL-nya dibuat di Hasil.`)
      reload()
    })
  }
  const columns = gate.excluded ? Object.values(gate.excluded).reduce((n, c) => n + Object.keys(c).length, 0) : 0
  const summary = sameAs ? `Perubahannya sama dengan “${sameAs}”`
    : about ? (changes.data ? summarizeChanges(changes.data, was != null) : changes.error ? 'Perubahan tidak bisa dibaca' : 'Membaca perubahan…')
    : gate.drift ? `File untuk ${words(Object.keys(gate.drift))} berbeda dari eksekusi terakhir yang berhasil`
    : gate.excluded ? `${columns} kolom angka tidak masuk ke output mana pun`
    : cp === 'before_load' ? (gate.outputs?.length ? `${words(gate.outputs)} akan masuk ke database` : 'Output akan masuk ke database')
    : cp === 'after_run' ? 'Eksekusi terakhir tidak berhasil penuh'
    : gateReason(gate.reason)
  return (
    <DecisionCard
      {...fold}
      title={TASK[cp]?.(ref).replace(' ?', '?') ?? cp}
      summary={summary}
      meta={<span title={gate.reason}>
        Menahan {BLOCKS_LABEL[gate.blocks]} · {gate.approval && was != null ? `v${was} disetujui ${gate.approval.by}, ${fmtTime(gate.approval.at)}` : gateReason(gate.reason)}
      </span>}
      risk={RISK[cp]}
      busy={busy}
      primary={{ label: yes, onClick: () => void approve() }}
      onRequestFix={(note) => { stageFixRequest(job.id, gate.ref, note); go(job.id, 'flow') }}
    >
      {gate.drift && Object.entries(gate.drift).map(([src, d]) => (
        <Evidence key={src} title={`Yang berubah di sumber ${src}`}>
          <ul aria-label={`Perubahan ${src}`} className="m-0 list-none p-0 text-body text-t1">{driftLines(d.diff, d.message).map((l) => <li key={l} className="py-0.5 break-words">{l}</li>)}</ul>
          <details className="mt-1.5 text-body">
            <summary className="cursor-pointer text-t2 hover:text-t1">Teks asli dari mesin</summary>
            <pre className="m-0 mt-1 font-mono text-caption leading-relaxed whitespace-pre-wrap text-t2">{[...d.diff, d.message].filter(Boolean).join('\n')}</pre>
          </details>
        </Evidence>
      ))}
      {cp === 'before_load' && <LoadTargets job={job} gate={gate} version={to} />}
      {cp === 'after_run' && <LastRun job={job} />}
      {gate.excluded && (
        <Evidence title="Kolom yang dibuang">
          <table className="w-full border-collapse text-left text-body">
            <thead className="text-caption text-t2"><tr><th scope="col" className="py-1 pr-4 font-medium">Kolom</th><th scope="col" className="py-1 font-medium">Alasan</th></tr></thead>
            <tbody>
              {Object.entries(gate.excluded).flatMap(([src, cols]) => Object.entries(cols).map(([c, why]) => (
                <tr key={`${src}.${c}`} className="border-t align-top"><td className="py-1.5 pr-4 break-words text-t1">{src}.{c}</td><td className="py-1.5 break-words text-t2">{why}</td></tr>
              )))}
            </tbody>
          </table>
        </Evidence>
      )}
      {about && <SpecEvidence job={job.id} from={was} to={to!} last={last} changes={changes} />}
    </DecisionCard>
  )
}

/** Where each output would go, from the spec, with the rows the last run of this version wrote. */
function LoadTargets({ job, gate, version }: { job: JobCtx['job']; gate: Gate; version: number | null }) {
  const spec = useAsync(async () => (version ? (await loadSpec(job.id, version)).outputs as Record<string, { load?: unknown }> | undefined : undefined), [job.id, version])
  const names = gate.outputs ?? Object.entries(spec.data ?? {}).filter(([, o]) => o?.load).map(([n]) => n)
  const last = job.runs.at(-1)
  return (
    <Evidence title="Yang akan dimuat">
      {!!spec.error && <ErrorBox error={spec.error} onRetry={spec.reload} />}
      <ul className="m-0 list-none p-0 text-body">
        {names.map((n) => {
          const rows = last && last.ref === gate.ref ? last.rows[n] : undefined
          const target = spec.data?.[n]?.load
          return (
            <li key={n} className="py-1">
              <span className="font-bold break-words text-t1">{n}</span>
              <span className="text-t2 tabular-nums"> {rows != null ? `${fmtNum(rows)} baris` : `belum ditulis oleh eksekusi ${gate.ref ?? 'versi ini'}`}</span>
              {target != null && <span className="block break-words text-t2">tujuan: <span className="text-t1">{fmtValue(target)}</span></span>}
            </li>
          )
        })}
      </ul>
    </Evidence>
  )
}

function LastRun({ job }: { job: JobCtx['job'] }) {
  const last = job.runs.at(-1)
  if (!last) return null
  return (
    <Evidence title="Eksekusi terakhir">
      <p className="m-0 text-body text-t1"><RunStatusBadge view={summaryLevel(last)} className="text-body" /> <span className="text-t2 tabular-nums">{last.ref} · {fmtTime(last.at)}</span></p>
      {last.checks_failed.length > 0 && <p className="m-0 mt-1 text-body break-words text-t1">Pemeriksaan gagal: {last.checks_failed.join(', ')}</p>}
      {last.blocked.length > 0 && <p className="m-0 mt-1 text-body break-words text-t1">Tidak ditulis: {last.blocked.join(', ')}</p>}
      <a className="tap mt-1 inline-flex items-center text-body font-medium" href={link(job.id, 'runs')}>Lihat di Eksekusi</a>
    </Evidence>
  )
}

export function QuestionReview({ job, reload, q, ...fold }: JobCtx & Fold & { q: Pending }) {
  const [reply, setReply] = useState('')
  const [busy, act] = useAction()
  const send = (value: string) => {
    if (!value.trim()) return
    act(async () => { await api.answer(job.id, q.id, value); toast('jawaban terkirim'); setReply(''); reload() })
  }
  return (
    <DecisionCard {...fold} title={q.question} summary={`Pertanyaan dari agent${q.ref ? ` · ${q.ref}` : ''}`} meta="Jawaban disimpan di Pengetahuan, jadi agent tidak bertanya lagi.">
      <div className="px-4 pb-4 sm:px-5">
        {q.kind === 'confirm' ? (
          <div className="flex gap-2">
            <Button size="md" disabled={busy} onClick={() => send('yes')}>Ya</Button>
            <Button size="md" variant="outline" disabled={busy} onClick={() => send('no')}>Tidak</Button>
          </div>
        ) : q.kind === 'choose' ? (
          <div className="flex flex-wrap gap-2">
            {q.options.map((o) => <Button key={o} size="md" variant="outline" disabled={busy} onClick={() => send(o)}>{o}</Button>)}
          </div>
        ) : (
          <form className="flex max-w-2xl flex-col gap-2" onSubmit={(e) => { e.preventDefault(); send(reply) }}>
            <textarea
              className="min-h-20 w-full resize-y rounded-md border border-input bg-canvas px-3 py-2 text-body text-t1 outline-none placeholder:text-t3 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"
              rows={3} value={reply} onChange={(e) => setReply(e.target.value)} aria-label="Jawaban" placeholder="Jawaban Anda"
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(reply) }}
            />
            <div className="flex items-center gap-3">
              <Button size="md" type="submit" disabled={!reply.trim() || busy}>{busy ? 'Mengirim...' : 'Kirim jawaban'}</Button>
              <span className="text-caption text-t3">Ctrl+Enter untuk kirim</span>
            </div>
          </form>
        )}
      </div>
    </DecisionCard>
  )
}

const from = (by?: string) => (by === 'watch' ? 'folder pantauan' : 'agent')

/** All waiting run requests are one decision: one run answers them, and declining drops them together. */
export function RunReview({ job, gates, reload, ...fold }: JobCtx & Fold) {
  const blockers = runBlockers(gates)
  const requests = job.run_requests
  const n = requests.length
  const last = job.runs.at(-1)
  const [busy, act] = useAction()
  const [runBusy, run] = useRun(job, reload, 'eksekusi dimulai')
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
    <DecisionCard
      {...fold}
      title={`Jalankan v${job.spec_version}?`}
      summary={blockers.length ? `Menunggu ${blockers.length} persetujuan lain di halaman ini` : n > 1 ? `${n} permintaan eksekusi` : `Diminta ${from(requests[0]?.by)}`}
      meta={last ? `Terakhir dijalankan: ${last.ref ?? '-'}, ${fmtTime(last.at)}` : 'Belum pernah dijalankan'}
      busy={busy || runBusy}
      primary={{ label: `Jalankan v${job.spec_version}`, onClick: run, disabled: blockers.length > 0 || job.running }}
    >
      <Evidence title="Alasan">
        <ul className="m-0 list-none p-0 text-body">
          {requests.map((r, i) => <li key={i} className="py-0.5 break-words text-t1">{requestReason(r.reason)} <span className="text-t3">dari {from(r.by)}</span></li>)}
        </ul>
        {blockers.length > 0 && <p className="m-0 mt-2 text-body text-t1">Setujui dulu: {words(blockers.map((g) => TITLE[g.checkpoint] ?? g.checkpoint))}.</p>}
        <Button variant="outline" size="md" className="mt-3" onClick={decline} disabled={busy || runBusy}>{n > 1 ? `Tolak semua (${n})` : 'Tolak'}</Button>
      </Evidence>
    </DecisionCard>
  )
}
