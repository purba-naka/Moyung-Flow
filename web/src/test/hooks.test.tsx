import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setToastSink, toast, toastError, useAction, useAsync, useDebounced, useKey, useNow } from '../lib'

afterEach(() => {
  setToastSink(null)
  vi.useRealTimers()
})

describe('useAsync', () => {
  it('starts loading, then exposes data', async () => {
    const { result } = renderHook(() => useAsync(() => Promise.resolve(42), []))
    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.data).toBe(42))
    expect(result.current.loading).toBe(false)
    expect(result.current.error).toBeUndefined()
  })

  it('exposes an error and keeps previous data on reload failure', async () => {
    let fail = false
    const { result } = renderHook(() => useAsync(() => (fail ? Promise.reject(new Error('boom')) : Promise.resolve('ok')), []))
    await waitFor(() => expect(result.current.data).toBe('ok'))
    fail = true
    act(() => result.current.reload())
    await waitFor(() => expect((result.current.error as Error)?.message).toBe('boom'))
    expect(result.current.data).toBe('ok')
    expect(result.current.loading).toBe(false)
  })

  it('drops a late answer for old deps', async () => {
    const resolvers: Record<string, (v: string) => void> = {}
    const { result, rerender } = renderHook(({ k }) => useAsync(() => new Promise<string>((r) => { resolvers[k] = r }), [k]), { initialProps: { k: 'a' } })
    rerender({ k: 'b' })
    await act(async () => { resolvers.a('old') })
    expect(result.current.data).toBeUndefined()
    expect(result.current.loading).toBe(true)
    await act(async () => { resolvers.b('new') })
    expect(result.current.data).toBe('new')
  })
})

describe('toast', () => {
  it('info toast clears itself after the timeout', () => {
    vi.useFakeTimers()
    const sink = vi.fn()
    setToastSink(sink)
    toast('hai', { ms: 100 })
    expect(sink).toHaveBeenLastCalledWith({ text: 'hai', error: undefined })
    vi.advanceTimersByTime(100)
    expect(sink).toHaveBeenLastCalledWith(null)
  })

  it('error toast stays', () => {
    vi.useFakeTimers()
    const sink = vi.fn()
    setToastSink(sink)
    toast('rusak', { error: true })
    vi.advanceTimersByTime(10_000)
    expect(sink).toHaveBeenCalledTimes(1)
    expect(sink).toHaveBeenLastCalledWith({ text: 'rusak', error: true })
  })

  it.each([
    [new Error('pesan'), 'pesan'],
    ['teks', 'teks'],
    [null, 'null'],
  ])('toastError(%s) shows %s as an error', (e, want) => {
    const sink = vi.fn()
    setToastSink(sink)
    toastError(e)
    expect(sink).toHaveBeenCalledWith({ text: want, error: true })
  })

  it('does nothing without a sink', () => {
    expect(() => toast('x')).not.toThrow()
  })
})

describe('useAction', () => {
  it('returns true on success and false on failure with an error toast', async () => {
    const sink = vi.fn()
    setToastSink(sink)
    const { result } = renderHook(() => useAction())
    let ok: boolean | undefined
    await act(async () => { ok = await result.current[1](async () => {}) })
    expect(ok).toBe(true)
    await act(async () => { ok = await result.current[1](async () => { throw new Error('gagal') }) })
    expect(ok).toBe(false)
    expect(sink).toHaveBeenCalledWith({ text: 'gagal', error: true })
    expect(result.current[0]).toBe(false)
  })

  it('refuses a second run while busy', async () => {
    const { result } = renderHook(() => useAction())
    let release!: () => void
    let first!: Promise<boolean>
    act(() => { first = result.current[1](() => new Promise<void>((r) => { release = r })) })
    expect(result.current[0]).toBe(true)
    let second: boolean | undefined
    await act(async () => { second = await result.current[1](async () => {}) })
    expect(second).toBe(false)
    await act(async () => { release(); await first })
    expect(result.current[0]).toBe(false)
  })

  it('refuses a double submit in the same tick (before re-render)', async () => {
    const { result } = renderHook(() => useAction())
    const run = result.current[1]
    const fn = vi.fn(async () => {})
    let a!: Promise<boolean>, b!: Promise<boolean>
    await act(async () => { a = run(fn); b = run(fn); await Promise.all([a, b]) })
    expect(await a).toBe(true)
    expect(await b).toBe(false)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

describe('useDebounced and useNow', () => {
  it('useDebounced updates after the delay', () => {
    vi.useFakeTimers()
    const { result, rerender } = renderHook(({ v }) => useDebounced(v, 200), { initialProps: { v: 'a' } })
    rerender({ v: 'b' })
    expect(result.current).toBe('a')
    act(() => { vi.advanceTimersByTime(200) })
    expect(result.current).toBe('b')
  })

  it('useNow ticks', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const { result } = renderHook(() => useNow(1000))
    const first = result.current
    act(() => { vi.advanceTimersByTime(1000) })
    expect(result.current).toBe(first + 1000)
  })
})

function KeyProbe({ fn, enabled = true }: { fn: () => void; enabled?: boolean }) {
  useKey('r', fn, enabled)
  return (
    <div>
      <input aria-label="ketik" />
      <textarea aria-label="area" />
      <div role="dialog" aria-label="dlg"><button>di dialog</button></div>
    </div>
  )
}

describe('useKey', () => {
  it.each([
    [{ key: 'r' }, 1],
    [{ key: 'R' }, 1],
    [{ key: 'x' }, 0],
    [{ key: 'r', ctrlKey: true }, 0],
    [{ key: 'r', metaKey: true }, 0],
    [{ key: 'r', altKey: true }, 0],
  ])('keydown %j on body fires %i times', (init, n) => {
    const fn = vi.fn()
    render(<KeyProbe fn={fn} />)
    fireEvent.keyDown(document.body, init)
    expect(fn).toHaveBeenCalledTimes(n)
  })

  it.each([['ketik'], ['area'], ['di dialog']])('ignores keys typed inside %s', (name) => {
    const fn = vi.fn()
    render(<KeyProbe fn={fn} />)
    const el = screen.queryByLabelText(name) ?? screen.getByRole('button', { name })
    fireEvent.keyDown(el, { key: 'r' })
    expect(fn).not.toHaveBeenCalled()
  })

  it('does nothing when disabled', () => {
    const fn = vi.fn()
    render(<KeyProbe fn={fn} enabled={false} />)
    fireEvent.keyDown(document.body, { key: 'r' })
    expect(fn).not.toHaveBeenCalled()
  })
})
