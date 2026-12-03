import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test'

export const API = process.env.MF_PERF_API ?? 'http://127.0.0.1:8775/api'

const SPEC = {
  sources: { sales: { kind: 'csv', file_role: 'sales' } },
  steps: [
    { id: 'big', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 1' } },
    { id: 'all', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 0' } },
  ],
  checks: { qty_ok: { kind: 'not_null', table: 'big', columns: ['Qty'] } },
  outputs: { big_out: { input: 'big' }, all_out: { input: 'all' } },
}
const CSV = 'Item,Qty\n' + Array.from({ length: 400 }, (_, i) => `item${i % 9},${i % 7}`).join('\n') + '\n'

export function perfId(info: TestInfo) {
  return `perf-${info.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30)}-${Date.now().toString(36)}`
}

async function ok(res: Awaited<ReturnType<APIRequestContext['get']>>, what: string) {
  if (!res.ok()) throw new Error(`${what}: ${res.status()} ${await res.text()}`)
  const t = await res.text()
  return t ? JSON.parse(t) : null
}

/** Project with spec, approved and run once (so binds exist and gates does real rebind work). */
export async function seededProject(request: APIRequestContext, id: string) {
  await ok(await request.post(`${API}/jobs`, { data: { id, title: id } }), 'create')
  await ok(await request.post(`${API}/jobs/${id}/files?role=sales`, {
    multipart: { file: { name: 'sales.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) } },
  }), 'upload')
  await ok(await request.put(`${API}/jobs/${id}/spec`, { data: { spec_json: JSON.stringify(SPEC), note: 'perf' } }), 'spec')
  for (const g of (await ok(await request.get(`${API}/jobs/${id}/gates`), 'gates')).gates)
    if (g.blocking && g.blocks === 'run')
      await ok(await request.post(`${API}/jobs/${id}/approve`, { data: { checkpoint: g.checkpoint, ref: g.ref ?? '' } }), 'approve')
  await ok(await request.post(`${API}/jobs/${id}/runs`), 'run')
  for (let i = 0; i < 200; i++) {
    if (!(await ok(await request.get(`${API}/jobs/${id}`), 'job')).running) return
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('run did not finish')
}

/** Records every /api request (method + path, query stripped) the page makes. */
export function recordApi(page: Page) {
  const calls: string[] = []
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.pathname.startsWith('/api/')) calls.push(`${r.method()} ${u.pathname}`)
  })
  return {
    calls,
    count: (re: RegExp) => calls.filter((c) => re.test(c)).length,
    nonStream: () => calls.filter((c) => !c.endsWith('/events')),
  }
}

export async function openFlow(page: Page, id: string) {
  await page.goto(`/#/${id}/flow`)
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await page.waitForTimeout(1500) // let debounced/lazy fetches settle; counts are taken after this
}
