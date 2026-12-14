import { ArrowUp, ArrowUpRight, BookOpen, Boxes, Brain, Check, ChevronRight, CircleAlert, Clock, Copy, FilePen, FileSearch, History, Lightbulb, ListChecks, Loader2, MessageCircleQuestion, MessageSquare, Play, ShieldCheck, Sparkles, SquarePen, Square, Users, Workflow, Wrench, X, type LucideIcon } from 'lucide-react'
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react'
import { progressLine, useAgentProgress, type AgentProgress } from '../../agentProgress'
import { Tip } from '@/components/tip'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/utils'
import { api, llmStatus, type ChatContext, type ChatMsg, type ConversationInfo, type Proposal, type RunReport, type TraceItem } from '../../api'
import { COPILOT_TEXT as T } from '../../labels'
import { fmtTime, toastError, useAsync, useNow, useStoredFlag } from '../../lib'
import type { JobCtx } from '../../route'
import { normalizeNotices } from '../../runModel'
import { Loading } from '../../ui'
import { OVERLINE } from '../../uiStyle'
import { Markdown } from '../Markdown'
import { createPortal } from 'react-dom'
import { CopilotSlot } from './slot'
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

/* ---------------- avatar / tool icons ---------------- */

/** Gradient orb that stands for the agent; spins while it works. */
export function AgentOrb({ size = 'md', busy }: { size?: 'sm' | 'md' | 'lg'; busy?: boolean }) {
  const box = { sm: 'size-6', md: 'size-7', lg: 'size-14' }[size]
  const icon = { sm: 'size-3', md: 'size-3.5', lg: 'size-6' }[size]
  return (
    <span className={cn('relative grid flex-none place-items-center', box)} aria-hidden>
      <span className={cn('absolute inset-0 rounded-full bg-[conic-gradient(from_0deg,#3b6ff5,#8b5cf6,#14b8a6,#3b6ff5)]', busy && 'animate-spin [animation-duration:2.4s]')} />
      <span className="absolute inset-[2px] rounded-full bg-surface" />
      <span className="absolute inset-[2px] rounded-full bg-gradient-to-br from-[#3b6ff5]/25 to-[#8b5cf6]/25" />
      <Sparkles className={cn('relative text-agent', icon)} />
    </span>
  )
}

const TOOL_ICONS: [RegExp, LucideIcon][] = [
  [/spawn|sub/, Users], [/ask_human/, MessageCircleQuestion], [/request_run|run/, Play],
  [/valid/, ShieldCheck], [/edit|propose|patch|write|synth/, FilePen], [/knowledge|lookup/, BookOpen],
  [/summary|map|sample|profile|read|region|source|list/, FileSearch],
]
export function toolIcon(tool: string): LucideIcon {
  return TOOL_ICONS.find(([re]) => re.test(tool))?.[1] ?? Wrench
}

/* ---------------- empty state ---------------- */

function EmptyState({ suggestions, onPick }: { suggestions: Suggestion[]; onPick: (s: Suggestion) => void }) {
  return (
    <div className="relative flex flex-col gap-5 overflow-hidden p-5">
      <div className="pointer-events-none absolute -top-16 left-1/2 h-40 w-72 -translate-x-1/2 rounded-full bg-gradient-to-r from-[var(--glow-1)] via-[var(--glow-2)] to-[var(--glow-3)] opacity-20 blur-3xl" aria-hidden />
      <div className="relative flex flex-col items-center gap-3 pt-4 text-center duration-500 animate-in fade-in slide-in-from-bottom-2">
        <AgentOrb size="lg" />
        <div>
          <h2 className="m-0 text-base font-semibold tracking-tight text-t1">{T.title}</h2>
          <p className="m-0 mt-0.5 text-body text-t3">Asisten untuk membaca data dan menyusun pipeline.</p>
        </div>
      </div>
      <ul className="relative m-0 flex list-none flex-col gap-1.5 rounded-xl border bg-surface/70 p-3 text-body text-t1" aria-label="Kemampuan co-pilot">
        <li className="flex items-start gap-2"><span className="mt-px grid size-4 flex-none place-items-center rounded-full bg-success/15"><Check className="size-3 text-success" aria-hidden /></span>{T.can.join(' · ')}</li>
        <li className="flex items-start gap-2"><span className="mt-px grid size-4 flex-none place-items-center rounded-full bg-error/15"><X className="size-3 text-error" aria-hidden /></span><span className="text-t2">{T.cannot}</span></li>
      </ul>
      <div className="relative flex flex-col gap-2">
        <h3 className={cn(OVERLINE, 'text-t2')}>{T.suggestionsHeading}</h3>
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {suggestions.map((s, i) => (
            <li key={s.id} className="duration-500 animate-in fade-in slide-in-from-bottom-2 fill-mode-both" style={{ animationDelay: `${80 + i * 60}ms` }}>
              <button
                type="button"
                data-suggestion
                onClick={() => onPick(s)}
                className="group flex w-full cursor-pointer items-center gap-3 rounded-xl border bg-surface px-3 py-2.5 text-left text-body text-t1 shadow-[var(--shadow-card)] transition-all hover:-translate-y-px hover:border-agent/40 hover:shadow-[var(--shadow-pop)]"
              >
                <span className="grid size-7 flex-none place-items-center rounded-lg bg-agent/10 text-agent transition-colors group-hover:bg-agent group-hover:text-white" aria-hidden><Lightbulb className="size-3.5" /></span>
                <span className="min-w-0 flex-1">{s.title}</span>
                <ArrowUpRight className="size-4 flex-none -translate-x-1 text-t3 opacity-0 transition-all group-hover:translate-x-0 group-hover:opacity-100" aria-hidden />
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
  const chip = 'inline-flex max-w-full items-center gap-1 rounded-md bg-raised px-2 py-0.5 font-mono text-caption text-t2'
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Konteks percakapan">
      <span className={chip}><Boxes className="size-3 text-t3" aria-hidden /><span className="truncate">{job.id}</span></span>
      <span className="sr-only">·</span>
      <span className={chip}><History className="size-3 text-t3" aria-hidden /><span>{last?.ref ? `run ${last.ref}` : 'belum ada run'}</span></span>
      {selected && (
        <span className={cn(chip, 'bg-link/10 text-link')}>
          <span className="sr-only">·</span>
          <span className="truncate">node: {selected.label}</span>
          <button type="button" onClick={onClearNode} className="ml-0.5 grid size-4 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-link hover:bg-link/20" aria-label={T.clearNode}><X className="size-3" /></button>
        </span>
      )}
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
          <Button variant="ghost" size="icon-sm" className="size-7 rounded-lg text-t2" aria-label={T.history} disabled={disabled}><History /></Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="end" className="w-72 p-1">
        {list.loading && !list.data ? <Loading /> : (list.data ?? []).length === 0 ? (
          <p className="m-0 px-3 py-3 text-xs text-t2">{T.noHistory}</p>
        ) : (
          <ul className="m-0 flex max-h-72 list-none flex-col overflow-auto p-0" aria-label={T.history}>
            {(list.data ?? []).map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => { setOpen(false); onOpen(c.id) }} className="flex w-full cursor-pointer items-start gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-2 text-left hover:bg-raised">
                  <MessageSquare className="mt-0.5 size-3.5 flex-none text-t3" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body text-t1">{c.title}</span>
                    <span className="font-mono text-caption text-t2">{fmtTime(c.at)} · {c.messages} pesan</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  )
}

/* ---------------- live activity ---------------- */

type Activity = { kind: 'tool'; key: string; agent: string; tool: string } | { kind: 'thought'; key: string; agent: string; text: string }

/** Keeps every tool call and interim thought seen during this turn, so the user sees the path, not only the latest step. */
function useActivity(p: AgentProgress | null) {
  const [items, setItems] = useState<Activity[]>([])
  // Progress from the previous turn can still sit in the store when this one starts: ignore its text.
  const [stale] = useState(() => p?.text)
  useEffect(() => {
    if (!p) return
    setItems((prev) => {
      const next = [...prev]
      if (p.text && p.text !== stale) {
        const key = `t|${p.agent}|${p.text}`
        if (!next.some((a) => a.key === key)) next.push({ kind: 'thought', key, agent: p.agent, text: p.text })
      }
      if (p.tool) {
        const key = `c|${p.agent}|${p.step}|${p.tool}`
        if (!next.some((a) => a.key === key)) next.push({ kind: 'tool', key, agent: p.agent, tool: p.tool })
      }
      return next.length === prev.length ? prev : next
    })
  }, [p, stale])
  return items
}

function ThoughtBlock({ text, live, testId }: { text: string; live?: boolean; testId?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="relative pl-6">
      <span className="absolute top-0.5 left-0 grid size-4 place-items-center rounded-full bg-agent/15 text-agent" aria-hidden><Brain className="size-2.5" /></span>
      <button type="button" onClick={() => setOpen((v) => !v)} className="mb-0.5 flex cursor-pointer items-center gap-1 border-0 bg-transparent p-0 text-caption font-medium text-agent" aria-expanded={open}>
        {live ? 'Sedang berpikir' : 'Pemikiran'}<ChevronRight className={cn('size-3 transition-transform', open && 'rotate-90')} aria-hidden />
      </button>
      <div className={cn('border-l-2 border-agent/30 pl-2.5 text-xs leading-relaxed text-t2 italic', !open && 'line-clamp-3')} data-testid={testId}>{text}</div>
    </div>
  )
}

function Working({ job }: { job: string }) {
  const [start] = useState(() => Date.now())
  const now = useNow(1000)
  const p = useAgentProgress(job)
  const items = useActivity(p)
  const s = Math.max(0, Math.floor((now - start) / 1000))
  const thoughts = items.filter((a) => a.kind === 'thought')
  const lastThought = thoughts.at(-1)
  const pct = p?.max ? Math.min(100, Math.round((p.step / p.max) * 100)) : null
  return (
    <div className="flex w-full gap-2.5 duration-300 animate-in fade-in slide-in-from-bottom-1" role="status" aria-live="off" data-testid="copilot-working">
      <AgentOrb busy />
      <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-2xl rounded-tl-sm border bg-surface px-3.5 py-2.5 shadow-[var(--shadow-card)]">
        <div className="flex items-center gap-2 text-body">
          {p?.tool ? <Loader2 className="size-3.5 flex-none animate-spin text-link" aria-hidden /> : <Brain className="size-3.5 flex-none animate-pulse text-agent" aria-hidden />}
          <span className="min-w-0 flex-1 truncate">
            {p ? <span className="shiny-text font-medium" data-testid="agent-progress">{progressLine(p)}</span> : <span className="shiny-text font-medium">{T.working}</span>}{' '}
            <span className="font-mono text-xs text-t3" aria-hidden>{s < 60 ? `${s}d` : `${Math.floor(s / 60)}m ${s % 60}d`}</span>
          </span>
        </div>
        {pct != null && (
          <div className="h-1 overflow-hidden rounded-full bg-raised" aria-hidden>
            <div className="h-full rounded-full bg-gradient-to-r from-[#3b6ff5] to-[#8b5cf6] transition-[width] duration-500" style={{ width: `${pct}%` }} />
          </div>
        )}
        {items.length > 0 && (
          <div className="flex flex-col gap-2">
            {items.map((a, i) => {
              if (a.kind === 'thought') {
                const current = a === lastThought && !p?.stream
                return <ThoughtBlock key={a.key} text={a.text} live={current} testId={current ? 'agent-interim' : undefined} />
              }
              const Icon = toolIcon(a.tool)
              const running = i === items.length - 1 && p?.tool === a.tool
              return (
                <div key={a.key} className="flex items-center gap-2 text-xs duration-300 animate-in fade-in slide-in-from-left-1">
                  <span className={cn('grid size-5 flex-none place-items-center rounded-md', running ? 'bg-link/15 text-link' : 'bg-raised text-t3')} aria-hidden><Icon className="size-3" /></span>
                  <span className="min-w-0 truncate font-mono text-t1">{a.tool}</span>
                  {a.agent.startsWith('sub:') && <span className="rounded bg-agent/10 px-1 font-mono text-micro text-agent">{a.agent.slice(4)}</span>}
                  <span className="ml-auto flex-none">{running ? <Loader2 className="size-3 animate-spin text-link" aria-label="berjalan" /> : <Check className="size-3 text-success" aria-label="selesai" />}</span>
                </div>
              )
            })}
          </div>
        )}
        {p?.stream ? (
          <div className="max-h-48 overflow-y-auto border-t pt-2 text-body leading-relaxed whitespace-pre-wrap text-t1" data-testid="agent-stream">{p.stream}<span className="caret" aria-hidden /></div>
        ) : p?.text && !lastThought ? <div className="line-clamp-3 text-xs text-t3" data-testid="agent-interim">{p.text}</div> : null}
      </div>
    </div>
  )
}

/* ---------------- finished turn: process panel ---------------- */

function ProcessPanel({ trace, tokens }: { trace: TraceItem[]; tokens?: number }) {
  const tools = [...new Set(trace.map((t) => t.tool))].slice(0, 5)
  return (
    <details className="group/proc w-full overflow-hidden rounded-xl border bg-raised/40 text-caption text-t2">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-1.5 select-none hover:text-t1 [&::-webkit-details-marker]:hidden">
        <Workflow className="size-3.5 text-agent" aria-hidden />
        <span className="font-medium">{trace.length} panggilan tool{tokens ? `, ${tokens.toLocaleString('id-ID')} token` : ''}</span>
        <span className="ml-auto flex -space-x-1" aria-hidden>
          {tools.map((t) => { const I = toolIcon(t); return <span key={t} className="grid size-5 place-items-center rounded-full border bg-surface text-t3"><I className="size-2.5" /></span> })}
        </span>
        <ChevronRight className="size-3.5 transition-transform group-open/proc:rotate-90" aria-hidden />
      </summary>
      <div className="flex flex-col border-t px-3 py-2">
        {trace.map((t, k) => {
          const I = toolIcon(t.tool)
          return (
            <div key={k} className="relative flex gap-2.5 pb-2 font-mono last:pb-0" title={t.args || undefined}>
              {k < trace.length - 1 && <span className="absolute top-5 bottom-0 left-[9px] w-px bg-border" aria-hidden />}
              <span className="relative grid size-[19px] flex-none place-items-center rounded-full border bg-surface text-t2" aria-hidden><I className="size-2.5" /></span>
              <div className="min-w-0 truncate pt-px"><span className={t.agent.startsWith('sub:') ? 'text-agent' : ''}>{t.agent}</span> · {t.tool} · <span className="text-t3">{t.result.split('\n')[0].slice(0, 80)}</span></div>
            </div>
          )
        })}
      </div>
    </details>
  )
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false)
  return (
    <Tip content={done ? 'Tersalin' : 'Salin'}>
      <Button variant="ghost" size="icon-xs" className="text-t3 hover:text-t1" aria-label="Salin balasan"
        onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1200) }) }}>
        {done ? <Check className="text-success" /> : <Copy />}
      </Button>
    </Tip>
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
  const slot = useContext(CopilotSlot)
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

  const actions = (
    <>
      <Tip content={T.newConversation}>
        <Button variant="ghost" size="icon-sm" className="size-7 rounded-lg text-t2" aria-label={T.newConversation} onClick={fresh} disabled={busy || msgs.length === 0}><SquarePen /></Button>
      </Tip>
      <HistoryMenu jobId={job.id} disabled={busy} onOpen={openConversation} />
    </>
  )
  return (
    <div className="flex h-full flex-col bg-canvas">
      {slot ? createPortal(actions, slot) : <div className="flex h-10 flex-none items-center justify-end gap-0.5 border-b px-2">{actions}</div>}

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-auto px-4 py-4" ref={scroller} onScroll={onScroll} data-testid="copilot-log">
        {log.loading && !log.data ? <Loading /> : empty ? (
          <div className="-mx-4 -my-4"><EmptyState suggestions={suggestions} onPick={(s) => void ask(s.prompt)} /></div>
        ) : <>
          {nextBefore != null && <Button variant="outline" size="md" className="flex-none self-center rounded-full" disabled={pagingBusy} onClick={() => void showEarlier()}>{T.earlier}</Button>}
          {msgs.map((m, i) => m.role === 'user' ? (
          <div key={keys[i]} className="cv-auto flex flex-col items-end gap-1.5">
            <div className="max-w-[88%] rounded-2xl rounded-br-sm bg-gradient-to-br from-[#3b6ff5] to-[#6d5cf6] px-3.5 py-2 text-body leading-relaxed whitespace-pre-wrap text-white shadow-[0_6px_16px_-8px_#3b6ff5] duration-300 animate-in fade-in slide-in-from-bottom-1">
              {m.content}
            </div>
            {m.failed && (
              <div className="flex items-center gap-2 self-end rounded-full bg-error/10 px-2.5 py-1 text-xs text-error" role="alert">
                <CircleAlert className="size-3.5" />Gagal terkirim
                <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => void ask(m.content)}>Kirim ulang</Button>
                <Button variant="link" size="sm" className="h-auto p-0" disabled={busy} onClick={() => { setDraft(m.content); setLocal([]); input.current?.focus() }}>Edit</Button>
              </div>
            )}
          </div>
          ) : (
          <div key={keys[i]} className="cv-auto group/msg flex gap-2.5 duration-300 animate-in fade-in slide-in-from-bottom-1">
            <AgentOrb />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex h-5 items-center gap-2">
                <span className="text-xs font-semibold text-t1">Co-pilot</span>
                {m.content && <span className="ml-auto opacity-0 transition-opacity group-hover/msg:opacity-100 focus-within:opacity-100"><CopyButton text={m.content} /></span>}
              </div>
              {m.trace && m.trace.length > 0 && <ProcessPanel trace={m.trace} tokens={m.tokens} />}
              <div className="rounded-2xl rounded-tl-sm border bg-surface px-3.5 py-2.5 text-body leading-relaxed text-t1 shadow-[var(--shadow-card)]">
                {m.content ? <Markdown text={m.content} /> : <span className="text-t3 italic">({m.stopped === 'cancelled' ? T.stopped : `berhenti: ${m.stopped ?? 'tanpa teks'}`})</span>}
              </div>
              {m.proposal && <ProposalCard p={m.proposal} ctx={ctx} onNode={onSelectNode} onDone={log.reload} />}
              {m.validation && !m.proposal && <ValidationCard ok={m.validation.ok} text={m.validation.text} onNode={onSelectNode} />}
              {m.run_request && <RunRequestCard req={m.run_request} ctx={ctx} report={report} applied={appliedFor(m.run_request.spec_version)} />}
              {m.stopped === 'ask_human' && <Badge asChild variant="warning" className="self-start"><a href={`#/${encodeURIComponent(job.id)}/approvals`}><Clock />Agent menunggu jawaban Anda · Buka Persetujuan</a></Badge>}
              {m.stopped === 'request_run' && !m.run_request && <Badge asChild variant="agent" className="self-start"><a href={`#/${encodeURIComponent(job.id)}/flow`}><Play />Agent meminta run · Konfirmasi di Alur</a></Badge>}
              {m.stopped === 'error' && <Badge variant="error" className="self-start"><CircleAlert />LLM gagal dipanggil.</Badge>}
            </div>
          </div>
          ))}
        </>}
        {busy && <Working job={job.id} />}
      </div>
      <div className="sr-only" aria-live="polite">{lastReply}</div>

      <form className="flex flex-none flex-col gap-1.5 px-3 pt-2 pb-3" onSubmit={send}>
        <div className={cn(
          'flex flex-col gap-2 rounded-2xl border bg-surface p-2.5 shadow-[var(--shadow-card)] transition-all focus-within:border-link/50 focus-within:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_12%,transparent)]',
          busy && 'copilot-busy-border',
        )}>
          <ContextChips job={job} selected={selected} onClearNode={onClearNode} />
          <Textarea
            ref={input}
            className="max-h-48 min-h-[44px] resize-none border-0 bg-transparent p-0.5 text-body shadow-none [field-sizing:content] focus-visible:ring-0 dark:bg-transparent"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(draft) } }}
            placeholder={T.placeholder}
            aria-label="Pesan untuk co-pilot"
            disabled={busy}
          />
          <div className="flex items-center gap-2">
            <Tip content={T.planFirstTip}>
              <label className={cn('flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-caption font-medium transition-colors', planFirst ? 'border-agent/40 bg-agent/10 text-agent' : 'text-t2 hover:bg-raised')}>
                <Checkbox checked={planFirst ?? false} onCheckedChange={(v) => setPlanFirst(v === true)} disabled={busy} aria-describedby="copilot-plan-first-tip" className="size-3.5" />
                <ListChecks className="size-3.5" aria-hidden />{T.planFirst}
              </label>
            </Tip>
            <span id="copilot-plan-first-tip" className="sr-only">{T.planFirstTip}</span>
            <span className="ml-auto" />
            {busy ? (
              <Tip content={T.stop}>
                <Button type="button" variant="outline" size="icon-md" className="relative size-8 rounded-full border-error/40 text-error hover:bg-error/10" onClick={stop} aria-label={T.stop}>
                  <span className="absolute inset-0 animate-ping rounded-full border border-error/40" aria-hidden />
                  <Square className="size-3 fill-current" />
                </Button>
              </Tip>
            ) : (
              <Button
                type="submit"
                variant={canSend ? 'default' : 'secondary'}
                size="icon-md"
                className={cn('size-8 rounded-full transition-all', canSend ? 'bg-gradient-to-br from-[#3b6ff5] to-[#6d5cf6] text-white shadow-[0_4px_12px_-4px_#3b6ff5] hover:scale-105' : 'bg-raised text-t3 shadow-none')}
                disabled={!canSend}
                aria-label={T.send}
              ><ArrowUp className="size-4" /></Button>
            )}
          </div>
        </div>
        {llmOpen && <p className="m-0 text-caption text-warning" role="status" data-testid="llm-open">{T.llmOpen}{llm?.retryAfter ? ` Coba lagi dalam ${llm.retryAfter} d.` : llm?.cooldown_s ? ` Coba lagi sekitar ${llm.cooldown_s} d.` : ''}</p>}
        <p className="m-0 text-center text-micro text-t3">{T.hint}</p>
      </form>
    </div>
  )
}
