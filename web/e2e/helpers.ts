import { expect, type APIRequestContext, type Page, type TestInfo, type Locator } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PYTHON = process.env.MOYUNG_FLOW_PYTHON
  ?? (process.platform === 'win32' ? '..\\.venv\\Scripts\\python.exe' : '../.venv/bin/python')
export const API = `http://127.0.0.1:${process.env.MF_E2E_API_PORT ?? 8765}/api`

export const SALES_CSV = 'Item,Qty\npen,2\nink,1\npad,3\n'
export const SALES_EXTRA_CSV = 'Item,Qty,Extra\npen,2,x\nink,4,y\n'

export type Spec = Record<string, unknown>

export const SIMPLE_SPEC: Spec = {
  sources: { sales: { kind: 'csv', file_role: 'sales' } },
  steps: [{ id: 'big', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 1' } }],
  checks: { qty_ok: { kind: 'not_null', table: 'big', columns: ['Qty'] } },
  outputs: { big_out: { input: 'big' } },
}

export const PARTIAL_SPEC: Spec = {
  sources: { sales: { kind: 'csv', file_role: 'sales' } },
  steps: [
    { id: 'big', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 1' } },
    { id: 'all', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 0' } },
  ],
  checks: { few: { kind: 'row_count', table: 'big', min: 10 } },
  outputs: { big_out: { input: 'big' }, all_out: { input: 'all' } },
}

export const LOAD_SPEC: Spec = {
  sources: { sales: { kind: 'csv', file_role: 'sales' } },
  steps: [{ id: 'all', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 0' } }],
  outputs: { all_out: { input: 'all', load: { table: 'T_ALL', mode: 'merge', keys: ['Item'] } } },
}

export function jobId(info: TestInfo): string {
  const slug = info.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36)
  return `e2e-${slug}-${Date.now().toString(36)}`.slice(0, 64)
}

async function ok(res: Awaited<ReturnType<APIRequestContext['get']>>, what: string) {
  if (!res.ok()) throw new Error(`${what}: ${res.status()} ${await res.text()}`)
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

export async function createJob(request: APIRequestContext, id: string, title = 'E2E') {
  return ok(await request.post(`${API}/jobs`, { data: { id, title } }), 'createJob')
}

export async function upload(request: APIRequestContext, job: string, name: string, content: string | Buffer, role: string) {
  const buffer = typeof content === 'string' ? Buffer.from(content, 'utf-8') : content
  return ok(await request.post(`${API}/jobs/${job}/files?role=${encodeURIComponent(role)}`, {
    multipart: { file: { name, mimeType: 'application/octet-stream', buffer } },
  }), 'upload')
}

export async function saveSpec(request: APIRequestContext, job: string, spec: Spec, note = 'e2e') {
  return ok(await request.put(`${API}/jobs/${job}/spec`, { data: { spec_json: JSON.stringify(spec), note } }), 'saveSpec')
}

export async function approve(request: APIRequestContext, job: string, checkpoint: string, ref = '') {
  return ok(await request.post(`${API}/jobs/${job}/approve`, { data: { checkpoint, ref } }), 'approve')
}

export type Gate = { checkpoint: string; blocking: boolean; ref: string | null; blocks: 'run' | 'load'; reason: string }

export async function gates(request: APIRequestContext, job: string): Promise<Gate[]> {
  return (await ok(await request.get(`${API}/jobs/${job}/gates`), 'gates')).gates
}

export async function getJob(request: APIRequestContext, job: string) {
  return ok(await request.get(`${API}/jobs/${job}`), 'getJob')
}

export async function approveBlocking(request: APIRequestContext, job: string, blocks: 'run' | 'load' | 'any' = 'run') {
  for (const g of await gates(request, job)) {
    if (g.blocking && (blocks === 'any' || g.blocks === blocks)) await approve(request, job, g.checkpoint, g.ref ?? '')
  }
}

export async function waitIdle(request: APIRequestContext, job: string, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!(await getJob(request, job)).running) return
    await pollPause()
  }
  throw new Error(`run of ${job} did not finish in ${timeoutMs} ms`)
}

export async function runAndWait(request: APIRequestContext, job: string, timeoutMs = 20_000) {
  const before = (await getJob(request, job)).runs.length
  const started = await ok(await request.post(`${API}/jobs/${job}/runs`), 'run')
  await waitIdle(request, job, timeoutMs)
  const after = await getJob(request, job)
  return { started, job: after, ran: after.runs.length > before }
}

export function pollPause() {
  return new Promise((r) => setTimeout(r, 100))
}

export async function jobWithSpec(request: APIRequestContext, id: string, spec: Spec = SIMPLE_SPEC) {
  await createJob(request, id)
  await upload(request, id, 'sales.csv', SALES_CSV, 'sales')
  await saveSpec(request, id, spec)
}

export async function goJob(page: Page, id: string, tab = 'flow') {
  await page.goto(`/#/${id}/${tab}`)
  await expect(page.getByRole('navigation', { name: 'Halaman proyek' })).toBeVisible()
}

export function node(page: Page, id: string) {
  return page.locator(`.react-flow__node[data-id="${id}"]`)
}

export function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
  // The one-time /api/metrics probe 404s when MOYUNG_FLOW_METRICS is off; Chrome logs every failed fetch, so that expected line is not an app error.
  page.on('console', (m) => { if (m.type() === 'error' && !m.location().url.endsWith('/api/metrics')) errors.push(`console: ${m.text()}`) })
  return errors
}

/** Builds a real .xlsx with openpyxl (already a dependency of the backend) so Excel journeys use a genuine workbook. */
export function makeXlsx(pythonBody: string): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'mf-e2e-xlsx-'))
  const out = join(dir, 'book.xlsx')
  const code = `import sys\nfrom openpyxl import Workbook\nwb = Workbook()\nws = wb.active\n${pythonBody}\nwb.save(sys.argv[1])\n`
  try {
    execFileSync(PYTHON, ['-c', code, out], { stdio: 'pipe' })
    return readFileSync(out)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export const MESSY_XLSX = `
ws.title = 'Produksi'
ws['A1'] = 'LAPORAN PRODUKSI 2026'
ws.append([])
ws.append(['Pabrik', 'Produk', 'Jan', 'Feb'])
for r in [['PKG', 'Urea', 100, 120], ['PKG', 'NPK', 80, 90], ['PIM', 'Urea', 70, 60]]:
    ws.append(r)
ws.append(['Total', None, 250, 270])
`

/** The panel under the canvas on Alur: rows, runs and what waits for a person. */
export const dock = (page: Page) => page.getByRole('region', { name: 'Panel data' })
export const runSummary = (page: Page) => dock(page).getByRole('group', { name: 'Ringkasan eksekusi' })
export const runTable = (page: Page) => dock(page).getByRole('table', { name: 'Hasil per tabel' })
/** The line of one table in it. */
export const runLine = (page: Page, name: string) => runTable(page).locator('[data-state]').filter({ has: page.locator('[role=cell]:first-child').getByText(name, { exact: true }) })
export const runHistory = (page: Page) => dock(page).getByRole('navigation', { name: 'Riwayat eksekusi' })

/** Goes to a tab of that panel, from whatever project page is open. */
export async function dockTab(page: Page, name: 'Data' | 'Eksekusi' | 'Persetujuan') {
  const alur = page.getByRole('navigation', { name: 'Halaman proyek' }).getByRole('link', { name: /^Alur/ })
  if (await alur.getAttribute('aria-current') !== 'page') await alur.click()
  await dock(page).getByRole('tab', { name: new RegExp(`^${name}`) }).click()
}

/** A run of `ref` has ended and the panel shows how it went. */
export async function expectRun(page: Page, ref: string, outcome: string) {
  await expect(dock(page)).toContainText(ref, { timeout: 20_000 })
  await expect(runSummary(page)).toContainText(outcome, { timeout: 20_000 })
}

/** A waiting decision, picked from the list when another one is shown. */
export async function openDecision(page: Page, name: string | RegExp) {
  const card = page.getByRole('article', { name })
  await expect(page.getByRole('article').first()).toBeVisible()
  if (!(await card.isVisible())) {
    for (const b of await page.getByRole('navigation', { name: 'Menunggu keputusan' }).getByRole('button').all()) {
      await b.click()
      if (await card.isVisible()) break
    }
  }
  await expect(card).toBeVisible()
  return card
}

/** Decisions the way the panel asks for them. A version with one approval waiting is called the pipeline. */
export const CHECKPOINT_TASK: Record<string, string | RegExp> = {
  after_propose_datasets: /^Setujui (dataset|pipeline)/, after_spec: 'Setujui pipeline', on_rebind_drift: 'Terima perubahan struktur sumber?',
  after_run: 'Pakai hasil eksekusi terakhir?', before_load: 'Izinkan pemuatan data', accept_exclusions: 'Setujui kolom yang tidak dipakai?',
}

/** Something that slides in has to stand still before it is measured or grabbed. */
export async function settled(l: Locator) {
  await l.evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished.catch(() => {}))))
}
