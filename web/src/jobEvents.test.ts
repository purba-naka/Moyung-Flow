import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { api as Api } from './api'
import { watchJob } from './jobEvents'

class FakeSource {
  listeners = new Map<string, ((ev: Event) => void)[]>()
  onerror: (() => void) | null = null
  closed = false
  addEventListener(k: string, fn: (ev: Event) => void) { this.listeners.set(k, [...(this.listeners.get(k) ?? []), fn]) }
  close() { this.closed = true }
  emit(kind: string, data: object) { for (const fn of this.listeners.get(kind) ?? []) fn(new MessageEvent(kind, { data: JSON.stringify(data) })) }
}

function setup(known?: string) {
  const es = new FakeSource()
  const reload = vi.fn()
  const api = { events: () => es, health: () => Promise.resolve({}) } as unknown as typeof Api
  const stop = watchJob(api, 'j', { current: known }, reload)
  return { es, reload, stop }
}

describe('watchJob replay burst', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('a replayed history that ends on the token we already hold does not reload', () => {
    const { es, reload, stop } = setup('B')
    es.emit('spec_saved', { vtoken: 'A' })
    es.emit('approved', { vtoken: 'A2' })
    es.emit('run_finished', { vtoken: 'B' })
    vi.advanceTimersByTime(100)
    expect(reload).not.toHaveBeenCalled()
    stop()
  })

  it('a burst that ends on a different token reloads exactly once', () => {
    const { es, reload, stop } = setup('B')
    es.emit('spec_saved', { vtoken: 'B' })
    es.emit('run_finished', { vtoken: 'C' })
    vi.advanceTimersByTime(100)
    expect(reload).toHaveBeenCalledTimes(1)
    stop()
  })

  it('an event without a token always reloads, and so does one when we hold nothing yet', () => {
    const a = setup('B')
    a.es.emit('resync', {})
    vi.advanceTimersByTime(100)
    expect(a.reload).toHaveBeenCalledTimes(1)
    a.stop()
    const b = setup(undefined)
    b.es.emit('run_finished', { vtoken: 'B' })
    vi.advanceTimersByTime(100)
    expect(b.reload).toHaveBeenCalledTimes(1)
    b.stop()
  })
})
