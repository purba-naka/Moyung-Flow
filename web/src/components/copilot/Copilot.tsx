import { Check, CircleAlert, Clock, History, Play, Sparkles, SendHorizontal, SquarePen, Square, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { progressLine, useAgentProgress } from '../../agentProgress'
import { Tip } from '@/components/tip'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/utils'
import { api, llmStatus, type ChatContext, type ChatMsg, type ConversationInfo, type Proposal, type RunReport } from '../../api'
import { COPILOT_TEXT as T } from '../../labels'
import { fmtTime, toastError, useAsync, useNow, useStoredFlag } from '../../lib'
import type { JobCtx } from '../../route'
import { normalizeNotices } from '../../runModel'
import { Loading } from '../../ui'
import { OVERLINE } from '../../uiStyle'
import { Markdown } from '../Markdown'
import { ProposalCard, RunRequestCard, ValidationCard } from './Cards'
import { pickSuggestions, type Suggestion } from './suggestions'

import { useCopilotSelection, type SelectedNode } from '../../selection'
export type { SelectedNode }

type Props = {
  ctx: JobCtx
  seed?: { text: string; n: number } | null
  /** Report of the last run (for suggestions and for the status shown on run request cards). */
  report: RunReport | null
  onClearNode: () => void
  onSelectNode: (id: string) => void
}

/* ---------------- empty state ---------------- */

function EmptyState({ suggestions, onPick }: { suggestions: Suggestion[]; onPick: (s: Suggestion) => void }) {
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 flex-none place-items-center rounded-lg bg-agent/15 text-agent"><Sparkles className="size-4" aria-hidden /></span>
        <h2 className="m-0 text-title font-semibold text-t1">{T.title}</h2>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-body text-t1" aria-label="Kemampuan co-pilot">
        <li className="flex items-center gap-2"><Check className="size-4 flex-none text-success" aria-hidden />{T.can.join(' · ')}</li>
        <li className="flex items-center gap-2"><X className="size-4 flex-none text-error" aria-hidden /><span className="text-t2">{T.cannot}</span></li>
      </ul>
      <div className="flex flex-col gap-2">
        <h3 className={cn(OVERLINE, 'text-t2')}>{T.suggestionsHeading}</h3>
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {suggestions.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onPick(s)}
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg border bg-raised/50 px-3 py-2.5 text-left text-body text-t1 transition-colors hover:border-link/50 hover:bg-raised"
              >
                <span className="min-w-0 flex-1">{s.title}</span>
                <SendHorizontal className="size-3.5 flex-none text-t2" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

/* ---------------- context chips ---------------- */

function ContextChips({ job, selected, onClearNode }: { job: JobCtx['job']; selected: SelectedNode | null; onClearNode: () => void }) {
  const last = job.runs.at(-1)
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Konteks percakapan">
      <span className="inline-flex max-w-full items-center gap-1 rounded-full border bg-raised/60 px-2.5 py-0.5 font-mono text-caption text-t1">
        <span className="truncate">{job.id}</span>
        <span className="text-t2" aria-hidden>·</span>
        <span>{last?.ref ? `run ${last.ref}` : 'belum ada run'}</span>
        {selected && (
          <>
            <span className="text-t2" aria-hidden>·</span>
            <span className="truncate">node: {selected.label}</span>
            <button type="button" onClick={onClearNode} className="ml-0.5 grid size-4 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-t2 hover:bg-overlay hover:text-t1" aria-label={T.clearNode}><X className="size-3" /></button>
          </>
        )}
      </span>
    </div>
  )
}

/* ---------------- history menu ---------------- */

function HistoryMenu({ jobId, disabled, onOpen }: { jobId: string; disabled: boolean; onOpen: (cid: string) => void }) {
  const [open, setOpen] = useState(false)
  const list = useAsync<ConversationInfo[]>(async () => (open ? api.conversations(jobId) : []), [jobId, open])
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip content={T.history}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="size-7 text-t2" aria-label={T.history} disabled={disabled}><History /></Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="end" className="w-72 p-1">
        {list.loading && !list.data ? <Loading /> : (list.data ?? []).length === 0 ? (
          <p className="m-0 px-3 py-3 text-xs text-t2">{T.noHistory}</p>
        ) : (
          <ul className="m-0 flex max-h-72 list-none flex-col overflow-auto p-0" aria-label={T.history}>
            {(list.data ?? []).map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => { setOpen(false); onOpen(c.id) }} className="flex w-full cursor-pointer flex-col gap-0.5 rounded-md border-0 bg-transparent px-3 py-2 text-left hover:bg-raised">
                  <span className="truncate text-body text-t1">{c.title}</span>
                  <span className="font-mono text-caption text-t2">{fmtTime(c.at)} · {c.messages} pesan</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

/* ---------------- panel ---------------- */

function Working({ job }: { job: string }) {
  const [start] = useState(() => Date.now())
  const now = useNow(1000)
  const p = useAgentProgress(job)
  const s = Math.max(0, Math.floor((now - start) / 1000))
  return (
    <div className="flex max-w-[90%] flex-col gap-1 self-start rounded-lg bg-raised px-3 py-2 text-body text-t2" role="status" aria-live="off" data-testid="copilot-working">
      <div>
        {p ? <span data-testid="agent-progress">{progressLine(p)}</span> : T.working}{' '}
        <span className="font-mono text-xs text-t3" aria-hidden>{s < 60 ? `${s}d` : `${Math.floor(s / 60)}m ${s % 60}d`}</span>
      </div>
      {p?.stream ? <div className="max-h-40 overflow-y-auto whitespace-pre-wrap text-xs text-t3" data-testid="agent-stream">{p.stream}</div> : p?.text && <div className="line-clamp-3 text-xs text-t3" data-testid="agent-interim">{p.text}</div>}
    </div>
  )
}

/** Follow new messages only while the reader is at the end of the log. */
const NEAR_BOTTOM_PX = 80
function isNearBottom(el: HTMLElement) {
  return el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX
}

/** Keys that stay put when messages are appended or a local bubble is swapped for the stored one. */
function msgKeys(msgs: (ChatMsg & { failed?: boolean })[]) {
  const seen = new Map<string, number>()
  return msgs.map((m) => {
    const base = `${m.failed ? 'local' : m.role}:${m.content.slice(0, 64)}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    return `${base}#${n}`
  })
}

/** Newest turns shown first; older ones come in pages of this size. */
const CHAT_PAGE = 40

export function Copilot({ ctx, seed, report, onClearNode, onSelectNode }: Props) {
  const selected = useCopilotSelection()
  const { job, reload } = ctx
  const [convKey, setConvKey] = useState(0)
  const log = useAsync(async () => {
    const pg = await api.chatPage(job.id, CHAT_PAGE)
    return pg
  }, [job.id, convKey])
  const [older, setOlder] = useState<{ key: string; msgs: ChatMsg[]; next: number | null | undefined }>({ key: '', msgs: [], next: undefined })
  const olderKey = `${job.id}#${convKey}`
  const prior = older.key === olderKey ? older : null
  const nextBefore = prior && prior.next !== undefined ? prior.next : log.data?.next_before ?? null
  const [pagingBusy, setPagingBusy] = useState(false)
  const showEarlier = async () => {
    if (nextBefore == null) return
    setPagingBusy(true)
    try {
      const pg = await api.chatPage(job.id, CHAT_PAGE, nextBefore)
      setOlder({ key: olderKey, msgs: [...pg.messages, ...(prior?.msgs ?? [])], next: pg.next_before })
    } catch (x) { toastError(x) } finally { setPagingBusy(false) }
  }
  const [draft, setDraft] = useState(seed?.text ?? '')
  const seeded = useRef(seed?.n)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (seed && seed.n !== seeded.current) { seeded.current = seed.n; setDraft(seed.text); input.current?.focus() }
  }, [seed])
  const [busy, setBusy] = useState(false)
  const [local, setLocal] = useState<(ChatMsg & { failed?: boolean })[]>([])
  const msgs: (ChatMsg & { failed?: boolean })[] = [...(prior?.msgs ?? []), ...(log.data?.messages ?? []), ...local]
  const scroller = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [asked, setAsked] = useState(false)
  const onScroll = () => {
    const el = scroller.current
    if (el) follow.current = isNearBottom(el)
  }
  useEffect(() => {
    const el = scroller.current
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [msgs.length, busy])
  const keys = msgKeys(msgs)
  const lastReply = asked && !busy && msgs.at(-1)?.role === 'assistant' ? 'Balasan baru dari co-pilot.' : ''

  const notices = useMemo(() => (report ? normalizeNotices(report) : []), [report])
  const suggestions = useMemo(
    () => pickSuggestions({
      hasSpec: !!job.spec_version, files: job.files.length, report, notices,
      lost: (report?.verify?.lost ?? []).map(String), selectedNode: selected,
    }),
    [job.spec_version, job.files.length, report, notices, selected],
  )

  const [planFirst, setPlanFirst] = useStoredFlag('copilot-plan-first')
  const context = (): ChatContext => ({
    ...(job.runs.at(-1)?.ref ? { run: job.runs.at(-1)!.ref! } : {}),
    ...(selected ? { node_id: selected.id, node_label: selected.label, node_kind: selected.kind } : {}),
  })

  const ask = async (text: string) => {
    const message = text.trim()
    if (!message || busy || llmStatus.get()?.state === 'open') return
    setDraft('')
    follow.current = true
    setAsked(true)
    setLocal([{ role: 'user', content: message }])
    setBusy(true)
    let ok = false
    try {
      await api.chat(job.id, message, context(), planFirst)
      ok = true
    } catch (x) {
      toastError(x)
      setLocal([{ role: 'user', content: message, failed: true }])
    } finally {
      setBusy(false)
      if (ok) setLocal([])
      log.reload()
      reload()
    }
  }
  const send = (e: FormEvent) => { e.preventDefault(); void ask(draft) }
  const stop = () => { api.stopChat(job.id).catch(toastError) }
  const fresh = async () => {
    try { await api.newConversation(job.id); setLocal([]); setAsked(false); setConvKey((k) => k + 1) } catch (x) { toastError(x) }
  }
  const openConversation = async (cid: string) => {
    try { await api.openConversation(job.id, cid); setLocal([]); setAsked(false); setConvKey((k) => k + 1) } catch (x) { toastError(x) }
  }

  const proposals = msgs.flatMap((m) => (m.proposal ? [m.proposal] : []))
  const appliedFor = (version?: number): Proposal | null => proposals.find((p) => p.status === 'applied' && p.applied_version === version) ?? null
  const llm = useSyncExternalStore(llmStatus.subscribe, llmStatus.get)
  const llmOpen = llm?.state === 'open'
  const canSend = !busy && !llmOpen && draft.trim().length > 0
  const empty = !(log.loading && !log.data) && msgs.length === 0 && !busy

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-10 flex-none items-center gap-1 border-b px-3">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-t2">Percakapan</span>
        <Tip content={T.newConversation}>
          <Button variant="ghost" size="icon-sm" className="size-7 text-t2" aria-label={T.newConversation} onClick={fresh} disabled={busy || msgs.length === 0}><SquarePen /></Button>
        </Tip>
        <HistoryMenu jobId={job.id} disabled={busy} onOpen={openConversation} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4" ref={scroller} onScroll={onScroll} data-testid="copilot-log">
        {log.loading && !log.data ? <Loading /> : empty ? (
          <div className="-m-4"><EmptyState suggestions={suggestions} onPick={(s) => void ask(s.prompt)} /></div>
        ) : <>
          {nextBefore != null && <Button variant="outline" size="md" className="flex-none self-center" disabled={pagingBusy} onClick={() => void showEarlier()}>{T.earlier}</Button>}
          {msgs.map((m, i) => (
          <div key={keys[i]} className={cn('cv-auto flex flex-col gap-1.5', m.role === 'user' ? 'items-end' : 'items-start')}>
            <div className={cn('max-w-[90%] rounded-lg px-3 py-2 text-body leading-relaxed text-t1', m.role === 'user' ? 'self-end bg-link/15 whitespace-pre-wrap' : 'self-start bg-raised')}>
              {m.role === 'user' ? m.content : m.content ? <Markdown text={m.content} /> : `(${m.stopped === 'cancelled' ? T.stopped : `berhenti: ${m.stopped ?? 'tanpa teks'}`})`}
            </div>
            {m.failed && (
              <div className="flex items-center gap-2 self-end text-xs text-error" role="alert">
                <CircleAlert className="size-3.5" />Gagal terkirim
                <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => void ask(m.content)}>Kirim ulang</Button>
                <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => { setDraft(m.content); setLocal([]); input.current?.focus() }}>Edit</Button>
              </div>
            )}
            {m.proposal && <ProposalCard p={m.proposal} ctx={ctx} onNode={onSelectNode} onDone={log.reload} />}
            {m.validation && !m.proposal && <ValidationCard ok={m.validation.ok} text={m.validation.text} onNode={onSelectNode} />}
            {m.run_request && <RunRequestCard req={m.run_request} ctx={ctx} report={report} applied={appliedFor(m.run_request.spec_version)} />}
            {m.trace && m.trace.length > 0 && (
              <details className="w-full font-mono text-caption text-t2">
                <summary className="cursor-pointer select-none hover:text-t1">{m.trace.length} panggilan tool{m.tokens ? `, ${m.tokens.toLocaleString('id-ID')} token` : ''}</summary>
                <div className="mt-1 flex flex-col gap-0.5 border-l pl-2">
                  {m.trace.map((t, k) => <div key={k} className="truncate"><span className={t.agent.startsWith('sub:') ? 'text-agent' : ''}>{t.agent}</span> · {t.tool} · <span>{t.result.split('\n')[0].slice(0, 80)}</span></div>)}
                </div>
              </details>
            )}
            {m.stopped === 'ask_human' && <Badge asChild variant="warning"><a href={`#/${encodeURIComponent(job.id)}/approvals`}><Clock />Agent menunggu jawaban Anda · Buka Persetujuan</a></Badge>}
            {m.stopped === 'request_run' && !m.run_request && <Badge asChild variant="agent"><a href={`#/${encodeURIComponent(job.id)}/flow`}><Play />Agent meminta run · Konfirmasi di Alur</a></Badge>}
            {m.stopped === 'error' && <Badge variant="error"><CircleAlert />LLM gagal dipanggil.</Badge>}
          </div>
          ))}
        </>}
        {busy && <Working job={job.id} />}
      </div>
      <div className="sr-only" aria-live="polite">{lastReply}</div>

      <form className="flex flex-none flex-col gap-2 border-t p-3" onSubmit={send}>
        <ContextChips job={job} selected={selected} onClearNode={onClearNode} />
        <div className="relative">
          <Textarea
            ref={input}
            className="min-h-[76px] resize-none pr-11 text-body"
            rows={3}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(draft) } }}
            placeholder={T.placeholder}
            aria-label="Pesan untuk co-pilot"
            disabled={busy}
          />
          {busy ? (
            <Tip content={T.stop}>
              <Button type="button" variant="outline" size="icon-md" className="absolute right-2 bottom-2" onClick={stop} aria-label={T.stop}><Square className="fill-current" /></Button>
            </Tip>
          ) : (
            <Button
              type="submit"
              variant={canSend ? 'default' : 'secondary'}
              size="icon-md"
              className={cn('absolute right-2 bottom-2', !canSend && 'bg-raised text-t3 shadow-none')}
              disabled={!canSend}
              aria-label={T.send}
            ><SendHorizontal /></Button>
          )}
        </div>
        {llmOpen && <p className="m-0 text-caption text-warning" role="status" data-testid="llm-open">{T.llmOpen}{llm?.retryAfter ? ` Coba lagi dalam ${llm.retryAfter} d.` : llm?.cooldown_s ? ` Coba lagi sekitar ${llm.cooldown_s} d.` : ''}</p>}
        <div className="flex items-center justify-between gap-2">
          <Tip content={T.planFirstTip}>
            <label className="flex cursor-pointer items-center gap-1.5 text-caption text-t2">
              <Checkbox checked={planFirst ?? false} onCheckedChange={(v) => setPlanFirst(v === true)} disabled={busy} aria-describedby="copilot-plan-first-tip" />
              {T.planFirst}
            </label>
          </Tip>
          <span id="copilot-plan-first-tip" className="sr-only">{T.planFirstTip}</span>
          <p className="m-0 text-caption text-t2">{T.hint}</p>
        </div>
      </form>
    </div>
  )
}
