import type { Gate, RunRequest, RunSummary, SpecChange } from '../../api'

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string }

/** Line diff of two small texts (a spec section): LCS, so unchanged lines stay unmarked. */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before ? before.split('\n') : []
  const b = after ? after.split('\n') : []
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  }
  const out: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { out.push({ kind: 'same', text: a[i] }); i++; j++ }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: 'del', text: a[i++] })
    else out.push({ kind: 'add', text: b[j++] })
  }
  while (i < a.length) out.push({ kind: 'del', text: a[i++] })
  while (j < b.length) out.push({ kind: 'add', text: b[j++] })
  return out
}

const pretty = (v: unknown) => (v === null || v === undefined ? '' : JSON.stringify(v, null, 2))

/** The diff of one changed part: removed parts show only what went, added parts only what came. */
export function changeDiff(c: Pick<SpecChange, 'before' | 'after'>): DiffLine[] {
  return lineDiff(pretty(c.before), pretty(c.after))
}

const NODE_PREFIX: Record<string, string> = { sources: 'src', steps: 'step', outputs: 'out', checks: 'check' }

export type ValidationProblem = { where: string; message: string; nodeId: string | null }

/** Errors of a validation text (`  steps.a: message`); warnings and the summary line are left out. */
export function validationProblems(text: string): ValidationProblem[] {
  const out: ValidationProblem[] = []
  for (const line of text.split('\n')) {
    const m = /^\s{2}((sources|steps|outputs|checks)\.([^\s:]+)): (.*)$/.exec(line)
    if (!m) continue
    out.push({ where: m[1], message: m[4], nodeId: `${NODE_PREFIX[m[2]]}:${m[3]}` })
  }
  return out
}

export type ApprovalStatus = { state: 'pending' | 'approved'; checkpoint: string } | null

/** Whether the spec version a proposal became still waits for a person's approval. */
export function specApproval(gates: Gate[], appliedVersion: number | undefined, currentVersion: number | null): ApprovalStatus {
  if (appliedVersion == null || appliedVersion !== currentVersion) return null
  const g = gates.find((x) => x.checkpoint === 'after_spec')
  if (!g) return null
  if (g.blocking) return { state: 'pending', checkpoint: g.checkpoint }
  return g.approval ? { state: 'approved', checkpoint: g.checkpoint } : null
}

/** The run a run request led to: the first run of that spec version after the request was made. */
export function runForRequest(runs: RunSummary[], req: RunRequest): RunSummary | null {
  if (req.spec_version == null) return null
  const since = req.at ? Date.parse(req.at) : 0
  return runs.find((r) => r.ref === `v${req.spec_version}` && Date.parse(r.at) >= since - 1000) ?? null
}
