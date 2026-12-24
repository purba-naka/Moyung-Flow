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
export type SendAddress = { platform: string; database: string; schema: string; stage: string }
/** A platform this server can send to by itself, and what it still needs. A secret is only set or not. */
export interface Warehouse {
  platform: string; name: string; ready: boolean
  driver: boolean; install: string; missing: string[]
  /** A send to a real account has been seen to work. */
  proven: boolean
  settings: { env: string; what: string; example: string; secret: boolean; optional: boolean; set: boolean }[]
  address: { database: string; schema: string; stage: string }
}
export interface ConnectionTest { ok: boolean; checks: { what: string; ok: boolean; text: string; detail?: string }[] }
export interface Job {
  id: string; title: string; files: FileRef[]; spec_version: number | null
  /** Which file stands for each source name right now (file id by role). */
  roles?: Record<string, string>
  pending: Pending[]; approvals: Record<string, Approval>
  policy: { checkpoints: Record<string, string> }
  runs: RunSummary[]; run_requests: RunRequest[]; running: boolean
  watch: { folder: string; role: string; seen: string[]; extensions?: string[]; last_scan?: string | null } | null
  loads: { output: string; platform: string; table: string; status: 'ok' | 'failed'; rows: number; note: string; at?: string; ref?: string }[]
  planned: { output: string; platform: string; table: string; ref: string } | null
  /** The send that is going on right now, with the step it is at. */
  sending?: { output: string; platform: string; phase: string; at: string } | null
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
  /** Rows in equal steps from min to max; numbers and dates only. */
  bins?: number[]
}
export interface FileRows {
  columns: { name: string; type: string }[]; rows: (string | number | boolean | null)[][]
  /** Place of each row in the table, from 1. */
  positions: number[]; matched: number; total: number
}
export interface FileTables {
  sheets: { id: string; name: string; hidden: boolean }[]; sheet: string | null
  tables: { ref: string; range: string; rows: number; columns: number }[]
}
/** A CSV that was misread, and the table after the fix, computed by the engine. */
export interface Repair {
  read_as: string[]; header: string[] | null; dropped: string[]; decimal: ',' | '.' | null
  numbers: { name: string; lost: [string, number][]; lost_total: number }[]
  columns: { name: string; type: string }[]; rows: (string | number | boolean | null)[][]; total: number
}
export interface OutputSample {
  output: string; format: string; columns: { name: string; type: string }[]; rows: (string | number | boolean | null)[][]
  positions: number[]; matched: number; total: number; basis: string
}
export interface TableSample {
  table: string; ref: string; profile?: ColumnProfile[]; columns: { name: string; type: string }[]; rows: (string | number | boolean | null)[][]; total: number
}
/** Columns of every table of an unsaved spec, and what still stops it from being saved. */
export interface DraftCheck { ok: boolean; issues: { where: string; message: string }[]; columns: Record<string, { name: string; type: string }[]> }
/** Rows of one table of an unsaved spec, with the row counts of the tables on the way to it. */
export interface DraftTable extends Omit<TableSample, 'ref' | 'profile'> { profile: ColumnProfile[]; nodes: NodeStat[] }
export interface OutputTotals {
  output: string; ref: string | null; rows: number; totals: Record<string, number>; steps: string[]
  sources: { source: string; file?: string; sha256?: string; totals?: Record<string, number>; skipped?: string }[]
  verify: RunReport['verify']
}
export type DownloadFormat = 'original' | 'csv' | 'xlsx'

export interface Profile {
  file: string; ref: string; label: string; sha256: string
  rows: number; duplicate_rows: number; key_candidates: string[][]; columns: ColumnProfile[]
}
export interface Knowledge {
  brief: string; glossary: Record<string, string>; rules: string[]; target_schema: Record<string, string> | null
  examples: { title: string; spec: string }[]; qa_log: { question: string; answer: string; ref: string | null }[]
}
/** What the co-pilot gets with every message, and how many entries of each part did not fit. */
export interface KnowledgeNotes { text: string; used: number; limit: number; left_out: Record<string, number> }
/** Something in the project's files only a person can explain. `sign` is answered with a rule, the others with a term. */
export interface DataQuestion {
  key: string; kind: 'code' | 'name' | 'vague' | 'sign'; file: string; column: string
  term?: string; rule?: string; sign?: string; rows?: number; seen?: string[]
}
export interface Settings {
  model: { MOYUNG_FLOW_MODEL: string; OPENAI_API_BASE: string; api_key_set: boolean }
  agent: { max_steps: number; max_parallel: number; token_budget: number }
  problems: string[]
  /** The .env lines that would solve the problems, as far as the server can tell. A key has no value. */
  fix?: string[]
  env_file?: string | null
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
  /** Seconds from a Retry-After header, when the server sent one. */
  retryAfter?: number
  constructor(status: number, message: string, retryAfter?: number) {
    super(message)
    this.status = status
    this.retryAfter = retryAfter
  }
}

/** LLM circuit breaker as reported by /api/health (and learned from a 503 llm_unavailable). */
export interface LlmHealth { state: 'closed' | 'open' | 'half_open'; failures: number; threshold: number; cooldown_s: number; retryAfter?: number }
let llm: LlmHealth | undefined
const llmListeners = new Set<() => void>()
function setLlm(v: LlmHealth | undefined) {
  if (llm?.state === v?.state && llm?.retryAfter === v?.retryAfter) return
  llm = v
  llmListeners.forEach((l) => l())
}
export const llmStatus = {
  get: () => llm,
  subscribe: (l: () => void) => { llmListeners.add(l); return () => { llmListeners.delete(l) } },
}

export interface RunsPage { runs: RunSummary[]; total: number; next_before: number | null }
export interface ChatPage { messages: ChatMsg[]; total: number; next_before: number | null }
export interface EndpointStat { endpoint: string; count: number; p50_ms: number | null; p95_ms: number | null; p99_ms: number | null; errors: number }
export interface Metrics {
  endpoints: EndpointStat[]
  recent_errors: { ts: number; route?: string; client?: string; message?: string }[]
  runs: { ts: number; job_id: string; seconds: number; status: string; trigger?: string; error?: string | null }[]
  llm: { calls: number; p50_s: number | null; p95_s: number | null; prompt_tokens: number; completion_tokens: number; errors: number }
}

/** Connectivity: down after a GET fails at the network level (after retries); up on any answer. */
let down = false
const listeners = new Set<() => void>()
function setDown(v: boolean) {
  if (down === v) return
  down = v
  listeners.forEach((l) => l())
}
export const connectivity = {
  isDown: () => down,
  subscribe: (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } },
}

const TIMEOUT_MS = 30_000
const RETRIES = 2
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const backoff = (n: number) => 250 * 2 ** n + Math.random() * 250

/** GET answers we keep per path for If-None-Match; a 304 hands back the same object. */
const etags = new Map<string, { etag: string; data: unknown }>()
const inflight = new Map<string, Promise<unknown>>()

async function once(method: string, path: string, body: unknown, extra?: Record<string, string>): Promise<Response> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS)
  try {
    const headers: Record<string, string> = { ...extra }
    if (!(body instanceof FormData) && body !== undefined) headers['content-type'] = 'application/json'
    return await fetch(`/api${path}`, {
      method,
      headers: Object.keys(headers).length ? headers : undefined,
      body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
      signal: ctl.signal,
    })
  } finally { clearTimeout(timer) }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const get = method === 'GET'
  if (!get && down) throw new ApiError(0, 'Tidak terhubung ke server. Coba lagi setelah koneksi pulih.')
  const known = get ? etags.get(path) : undefined
  let res: Response | undefined
  for (let n = 0; ; n++) {
    try {
      res = await once(method, path, body, known ? { 'if-none-match': known.etag } : undefined)
    } catch (e) {
      if (get && n < RETRIES) { await sleep(backoff(n)); continue }
      if (get) setDown(true)
      throw new ApiError(0, e instanceof DOMException && e.name === 'AbortError' ? 'Server tidak menjawab (timeout).' : 'Tidak terhubung ke server.')
    }
    if (get && n < RETRIES && [502, 503, 504].includes(res.status)) { await sleep(backoff(n)); continue }
    break
  }
  setDown(false)
  if (res.status === 304 && known) return known.data as T
  const text = await res.text()
  let data: unknown = null
  if (text) {
    try { data = JSON.parse(text) } catch { /* not JSON: a proxy page or plain text */ }
  }
  if (!res.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail
    const msg = typeof detail === 'string' ? detail : res.statusText
    const ra = Number(res.headers.get('retry-after'))
    if (res.status === 503 && msg.startsWith('llm_unavailable')) setLlm({ state: 'open', failures: 0, threshold: 0, cooldown_s: ra || 0, retryAfter: ra > 0 ? ra : undefined })
    throw new ApiError(res.status, msg, ra > 0 ? ra : undefined)
  }
  const etag = get ? res.headers.get('etag') : null
  if (etag) etags.set(path, { etag, data })
  return data as T
}

/** Concurrent identical GETs share one request. */
function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (method !== 'GET') return request<T>(method, path, body)
  const hit = inflight.get(path)
  if (hit) return hit as Promise<T>
  const p = request<T>(method, path).finally(() => inflight.delete(path))
  inflight.set(path, p)
  return p
}

/** Forget cached ETags (tests). */
export function resetApiCache() { etags.clear(); inflight.clear(); setDown(false); setLlm(undefined) }

const j = (id: string) => `/jobs/${encodeURIComponent(id)}`

export const api = {
  health: () => call<{ ok: boolean; user: string; model: string; llm?: Omit<LlmHealth, 'retryAfter'> }>('GET', '/health').then((h) => { setLlm(h.llm); return h }),
  jobs: () => call<JobListItem[]>('GET', '/jobs'),
  createJob: (id: string, title: string) => call('POST', '/jobs', { id, title }),
  upload: (id: string, file: File, role: string) => {
    const fd = new FormData()
    fd.append('file', file)
    return call<ToolResult>('POST', `${j(id)}/files?role=${encodeURIComponent(role)}`, fd)
  },
  flow: (id: string) => call<FlowGraph>('GET', `${j(id)}/flow`),
  spec: (id: string, version = 0) => call<{ version: number; text: string }>('GET', `${j(id)}/spec${version ? `?version=${version}` : ''}`),
  /** `base`: refused (409) when the saved version is not this one any more. */
  saveSpec: (id: string, spec_json: string, note = '', base?: number) => call<ToolResult>('PUT', `${j(id)}/spec`, { spec_json, note, ...(base === undefined ? {} : { base }) }),
  draftCheck: (id: string, spec_json: string) => call<DraftCheck>('POST', `${j(id)}/draft/check`, { spec_json }),
  draftTable: (id: string, spec_json: string, name: string) => call<DraftTable>('POST', `${j(id)}/draft/tables/${encodeURIComponent(name)}`, { spec_json }),
  validate: (id: string, spec_json?: string) =>
    call<{ ok: boolean; text: string }>('POST', `${j(id)}/spec/validate`, spec_json ? { spec_json } : undefined),
  tool: (id: string, name: string, args: Record<string, unknown> = {}) => call<ToolResult>('POST', `${j(id)}/tools/${name}`, args),
  lastRun: (id: string) => call<{ report: RunReport | null; text: string }>('GET', `${j(id)}/runs/last`),
  run: (id: string) => call<{ started: boolean }>('POST', `${j(id)}/runs`),
  declineRuns: (id: string) => call('DELETE', `${j(id)}/run-requests`),
  approve: (id: string, checkpoint: string, ref = '') => call<ToolResult>('POST', `${j(id)}/approve`, { checkpoint, ref }),
  answer: (id: string, question_id: string, reply: string) => call<ToolResult>('POST', `${j(id)}/answer`, { question_id, reply }),
  chatPage: (id: string, limit = 40, before?: number) =>
    call<ChatPage>('GET', `${j(id)}/chat/page?limit=${limit}${before == null ? '' : `&before=${before}`}`),
  runsPage: (id: string, limit = 50, before?: number) =>
    call<RunsPage>('GET', `${j(id)}/runs?limit=${limit}${before == null ? '' : `&before=${before}`}`),
  chat: (id: string, message: string, context?: ChatContext, planFirst?: boolean) =>
    call<{ reply: string; stopped: string; trace: TraceItem[]; run_request: RunRequest | null; tokens: number; proposal: Proposal | null }>('POST', `${j(id)}/chat`, { message, context, ...(planFirst === undefined ? {} : { plan_first: planFirst }) }),
  stopChat: (id: string) => call<{ stopped: boolean }>('POST', `${j(id)}/chat/stop`),
  applyProposal: (id: string, pid: string) => call<ToolResult & { version: number }>('POST', `${j(id)}/proposals/${pid}/apply`),
  rejectProposal: (id: string, pid: string) => call<{ status: string }>('POST', `${j(id)}/proposals/${pid}/reject`),
  conversations: (id: string) => call<ConversationInfo[]>('GET', `${j(id)}/chat/conversations`),
  newConversation: (id: string) => call<{ archived: string | null }>('POST', `${j(id)}/chat/new`),
  openConversation: (id: string, cid: string) => call<{ opened: string }>('POST', `${j(id)}/chat/conversations/${cid}/open`),
  scan: (id: string) => call<{ picked: { file: string; add: ToolResult; rebind: ToolResult }[] }>('POST', `${j(id)}/watch/scan`),
  events: (id: string) => new EventSource(`/api${j(id)}/events`),
  view: (id: string) => call<{ job: Job; gates: Gate[]; errors: string[]; vtoken: string }>('GET', `${j(id)}/view`),
  profile: (id: string, file: string, ref = '') =>
    call<Profile>('GET', `${j(id)}/profile?file=${encodeURIComponent(file)}&ref=${encodeURIComponent(ref)}`),
  fileTables: (id: string, file: string, sheet = '') => call<FileTables>('GET', `${j(id)}/files/${file}/tables${sheet ? `?sheet=${encodeURIComponent(sheet)}` : ''}`),
  sourceForRegion: (id: string, ref: string, role: string) =>
    call<ToolResult & { combined?: { sheets: string[]; source: Record<string, unknown> } }>(
      'POST', `${j(id)}/tools/source_for_region`, { region_id: ref, file_role: role },
    ),
  fileRows: (id: string, file: string, q: { ref: string; strategy: string; n: number; column?: string; where?: string }) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]))
    return call<FileRows>('GET', `${j(id)}/files/${file}/rows?${p}`)
  },
  fileRepair: (id: string, file: string) => call<{ found: Repair | null }>('GET', `${j(id)}/files/${file}/repair`),
  applyRepair: (id: string, file: string) => call<ToolResult>('POST', `${j(id)}/files/${file}/repair`),
  /** Rows of a source or step, computed again from the last run; nothing in the project changes. */
  tableSample: (id: string, name: string, n = 50) => call<TableSample>('GET', `${j(id)}/tables/${encodeURIComponent(name)}/sample?n=${n}`),
  outputSample: (id: string, name: string, q: { strategy?: string; n?: number; column?: string; where?: string } = {}) => {
    const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)]))
    return call<OutputSample>('GET', `${j(id)}/outputs/${encodeURIComponent(name)}/sample?${p}`)
  },
  outputProfile: (id: string, name: string) => call<Profile>('GET', `${j(id)}/outputs/${encodeURIComponent(name)}/profile`),
  outputTotals: (id: string, name: string) => call<OutputTotals>('GET', `${j(id)}/outputs/${encodeURIComponent(name)}/totals`),
  /** A plain link: the browser downloads it with its own progress and file name. */
  outputDownloadUrl: (id: string, name: string, format: DownloadFormat) => `/api${j(id)}/outputs/${encodeURIComponent(name)}/download?format=${format}`,
  settings: () => call<Settings>('GET', '/settings'),
  patchSpec: (id: string, patch: Record<string, unknown>, note: string) => call<ToolResult>('PATCH', `${j(id)}/spec`, { patch, note }),
  knowledgeNotes: (id: string) => call<KnowledgeNotes>('GET', `${j(id)}/knowledge/notes`),
  knowledgeQuestions: (id: string) => call<DataQuestion[]>('GET', `${j(id)}/knowledge/questions`),
  knowledge: (id: string) => call<Knowledge>('GET', `${j(id)}/knowledge`),
  patchKnowledge: (id: string, patch: Partial<Pick<Knowledge, 'brief' | 'glossary' | 'rules' | 'target_schema'>>) =>
    call<Knowledge>('PATCH', `${j(id)}/knowledge`, patch),
  planLoad: (id: string, body: { platform: string; output: string; database: string; schema: string; stage: string; existing_columns: string[] }) =>
    call<ToolResult>('POST', `${j(id)}/load/plan`, body),
  warehouses: () => call<Warehouse[]>('GET', '/warehouse'),
  testWarehouse: (body: SendAddress) => call<ConnectionTest>('POST', '/warehouse/test', body),
  /** Only says that it started; how it went is a new entry in `job.loads`. */
  sendLoad: (id: string, body: SendAddress & { output: string }) => call('POST', `${j(id)}/load/send`, body),
  recordLoad: (id: string, body: { output: string; status: 'ok' | 'failed'; rows: number; note: string }) =>
    call<ToolResult>('POST', `${j(id)}/load/record`, body),
  scanLog: (id: string) => call<ScanEntry[]>('GET', `${j(id)}/scan-log`),
  setWatchFull: (id: string, folder: string, role: string, extensions: string[]) => call('PUT', `${j(id)}/watch`, { folder, role, extensions }),
  /** Whether the watched folder can still be read, and how many of its files are of an accepted kind. */
  watchFolder: (id: string) => call<{ found: boolean; files: number }>('GET', `${j(id)}/watch/folder`),
  stopWatch: (id: string) => call('DELETE', `${j(id)}/watch`),
}
