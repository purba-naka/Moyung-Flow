export type RunStatus = 'ok' | 'partial' | 'failed'

export interface FileRef { id: string; filename: string; sha256: string; kind?: string }
export interface Pending { id: string; kind: 'clarify' | 'confirm' | 'choose'; question: string; options: string[]; ref: string | null }
export interface Approval { by: string; at: string; ref: string | null }
export interface RunRequest { reason: string; at?: string; spec_version?: number; by?: string }
export interface RunSummary {
  at: string; ref: string | null; status: RunStatus; seconds: number
  rows: Record<string, number>; checks_failed: string[]; blocked: string[]; drift: string
  /** Present on newer history entries; older ones may lack them. */
  spec_sha256?: string; engine_version?: string
  /** Counts, on history lines written by newer moyung. */
  warnings?: number; lost?: number
  files?: Record<string, string>; names?: Record<string, string>
  nodes?: { id: string; rows_in: number; rows_out: number }[]
  outputs?: { name: string; path: string; format: string; rows: number; columns: number }[]
}
export interface Job {
  id: string; title: string; files: FileRef[]; spec_version: number | null
  pending: Pending[]; approvals: Record<string, Approval>
  policy: { checkpoints: Record<string, string> }
  runs: RunSummary[]; run_requests: RunRequest[]; running: boolean
  watch: { folder: string; role: string; seen: string[]; extensions?: string[]; last_scan?: string | null } | null
  loads: { output: string; platform: string; table: string; status: 'ok' | 'failed'; rows: number; note: string; at?: string; ref?: string }[]
  planned: { output: string; platform: string; table: string; ref: string } | null
  has_ml: boolean
  editor_usage: { saves?: number; sections?: Record<string, number> }
  last_run_error: { at: string; text: string } | null
}
/** One row of GET /jobs; detail fields are absent when `error` is set. */
export interface JobListItem {
  id: string; title: string; error?: string
  files?: FileRef[]; spec_version?: number | null; last_run?: RunSummary | null; decisions?: number
}
export interface Gate {
  checkpoint: string; mode: string; blocking: boolean; reason: string; ref: string | null
  blocks: 'run' | 'load'; approval: Approval | null
  drift?: Record<string, { status: string; diff: string[]; message: string }>
  outputs?: string[]; excluded?: Record<string, Record<string, string>>; status?: string
}
export interface ColumnProfile {
  name: string; type: string; null: number; distinct: number; unique: boolean
  min?: number | string; max?: number | string; mean?: number; median?: number; std?: number
  q25?: number; q75?: number; outliers?: number; top?: [string, number][]; len_min?: number; len_max?: number
  non_finite?: number; distinct_folded?: number
}
export interface Profile {
  file: string; ref: string; label: string; sha256: string
  rows: number; duplicate_rows: number; key_candidates: string[][]; columns: ColumnProfile[]
}
export interface NodeInfo { name: string; doc: string; min_inputs: number; max_inputs: number | null; schema: JsonSchema }
export interface JsonSchema {
  type?: string; properties?: Record<string, JsonSchema>; required?: string[]; items?: JsonSchema
  enum?: unknown[]; anyOf?: JsonSchema[]; $ref?: string; $defs?: Record<string, JsonSchema>
  default?: unknown; description?: string; title?: string; additionalProperties?: JsonSchema | boolean
}
export interface Knowledge {
  brief: string; glossary: Record<string, string>; rules: string[]; target_schema: Record<string, string> | null
  examples: { title: string; spec: string }[]; qa_log: { question: string; answer: string; ref: string | null }[]
}
export interface Settings {
  model: { MOYUNG_FLOW_MODEL: string; OPENAI_API_BASE: string; api_key_set: boolean }
  agent: { max_steps: number; max_parallel: number; token_budget: number }
  problems: string[]
  workspace: Record<string, string | number | null>
  never_for_models: string[]; subagents: Record<string, string[]>; watch_extensions: string[]
}
export interface ScanEntry { at: string; file: string; result: 'ok' | 'drift' | 'refused'; detail: string; run_requested?: boolean }
export interface FlowNode {
  id: string; zone: 'ingest' | 'transform' | 'quality' | 'ml' | 'output' | 'load'
  kind: string; label: string; data: Record<string, unknown>; status?: string
}
export interface FlowGraph { nodes: FlowNode[]; edges: { id: string; source: string; target: string; table: string }[] }
export interface NodeStat { id: string; kind: string; node: string; rows_in: number; rows_out: number; columns: number; seconds: number; note: string; schema_out: string[]; facts?: Record<string, number> }
export interface CheckResult { name: string; kind: string; severity: 'error' | 'warn'; passed: boolean; bad_rows: number; message: string; seconds?: number }
export interface Suggestion { action: 'set_region_end' | 'add_drop_rows'; params: Record<string, string | number> }
/** A warning with a code, the node it is about and its numbers. Older runs only have `warnings` strings. */
export interface Notice { code: string; where: string; node: string; text: string; params: Record<string, string | number>; suggestion?: Suggestion | null }
export interface RunReport {
  status: RunStatus; issues: { where: string; message: string }[]; warnings: string[]
  nodes: NodeStat[]; outputs: { name: string; path: string; format: string; rows: number; columns: number; seconds?: number }[]
  seconds: number; checks: CheckResult[]; ref: string | null; spec_sha256: string; engine_version: string
  blocked: Record<string, string[]>
  notices?: Notice[]
  verify: { status: string; checked: number; lost: unknown[]; excluded: unknown[]; skipped: unknown[] } | null
}
export interface SpecChange { section: string; name: string; change: 'added' | 'removed' | 'changed'; before: unknown; after: unknown; node_id: string | null }
/** A spec change the co-pilot proposes. The saved spec only changes when a person applies it. */
export interface Proposal {
  id: string; status: 'pending' | 'applied' | 'rejected' | 'stale'; base_version: number | null; applied_version?: number
  note: string; before: string; after: string; changes: SpecChange[]; validation: { ok: boolean; text: string }
}
export interface ChatMsg {
  role: 'user' | 'assistant'; content: string; stopped?: string; trace?: TraceItem[]; tokens?: number
  proposal?: Proposal; validation?: { ok: boolean; text: string }; run_request?: RunRequest
}
export interface ConversationInfo { id: string; title: string; at: string; messages: number }
/** What the person has in view, sent with every message. */
export interface ChatContext { node_id?: string; node_label?: string; node_kind?: string; run?: string }
export interface TraceItem { agent: string; tool: string; args: string; result: string; at: string }
export interface ToolResult { text?: string; error?: string; [k: string]: unknown }

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body instanceof FormData || body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try { data = JSON.parse(text) } catch { /* not JSON: a proxy page or plain text */ }
  }
  if (!res.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail
    throw new ApiError(res.status, typeof detail === 'string' ? detail : res.statusText)
  }
  return data as T
}

const j = (id: string) => `/jobs/${encodeURIComponent(id)}`

export const api = {
  health: () => call<{ ok: boolean; user: string; model: string }>('GET', '/health'),
  jobs: () => call<JobListItem[]>('GET', '/jobs'),
  createJob: (id: string, title: string) => call('POST', '/jobs', { id, title }),
  job: (id: string) => call<Job>('GET', j(id)),
  upload: (id: string, file: File, role: string) => {
    const fd = new FormData()
    fd.append('file', file)
    return call<ToolResult>('POST', `${j(id)}/files?role=${encodeURIComponent(role)}`, fd)
  },
  flow: (id: string) => call<FlowGraph>('GET', `${j(id)}/flow`),
  spec: (id: string, version = 0) => call<{ version: number; text: string }>('GET', `${j(id)}/spec${version ? `?version=${version}` : ''}`),
  saveSpec: (id: string, spec_json: string, note = '') => call<ToolResult>('PUT', `${j(id)}/spec`, { spec_json, note }),
  validate: (id: string, spec_json?: string) =>
    call<{ ok: boolean; text: string }>('POST', `${j(id)}/spec/validate`, spec_json ? { spec_json } : undefined),
  tool: (id: string, name: string, args: Record<string, unknown> = {}) => call<ToolResult>('POST', `${j(id)}/tools/${name}`, args),
  lastRun: (id: string) => call<{ report: RunReport | null; text: string }>('GET', `${j(id)}/runs/last`),
  run: (id: string) => call<{ started: boolean }>('POST', `${j(id)}/runs`),
  declineRuns: (id: string) => call('DELETE', `${j(id)}/run-requests`),
  approve: (id: string, checkpoint: string, ref = '') => call<ToolResult>('POST', `${j(id)}/approve`, { checkpoint, ref }),
  answer: (id: string, question_id: string, reply: string) => call<ToolResult>('POST', `${j(id)}/answer`, { question_id, reply }),
  chatLog: (id: string) => call<ChatMsg[]>('GET', `${j(id)}/chat`),
  chat: (id: string, message: string, context?: ChatContext) =>
    call<{ reply: string; stopped: string; trace: TraceItem[]; run_request: RunRequest | null; tokens: number; proposal: Proposal | null }>('POST', `${j(id)}/chat`, { message, context }),
  stopChat: (id: string) => call<{ stopped: boolean }>('POST', `${j(id)}/chat/stop`),
  applyProposal: (id: string, pid: string) => call<ToolResult & { version: number }>('POST', `${j(id)}/proposals/${pid}/apply`),
  rejectProposal: (id: string, pid: string) => call<{ status: string }>('POST', `${j(id)}/proposals/${pid}/reject`),
  conversations: (id: string) => call<ConversationInfo[]>('GET', `${j(id)}/chat/conversations`),
  newConversation: (id: string) => call<{ archived: string | null }>('POST', `${j(id)}/chat/new`),
  openConversation: (id: string, cid: string) => call<{ opened: string }>('POST', `${j(id)}/chat/conversations/${cid}/open`),
  setWatch: (id: string, folder: string, role: string) => call('PUT', `${j(id)}/watch`, { folder, role }),
  scan: (id: string) => call<{ picked: { file: string; add: ToolResult; rebind: ToolResult }[] }>('POST', `${j(id)}/watch/scan`),
  events: (id: string) => new EventSource(`/api${j(id)}/events`),
  gates: (id: string) => call<{ gates: Gate[]; errors: string[] }>('GET', `${j(id)}/gates`),
  profile: (id: string, file: string, ref = '') =>
    call<Profile>('GET', `${j(id)}/profile?file=${encodeURIComponent(file)}&ref=${encodeURIComponent(ref)}`),
  nodes: () => call<NodeInfo[]>('GET', '/nodes'),
  settings: () => call<Settings>('GET', '/settings'),
  patchSpec: (id: string, patch: Record<string, unknown>, note: string) => call<ToolResult>('PATCH', `${j(id)}/spec`, { patch, note }),
  knowledge: (id: string) => call<Knowledge>('GET', `${j(id)}/knowledge`),
  patchKnowledge: (id: string, patch: Partial<Pick<Knowledge, 'brief' | 'glossary' | 'rules' | 'target_schema'>>) =>
    call<Knowledge>('PATCH', `${j(id)}/knowledge`, patch),
  planLoad: (id: string, body: { platform: string; output: string; database: string; schema: string; stage: string; existing_columns: string[] }) =>
    call<ToolResult>('POST', `${j(id)}/load/plan`, body),
  recordLoad: (id: string, body: { output: string; status: 'ok' | 'failed'; rows: number; note: string }) =>
    call<ToolResult>('POST', `${j(id)}/load/record`, body),
  scanLog: (id: string) => call<ScanEntry[]>('GET', `${j(id)}/scan-log`),
  setWatchFull: (id: string, folder: string, role: string, extensions: string[]) => call('PUT', `${j(id)}/watch`, { folder, role, extensions }),
  stopWatch: (id: string) => call('DELETE', `${j(id)}/watch`),
}
