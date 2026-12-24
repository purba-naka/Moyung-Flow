import { ListPlus, Table2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { api, type Gate, type Pending } from '@/api'
import { fmtNum, fmtTime, riskOf, toast, useAction, useAsync, useRun } from '@/lib'
import { runBlockers, type JobCtx } from '@/route'
import { confirm } from '@/confirm'
import { stageFixRequest } from '@/fixRequest'
import { driftLines } from '@/drift'
import { gateReason, requestReason } from '@/gates'
import { summarizeChanges, words } from '@/plainSpec'
import { summaryLevel } from '@/runModel'
import { effect, type Target } from '@/sendModel'
import { versionOf } from '@/specChanges'
import { ErrorBox } from '@/ui'
import { RunStatusBadge } from '@/components/runs/RunStatus'
import { Button } from '@/components/ui/button'
import { Decision } from './Decision'
import { Evidence } from './parts'
import { resultTables } from './ResultRows'
import { SpecEvidence, loadSpec, useSpecChanges } from './SpecEvidence'
import { EFFECT, isAboutSpec, isOnlySpecGate, RISK, subjectOf, TASK, TITLE } from './model'

const link = (job: string, tab: string) => `#/${encodeURIComponent(job)}/${tab}`

/** How closely someone wants to look is up to the panel, which remembers it. */
export type Detail = { detail: boolean; onDetail: (on: boolean) => void }

const Tool = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) =>
  <Button variant="ghost" size="md" className="text-t2 aria-pressed:bg-accent aria-pressed:text-t1" aria-pressed={on} onClick={onClick}>{children}</Button>

/** In the panel on Alur: a change shows its node on the canvas, and the co-pilot is right there. */
export type Pane = { onOpen: (nodeId: string) => void; onFix: () => void }
/** `sameAs` names an earlier decision on the page that already shows the same spec changes. */
export function GateReview({ job, gates, reload, gate, sameAs, detail, onDetail, onPane }: JobCtx & Detail & { gate: Gate; sameAs?: string; onPane: Pane }) {
  const cp = gate.checkpoint
  const ref = gate.ref ?? ''
  const alone = isOnlySpecGate(gate, gates)
  const title = TITLE[cp] ?? cp
  const [busy, act] = useAction()
  const [starting, run] = useRun(job, reload, '')
  const to = versionOf(gate.ref)
  const was = versionOf(gate.approval?.ref)
  const about = isAboutSpec(gate) && !sameAs
  const changes = useSpecChanges(job.id, was, about ? to : null)
  const [rows, setRows] = useState(false)
  // A drift is approved by a hash of the difference; that is for the server, not for people.
  const yes = gate.drift ? 'Terima perubahan' : `Setujui ${ref}`.trim()
  /** Nothing else holds the run: approving and running are one answer. */
  const last = isAboutSpec(gate) && gate.blocks === 'run' && runBlockers(gates).length === 1 && !job.pending.length && !job.running
  const approve = async (thenRun = false) => {
    if (riskOf(cp) === 'tinggi' && !(await confirm({
      title: gate.drift ? 'Terima perubahan struktur sumber ini?' : `Setujui ${title.toLowerCase()} untuk ${gate.ref}?`,
      description: 'Risiko tinggi. Pastikan perubahan di halaman ini sudah Anda periksa.',
      details: EFFECT[cp],
      confirmLabel: yes,
      tone: 'warning',
    }))) return
    const done = await act(async () => {
      await api.approve(job.id, cp, ref)
      if (!thenRun) toast(gate.blocks === 'run' ? `${title} disetujui. Eksekusi dimulai dari Alur, tidak otomatis.` : `${title} disetujui. Pengirimannya dimulai dari Hasil, tidak otomatis.`)
      reload()
    })
    if (done && thenRun) await run()
  }
  const columns = gate.excluded ? Object.values(gate.excluded).reduce((n, c) => n + Object.keys(c).length, 0) : 0
  const summary = sameAs ? `Perubahannya sama dengan “${sameAs}”`
    : about ? (changes.data ? summarizeChanges(changes.data, was != null) : changes.error ? 'Perubahan tidak bisa dibaca' : 'Membaca perubahan…')
    : gate.drift ? `File untuk ${words(Object.keys(gate.drift))} berbeda dari eksekusi terakhir yang berhasil`
    : gate.excluded ? `${columns} kolom angka tidak masuk ke output mana pun`
    : cp === 'before_load' ? (gate.outputs?.length ? `${words(gate.outputs)} akan masuk ke database` : 'Output akan masuk ke database')
    : cp === 'after_run' ? 'Eksekusi terakhir tidak berhasil penuh'
    : gateReason(gate.reason)
  // A reason this app has no words for is shown as it came.
  const odd = gateReason(gate.reason) === gate.reason && gate.reason !== summary ? gate.reason : ''
  const what = about ? (was != null ? `Perubahan sejak v${was}` : 'Versi pertama') : cp === 'before_load' ? '' : summary
  const sources = Object.entries(gate.drift ?? {})
  return (
    <Decision
      title={(alone ? TASK.after_spec : TASK[cp])?.(ref).replace(' ?', '?') ?? cp}
      about={[what || summary, odd].filter(Boolean).map((t) => String(t).replace(/\.$/, '')).join('. ') + '.'}
      risk={RISK[cp]}
      busy={busy || starting}
      primary={last ? { label: `Setujui dan jalankan ${ref}`, onClick: () => void approve(true) } : { label: yes, onClick: () => void approve() }}
      secondary={last ? { label: 'Setujui saja', onClick: () => void approve() } : undefined}
      onRequestFix={(note) => { stageFixRequest(job.id, gate.ref, note); onPane.onFix() }}
      tools={(about || gate.drift) && <>
        {about && resultTables(changes.data ?? []).length > 0 && <Tool on={rows} onClick={() => setRows(!rows)}><Table2 />Lihat hasilnya</Tool>}
        <Tool on={detail} onClick={() => onDetail(!detail)}><ListPlus />Rincian</Tool>
      </>}
    >
      {sources.map(([src, d]) => (
        <Evidence key={src} quiet={sources.length === 1 && !gate.excluded} title={`Yang berubah di sumber ${src}`}>
          <ul aria-label={`Perubahan ${src}`} className="m-0 list-none p-0 text-body text-t1">{driftLines(d.diff, d.message).map((l) => <li key={l} className="py-0.5 break-words">{l}</li>)}</ul>
          {detail && <pre aria-label="Teks asli dari mesin" className="page-in m-0 mt-2 font-mono text-caption leading-relaxed whitespace-pre-wrap text-t3">{[...d.diff, d.message].filter(Boolean).join('\n')}</pre>}
        </Evidence>
      ))}
      {cp === 'before_load' && <LoadTargets job={job} gate={gate} version={to} />}
      {cp === 'after_run' && <LastRun job={job} />}
      {gate.excluded && (
        <Evidence quiet={!gate.drift} title="Kolom yang dibuang">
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
      {about && <SpecEvidence job={job.id} from={was} to={to!} changes={changes} detail={detail} rows={rows} onOpen={onPane.onOpen} />}
      {about && detail && gate.approval && was != null && <p className="m-0 px-4 pb-4 text-caption text-t3">v{was} disetujui {gate.approval.by}, {fmtTime(gate.approval.at)}</p>}
    </Decision>
  )
}

/** Where each output would go, from the spec, with the rows the last run of this version wrote. */
function LoadTargets({ job, gate, version }: { job: JobCtx['job']; gate: Gate; version: number | null }) {
  const spec = useAsync(async () => (version ? (await loadSpec(job.id, version)).outputs as Record<string, { load?: Target }> | undefined : undefined), [job.id, version])
  const names = gate.outputs ?? Object.entries(spec.data ?? {}).filter(([, o]) => o?.load).map(([n]) => n)
  const last = job.runs.at(-1)
  return (
    <Evidence quiet title="Yang akan dimuat">
      {!!spec.error && <ErrorBox error={spec.error} onRetry={spec.reload} />}
      <ul className="m-0 list-none p-0 text-body">
        {names.map((n) => {
          const rows = last && last.ref === gate.ref ? last.rows[n] : undefined
          const target = spec.data?.[n]?.load
          return (
            <li key={n} className="py-1">
              <span className="font-medium break-words text-t1">{n}</span>
              <span className="block break-words text-t2">{rows == null ? `Belum ditulis oleh eksekusi ${gate.ref ?? 'versi ini'}${target ? `, tujuannya tabel ${target.table}` : ''}.` : target ? effect(target, fmtNum(rows)) : `${fmtNum(rows)} baris`}</span>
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
    <Evidence quiet title="Eksekusi terakhir">
      <p className="m-0 text-body text-t1"><RunStatusBadge view={summaryLevel(last)} className="text-body" /> <span className="text-t2 tabular-nums">{last.ref} · {fmtTime(last.at)}</span></p>
      {last.checks_failed.length > 0 && <p className="m-0 mt-1 text-body break-words text-t1">Pemeriksaan gagal: {last.checks_failed.join(', ')}</p>}
      {last.blocked.length > 0 && <p className="m-0 mt-1 text-body break-words text-t1">Tidak ditulis: {last.blocked.join(', ')}</p>}
      <a className="tap mt-1 inline-flex items-center text-body font-medium" href={link(job.id, 'runs')}>Lihat di Eksekusi</a>
    </Evidence>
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
    <Decision title={q.question} about={`Pertanyaan agent${q.ref ? ` tentang ${q.ref}` : ''}. Jawabannya disimpan di Pengetahuan.`}>
      <div className="px-4 pb-4">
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
    </Decision>
  )
}

const from = (by?: string) => (by === 'watch' ? 'folder pantauan' : 'agent')

/** All waiting run requests are one decision: one run answers them, and declining drops them together. */
export function RunReview({ job, gates, reload }: JobCtx) {
  const blockers = runBlockers(gates)
  const requests = job.run_requests
  const n = requests.length
  const [busy, act] = useAction()
  const [runBusy, run] = useRun(job, reload, '')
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
    <Decision
      title={`Jalankan v${job.spec_version}?`}
      about={blockers.length ? `Setujui dulu: ${words(blockers.map((g) => subjectOf(g, gates).toLowerCase()))}` : n > 1 ? `${n} permintaan eksekusi` : `Diminta ${from(requests[0]?.by)}`}
      busy={busy || runBusy}
      primary={{ label: `Jalankan v${job.spec_version}`, onClick: run, disabled: blockers.length > 0 || job.running }}
      secondary={{ label: n > 1 ? `Tolak semua (${n})` : 'Tolak', onClick: () => void decline() }}
    >
      <Evidence quiet title="Alasan">
        <ul className="m-0 list-none p-0 text-body">
          {requests.map((r, i) => <li key={i} className="py-0.5 break-words text-t1">{requestReason(r.reason)}{(n > 1 || blockers.length > 0) && <span className="text-t3"> dari {from(r.by)}</span>}</li>)}
        </ul>
      </Evidence>
    </Decision>
  )
}
