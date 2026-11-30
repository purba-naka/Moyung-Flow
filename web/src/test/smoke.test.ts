import { describe, expect, it } from 'vitest'
import { mockFetch } from './fetchMock'

describe('test harness', () => {
  it('routes fetch and records calls', async () => {
    const { calls } = mockFetch([{ path: '/api/health', body: { ok: true } }])
    expect(await (await fetch('/api/health')).json()).toEqual({ ok: true })
    expect((await fetch('/api/nope')).status).toBe(404)
    expect(calls.map((c) => c.url)).toEqual(['/api/health', '/api/nope'])
  })
})
