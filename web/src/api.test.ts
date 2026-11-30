import { describe, expect, it, vi } from 'vitest'
import { api, ApiError } from './api'
import { mockFetch } from './test/fetchMock'

type Case = [string, () => Promise<unknown>, string, string, unknown]

const cases: Case[] = [
  ['health', () => api.health(), 'GET', '/api/health', undefined],
  ['jobs', () => api.jobs(), 'GET', '/api/jobs', undefined],
  ['createJob', () => api.createJob('rkap', 'RKAP 2026'), 'POST', '/api/jobs', { id: 'rkap', title: 'RKAP 2026' }],
  ['job', () => api.job('a b/c'), 'GET', '/api/jobs/a%20b%2Fc', undefined],
  ['flow', () => api.flow('rkap'), 'GET', '/api/jobs/rkap/flow', undefined],
  ['spec', () => api.spec('rkap'), 'GET', '/api/jobs/rkap/spec', undefined],
  ['saveSpec', () => api.saveSpec('rkap', '{}', 'catatan'), 'PUT', '/api/jobs/rkap/spec', { spec_json: '{}', note: 'catatan' }],
  ['saveSpec default note', () => api.saveSpec('rkap', '{}'), 'PUT', '/api/jobs/rkap/spec', { spec_json: '{}', note: '' }],
  ['validate saved', () => api.validate('rkap'), 'POST', '/api/jobs/rkap/spec/validate', undefined],
  ['validate draft', () => api.validate('rkap', '{"a":1}'), 'POST', '/api/jobs/rkap/spec/validate', { spec_json: '{"a":1}' }],
  ['tool', () => api.tool('rkap', 'workbook_map', { file: 'F1' }), 'POST', '/api/jobs/rkap/tools/workbook_map', { file: 'F1' }],
  ['tool default args', () => api.tool('rkap', 'list_files'), 'POST', '/api/jobs/rkap/tools/list_files', {}],
  ['lastRun', () => api.lastRun('rkap'), 'GET', '/api/jobs/rkap/runs/last', undefined],
  ['run', () => api.run('rkap'), 'POST', '/api/jobs/rkap/runs', undefined],
  ['declineRuns', () => api.declineRuns('rkap'), 'DELETE', '/api/jobs/rkap/run-requests', undefined],
  ['approve', () => api.approve('rkap', 'after_spec', 'v2'), 'POST', '/api/jobs/rkap/approve', { checkpoint: 'after_spec', ref: 'v2' }],
  ['approve default ref', () => api.approve('rkap', 'after_spec'), 'POST', '/api/jobs/rkap/approve', { checkpoint: 'after_spec', ref: '' }],
  ['answer', () => api.answer('rkap', 'q1', 'ya'), 'POST', '/api/jobs/rkap/answer', { question_id: 'q1', reply: 'ya' }],
  ['chatLog', () => api.chatLog('rkap'), 'GET', '/api/jobs/rkap/chat', undefined],
  ['chat', () => api.chat('rkap', 'halo'), 'POST', '/api/jobs/rkap/chat', { message: 'halo' }],
  ['setWatch', () => api.setWatch('rkap', 'D:\\in', 'rkap'), 'PUT', '/api/jobs/rkap/watch', { folder: 'D:\\in', role: 'rkap' }],
  ['setWatchFull', () => api.setWatchFull('rkap', 'D:\\in', 'rkap', ['.csv']), 'PUT', '/api/jobs/rkap/watch', { folder: 'D:\\in', role: 'rkap', extensions: ['.csv'] }],
  ['stopWatch', () => api.stopWatch('rkap'), 'DELETE', '/api/jobs/rkap/watch', undefined],
  ['scan', () => api.scan('rkap'), 'POST', '/api/jobs/rkap/watch/scan', undefined],
  ['scanLog', () => api.scanLog('rkap'), 'GET', '/api/jobs/rkap/scan-log', undefined],
  ['gates', () => api.gates('rkap'), 'GET', '/api/jobs/rkap/gates', undefined],
  ['profile', () => api.profile('rkap', 'F1', 'F1.S1.R1'), 'GET', '/api/jobs/rkap/profile?file=F1&ref=F1.S1.R1', undefined],
  ['profile default ref', () => api.profile('rkap', 'F 1'), 'GET', '/api/jobs/rkap/profile?file=F%201&ref=', undefined],
  ['nodes', () => api.nodes(), 'GET', '/api/nodes', undefined],
  ['settings', () => api.settings(), 'GET', '/api/settings', undefined],
  ['patchSpec', () => api.patchSpec('rkap', { steps: [] }, 'n'), 'PATCH', '/api/jobs/rkap/spec', { patch: { steps: [] }, note: 'n' }],
  ['knowledge', () => api.knowledge('rkap'), 'GET', '/api/jobs/rkap/knowledge', undefined],
  ['patchKnowledge', () => api.patchKnowledge('rkap', { rules: ['a'] }), 'PATCH', '/api/jobs/rkap/knowledge', { rules: ['a'] }],
  ['planLoad', () => api.planLoad('rkap', { platform: 'snowflake', output: 'o', database: 'd', schema: 's', stage: '@st', existing_columns: ['a INT'] }),
    'POST', '/api/jobs/rkap/load/plan', { platform: 'snowflake', output: 'o', database: 'd', schema: 's', stage: '@st', existing_columns: ['a INT'] }],
  ['recordLoad', () => api.recordLoad('rkap', { output: 'o', status: 'ok', rows: 5, note: '' }), 'POST', '/api/jobs/rkap/load/record', { output: 'o', status: 'ok', rows: 5, note: '' }],
]

describe('api client', () => {
  it.each(cases)('%s sends the right method, url and body', async (_n, fn, method, url, body) => {
    const { calls, fn: f } = mockFetch([{ method, path: /./, body: { ok: true } }])
    await expect(fn()).resolves.toEqual({ ok: true })
    expect(calls).toEqual([{ method, url, body }])
    const init = f.mock.calls[0][1] as RequestInit
    expect(init.headers).toEqual(body === undefined ? undefined : { 'content-type': 'application/json' })
  })

  it('upload sends FormData without a json content-type and encodes the role', async () => {
    const { fn } = mockFetch([{ method: 'POST', path: /./, body: { text: 'added F1' } }])
    const file = new File(['a,b\n1,2'], 'rkap.csv', { type: 'text/csv' })
    await expect(api.upload('rkap', file, 'rkap data')).resolves.toEqual({ text: 'added F1' })
    const [url, init] = fn.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/jobs/rkap/files?role=rkap%20data')
    expect(init.headers).toBeUndefined()
    expect(init.body).toBeInstanceOf(FormData)
    expect((init.body as FormData).get('file')).toBeInstanceOf(File)
  })

  it('events opens an EventSource on the job stream', () => {
    const es = api.events('a b') as unknown as { url: string }
    expect(es.url).toBe('/api/jobs/a%20b/events')
  })

  it.each([
    [400, { detail: 'spec tidak valid' }, 'spec tidak valid'],
    [404, { detail: 'job not found' }, 'job not found'],
    [409, { detail: { msg: 'structured' } }, 'ERR'],
    [500, undefined, 'ERR'],
  ])('status %i with body %j throws ApiError carrying status and message %j', async (status, body, msg) => {
    mockFetch([{ path: '/api/health', status, body }])
    const err = await api.health().catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toBeInstanceOf(Error)
    expect(err.status).toBe(status)
    expect(err.message).toBe(msg)
  })

  it('returns null for an empty 204 body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))
    await expect(api.declineRuns('rkap')).resolves.toBeNull()
  })

  it('BUG-F004: a non-JSON error body (proxy 502 HTML) surfaces as ApiError with the status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Bad Gateway</html>', { status: 502, statusText: 'Bad Gateway' })))
    const err = await api.health().catch((e) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(502)
  })

  it('ApiError keeps status and message', () => {
    const e = new ApiError(418, 'teapot')
    expect([e.status, e.message]).toEqual([418, 'teapot'])
  })
})
