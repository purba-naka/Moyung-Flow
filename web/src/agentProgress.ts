import { useSyncExternalStore } from 'react'

/** Live co-pilot progress for the open job, fed by the one shared EventSource in JobShell. */
export interface AgentProgress { agent: string; step: number; max?: number; tool?: string; text?: string }

let state: { job: string; p: AgentProgress } | null = null
const subs = new Set<() => void>()
const emit = () => subs.forEach((l) => l())

export function pushAgentEvent(job: string, kind: 'agent_step' | 'agent_text', d: { agent?: string; step?: number; max_steps?: number; tool?: string; text?: string }) {
  const prev = state?.job === job ? state.p : undefined
  const agent = String(d.agent ?? prev?.agent ?? 'orchestrator')
  const step = Number(d.step ?? prev?.step ?? 0)
  const p: AgentProgress = kind === 'agent_text'
    ? { ...(prev ?? { agent, step }), agent, step, text: String(d.text ?? '') }
    : { agent, step, max: d.max_steps ?? (agent === prev?.agent ? prev?.max : undefined), tool: d.tool, text: prev?.step === step && prev.agent === agent ? prev.text : undefined }
  state = { job, p }
  emit()
}
export function clearAgentProgress() { if (state) { state = null; emit() } }
const subscribe = (l: () => void) => { subs.add(l); return () => { subs.delete(l) } }
export function useAgentProgress(job: string): AgentProgress | null {
  const s = useSyncExternalStore(subscribe, () => state)
  return s && s.job === job ? s.p : null
}

/** "Langkah 3/12 · memanggil read_file" plus the sub-agent role when it is not the orchestrator. */
export function progressLine(p: AgentProgress): string {
  const sub = p.agent.startsWith('sub:') ? `${p.agent.slice(4)} · ` : ''
  const step = `Langkah ${p.step}${p.max ? `/${p.max}` : ''}`
  return `${sub}${step} · ${p.tool ? `memanggil ${p.tool}` : 'berpikir'}`
}
