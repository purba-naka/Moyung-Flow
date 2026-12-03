import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, connectivity, resetApiCache } from '../api'
import { ConnectivityBanner } from '../App'
import { RunningContext, useAsync, useRun } from '../lib'

beforeEach(() => resetApiCache())
afterEach(() => { vi.useRealTimers() })

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), { status: 200, ...init })

describe('api GET dedup + ETag', () => {
  it('concurrent identical GETs share one request', async () => {
    const f = vi.fn(async () => json({ a: 1 }))
    vi.stubGlobal('fetch', f)
    const [x, y] = await Promise.all([api.view('p'), api.view('p')])
    expect(f).toHaveBeenCalledTimes(1)
    expect(x).toBe(y)
  })

  it('sends If-None-Match and returns the same object on 304', async () => {
    const seen: (string | undefined)[] = []
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => {
      const inm = (init?.headers as Record<string, string> | undefined)?.['if-none-match']
      seen.push(inm)
      return inm ? new Response(null, { status: 304 }) : json({ n: 1 }, { headers: { etag: '"t1"' } })
    })
    vi.stubGlobal('fetch', f)
    const a = await api.view('p')
    const b = await api.view('p')
    expect(seen).toEqual([undefined, '"t1"'])
    expect(b).toBe(a)
  })

  it('retries a GET on network failure, then reports down; mutations are refused while down', async () => {
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async () => { n++; throw new TypeError('x') }))
    await expect(api.health()).rejects.toBeInstanceOf(ApiError)
    expect(n).toBe(3)
    expect(connectivity.isDown()).toBe(true)
    await expect(api.run('p')).rejects.toMatchObject({ status: 0 })
    expect(n).toBe(3)
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: true })))
    await api.health()
    expect(connectivity.isDown()).toBe(false)
  })
})

describe('useAsync stale-while-revalidate', () => {
  it('revisiting a loaded key shows its data at once, refreshing, no loading', async () => {
    const gate: Record<string, (v: string) => void> = {}
    let calls = 0
    const { result, rerender } = renderHook(({ k }) => useAsync(() => { calls++; return new Promise<string>((r) => { gate[k] = r }) }, [k]), { initialProps: { k: 'a' } })
    await act(async () => { gate.a('A') })
    rerender({ k: 'b' })
    await act(async () => { gate.b('B') })
    expect(result.current.data).toBe('B')
    rerender({ k: 'a' })
    expect(result.current.data).toBe('A')
    expect(result.current.loading).toBe(false)
    expect(result.current.refreshing).toBe(true)
    await act(async () => { gate.a('A2') })
    expect(result.current.data).toBe('A2')
    expect(result.current.refreshing).toBe(false)
    expect(calls).toBe(3)
  })
})

describe('useRun', () => {
  it('marks running before the request answers and undoes it on failure', async () => {
    const mark = vi.fn()
    let finish!: (r: Response) => void
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { finish = r })))
    const reload = vi.fn()
    const wrapper = ({ children }: { children: React.ReactNode }) => <RunningContext.Provider value={mark}>{children}</RunningContext.Provider>
    const { result } = renderHook(() => useRun({ id: 'p', spec_version: 2 }, reload), { wrapper })
    act(() => { void result.current[1]() })
    expect(mark).toHaveBeenCalledWith(true)
    expect(reload).not.toHaveBeenCalled()
    await act(async () => { finish(new Response(JSON.stringify({ detail: 'sibuk' }), { status: 409 })) })
    await waitFor(() => expect(mark).toHaveBeenLastCalledWith(false))
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads after success', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ started: true })))
    const reload = vi.fn()
    const { result } = renderHook(() => useRun({ id: 'p', spec_version: 2 }, reload))
    await act(async () => { await result.current[1]() })
    expect(reload).toHaveBeenCalled()
  })
})

describe('ConnectivityBanner', () => {
  it('appears when a GET fails at the network level and goes away on recovery', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('x') }))
    render(<ConnectivityBanner />)
    expect(screen.queryByRole('alert')).toBeNull()
    await act(async () => { await api.health().catch(() => {}) })
    expect(await screen.findByRole('alert')).toHaveTextContent('Tidak terhubung ke server')
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: true })))
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})
