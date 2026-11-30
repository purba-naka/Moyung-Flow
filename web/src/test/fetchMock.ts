import { vi } from 'vitest'

export type Route = { method?: string; path: string | RegExp; status?: number; body?: unknown }

/** Stub global fetch with a route table. Unknown routes answer 404 so a test never hits the
 * network by accident. `calls` records every request, body parsed when it is JSON. */
export function mockFetch(routes: Route[]) {
  const calls: { method: string; url: string; body: unknown }[] = []
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = (init?.method ?? 'GET').toUpperCase()
    let body: unknown = init?.body
    if (typeof body === 'string') { try { body = JSON.parse(body) } catch { /* raw */ } }
    calls.push({ method, url, body })
    const hit = routes.find((r) => (r.method ?? 'GET').toUpperCase() === method
      && (typeof r.path === 'string' ? url.split('?')[0] === r.path : r.path.test(url)))
    const status = hit ? hit.status ?? 200 : 404
    const payload = hit ? hit.body : { detail: `no mock for ${method} ${url}` }
    return new Response(payload === undefined ? '' : JSON.stringify(payload), { status, statusText: status === 200 ? 'OK' : 'ERR' })
  })
  vi.stubGlobal('fetch', fn)
  return { fn, calls }
}
