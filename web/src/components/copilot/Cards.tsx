import { CheckCircle2, CircleAlert, CircleX, Clock, FileDiff, Lock, Play, RotateCw } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import { OVERLINE } from '../../uiStyle'
import { api, type Proposal, type RunReport, type RunRequest } from '../../api'
import { COPILOT_TEXT as T } from '../../labels'
import { fmtTime, toast, toastError } from '../../lib'
import { go, runBlockers, type JobCtx } from '../../route'
import { reportLevel, summaryLevel } from '../../runModel'
import { RunStatusBadge } from '../runs/RunStatus'
import { changeDiff, runForRequest, specApproval, validationProblems } from './model'

const BOX = 'w-full rounded-lg border bg-canvas text-body'

function CardHead({ icon: Icon, title, right, tone }: { icon: typeof FileDiff; title: string; right?: ReactNode; tone?: 'ok' | 'warn' | 'error' }) {
  return (
    <div className="flex items-center gap-2 border-b px-3 py-2">
      <Icon className={cn('size-3.5 flex-none', tone === 'ok' ? 'text-success' : tone === 'error' ? 'text-error' : tone === 'warn' ? 'text-warning' : 'text-t2')} aria-hidden />
      <h3 className={cn(OVERLINE, 'flex-1 text-t2')}>{title}</h3>
      {right}
    </div>
  )
}

/* ---------------- validation ---------------- */

export function ValidationCard({ ok, text, onNode }: { ok: boolean; text: string; onNode: (id: string) => void }) {
  const problems = validationProblems(text)
  return (
    <section className={BOX} aria-label={T.validationTitle}>
      {ok ? (
        <div className="px-3 py-2 font-medium text-success">✓ {T.validationOk}</div>
      ) : (
        <>
          <CardHead icon={CircleAlert} title={`${T.validationTitle} · ${problems.length || 1} masalah`} tone="error" />
          <ul className="m-0 flex list-none flex-col p-0">
            {problems.length === 0 && <li className="px-3 py-2 text-error">{text.split('\n')[0]}</li>}
            {problems.map((p) => (
              <li key={p.where} className="border-t border-border/60 first:border-t-0">
                <button
                  type="button"
                  onClick={() => p.nodeId && onNode(p.nodeId)}
                  className="flex w-full cursor-pointer flex-col gap-0.5 border-0 bg-transparent px-3 py-2 text-left hover:bg-raised/60"
                  aria-label={`Buka node ${p.where}`}
                >
                  <code className="w-fit rounded bg-raised px-1.5 py-0.5 font-mono text-caption text-t2">{p.where}</code>
                  <span className="text-error">{p.message}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/* ---------------- proposal ---------------- */

const STATUS_TONE: Record<Proposal['status'], string> = {
  pending: 'border-warning/40 bg-warning/10 text-warning',
  applied: 'border-success/40 bg-success/10 text-success',
  rejected: 'border-border bg-raised text-t2',
  stale: 'border-border bg-raised text-t2',
}

/**
 * What the co-pilot wants to change, node by node, with the validation of the result. The saved
 * spec is not touched until Terapkan; Tolak drops the proposal.
 */
export function ProposalCard({ p, ctx, onNode, onDone }: { p: Proposal; ctx: JobCtx; onNode: (id: string) => void; onDone: () => void }) {
  const { job, gates, reload } = ctx
  const [busy, setBusy] = useState<'apply' | 'reject' | null>(null)
  const [failed, setFailed] = useState<string | null>(null)
  const act = async (kind: 'apply' | 'reject') => {
    setBusy(kind)
    setFailed(null)
    try {
      if (kind === 'apply') {
        const r = await api.applyProposal(job.id, p.id)
        toast(T.appliedAs(r.version))
      } else {
        await api.rejectProposal(job.id, p.id)
      }
      reload()
    } catch (e) {
      setFailed((e as Error).message)
      toastError(e)
      reload()
    } finally { setBusy(null); onDone() }
  }
  const approval = p.status === 'applied' ? specApproval(gates, p.applied_version, job.spec_version) : null
  return (
    <section className={BOX} aria-label={T.proposalTitle}>
      <CardHead
        icon={FileDiff}
        title={T.proposalTitle}
        right={<span className={cn('rounded-full border px-2 py-0.5 text-caption font-medium', STATUS_TONE[p.status])} data-status={p.status}>{T.proposalStatus[p.status]}{p.status === 'applied' && p.applied_version ? ` v${p.applied_version}` : ''}</span>}
      />
      {p.note && <p className="m-0 border-b px-3 py-2 text-t1">{p.note}</p>}
      <ul className="m-0 flex list-none flex-col p-0">
        {p.changes.map((c) => (
          <li key={`${c.section}:${c.name}`} className="border-b last:border-b-0">
            <div className="flex items-center gap-2 px-3 py-1.5">
              <button
                type="button"
                disabled={!c.node_id}
                onClick={() => c.node_id && onNode(c.node_id)}
                className="cursor-pointer rounded border-0 bg-raised px-1.5 py-0.5 font-mono text-caption text-t1 enabled:hover:bg-overlay disabled:cursor-default"
                aria-label={`Buka node ${c.name}`}
              >{c.name}</button>
              <span className="text-caption text-t2">{c.section}</span>
              <span className={cn('ml-auto text-caption font-medium', c.change === 'added' ? 'text-success' : c.change === 'removed' ? 'text-error' : 'text-warning')}>{T.change[c.change]}</span>
            </div>
            <pre className="m-0 max-h-52 overflow-auto bg-surface px-3 py-1.5 font-mono text-caption leading-snug" aria-label={`Perubahan ${c.name}`}>
              {changeDiff(c).map((l, i) => (
                <span key={i} className={cn('block whitespace-pre-wrap', l.kind === 'add' && 'bg-success/10 text-success', l.kind === 'del' && 'bg-error/10 text-error', l.kind === 'same' && 'text-t2')} data-diff={l.kind}>
                  {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : '  '}{l.text}
                </span>
              ))}
            </pre>
          </li>
        ))}
      </ul>
      <div className="border-t px-3 py-2"><ValidationLine ok={p.validation.ok} text={p.validation.text} /></div>
      {failed && <div role="alert" className="border-t px-3 py-2 text-xs text-error">{failed}</div>}
      <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2">
        {p.status === 'pending' && (
          <>
            <Button size="md" onClick={() => act('apply')} disabled={busy !== null || !p.validation.ok}>{busy === 'apply' ? 'Menerapkan…' : T.apply}</Button>
            <Button variant="outline" size="md" onClick={() => act('reject')} disabled={busy !== null}>{T.reject}</Button>
            <span className="text-caption text-t2">{T.notSavedYet}</span>
          </>
        )}
        {p.status === 'applied' && p.applied_version != null && <span className="text-xs text-t1">{T.appliedAs(p.applied_version)}</span>}
        {p.status === 'stale' && <span className="text-xs text-t2">{T.staleHelp}</span>}
        {approval && (
          <a className="ml-auto inline-flex items-center gap-1 text-xs" href={`#/${encodeURIComponent(job.id)}/approvals`}>
            {approval.state === 'pending' ? <Clock className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
            {approval.state === 'pending' ? `${T.approvalPending} · ${approval.checkpoint}` : `${T.approvalDone} · ${approval.checkpoint}`}
            <span className="sr-only"> {T.approvalLink}</span>
          </a>
        )}
      </div>
    </section>
  )
}

function ValidationLine({ ok, text }: { ok: boolean; text: string }) {
  if (ok) return <span className="text-xs text-success">✓ {T.validationOk}</span>
  return <span className="inline-flex items-start gap-1.5 text-xs text-error"><CircleX className="mt-0.5 size-3.5 flex-none" aria-hidden />{text.split('\n').slice(0, 3).join(' · ')}</span>
}

/* ---------------- run request ---------------- */

/**
 * The co-pilot asked for a run. Nothing runs from here by itself: only the Run button, pressed
 * by a person, starts it. Afterwards the card shows how the run ended.
 */
export function RunRequestCard({ req, ctx, applied, report }: { req: RunRequest; ctx: JobCtx; applied: Proposal | null; report: RunReport | null }) {
  const { job, gates, reload } = ctx
  const [busy, setBusy] = useState(false)
  const blockers = runBlockers(gates).map((g) => g.checkpoint)
  const run = runForRequest(job.runs, req)
  const isLast = run != null && job.runs.at(-1) === run
  const level = run ? (isLast && report && report.ref === run.ref ? reportLevel(report) : summaryLevel(run)) : null
  const start = async () => {
    setBusy(true)
    try { await api.run(job.id); toast(`run v${job.spec_version} dimulai`); reload() } catch (e) { toastError(e) } finally { setBusy(false) }
  }
  const stale = req.spec_version != null && job.spec_version !== req.spec_version && !run
  return (
    <section className={BOX} aria-label={T.runRequestTitle}>
      <CardHead icon={Play} title={T.runRequestTitle} right={req.spec_version != null ? <span className="font-mono text-caption text-t2">spec v{req.spec_version}</span> : undefined} />
      <div className="flex flex-col gap-2 px-3 py-2">
        <p className="m-0 text-t1">{req.reason}</p>
        {applied && applied.changes.length > 0 && (
          <div className="text-xs text-t2">
            {T.runWillTest}: {applied.changes.map((c) => <code key={c.name} className="mr-1 rounded bg-raised px-1 py-0.5 font-mono text-caption">{c.name}</code>)}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2">
        {run && level ? (
          <>
            <RunStatusBadge view={level} className="text-body" />
            <span className="font-mono text-caption text-t2">{run.ref} · {fmtTime(run.at)}</span>
            <a className="ml-auto text-xs" href={`#/${encodeURIComponent(job.id)}/runs`}>{T.seeRun}</a>
          </>
        ) : job.running ? (
          <span className="inline-flex items-center gap-1.5 text-xs text-t1"><RotateCw className="size-3.5 animate-spin" aria-hidden />{T.running}</span>
        ) : stale ? (
          <span className="text-xs text-t2">{T.staleHelp}</span>
        ) : blockers.length > 0 ? (
          <Button variant="blocked" size="md" onClick={() => go(job.id, 'approvals')}><Lock />{T.runNeedsApproval}</Button>
        ) : (
          <Button size="md" onClick={start} disabled={busy || !job.spec_version}><Play />{busy ? 'Memulai…' : T.runNow}</Button>
        )}
      </div>
    </section>
  )
}

