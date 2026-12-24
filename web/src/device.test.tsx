import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { detectWeakDevice, isLite, LITE_KEY, readLiteSetting } from './device'
import { lodZoom, setLiteSetting, useLite, virtualizeAbove } from './deviceTuning'
import { manageStream, HIDDEN_CLOSE_MS } from './useStreamLifecycle'
import { KEEP_TABS, keep, nextKept } from './keepTabs'
import { LITE_KEEP_TABS } from './jobEvents'
import { setCopilotSelection, useCopilotSelection } from './selection'

afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers() })

describe('lite mode', () => {
  it('detection matrix', () => {
    expect(detectWeakDevice({ hardwareConcurrency: 8, deviceMemory: 8 })).toBe(false)
    expect(detectWeakDevice({ hardwareConcurrency: 4 })).toBe(true)
    expect(detectWeakDevice({ hardwareConcurrency: 8, deviceMemory: 4 })).toBe(true)
    expect(detectWeakDevice({ hardwareConcurrency: 8, connection: { saveData: true } })).toBe(true)
    expect(detectWeakDevice({})).toBe(false)
  })
  it('override beats detection and persists', () => {
    expect(isLite('on', { hardwareConcurrency: 16 })).toBe(true)
    expect(isLite('off', { hardwareConcurrency: 2 })).toBe(false)
    setLiteSetting('on'); expect(localStorage.getItem(LITE_KEY)).toBe('on'); expect(readLiteSetting()).toBe('on')
    setLiteSetting('auto'); expect(localStorage.getItem(LITE_KEY)).toBeNull()
  })
  it('thresholds and kept tabs', () => {
    expect(lodZoom(true)).toBe(0.55); expect(lodZoom(false)).toBe(0.45)
    expect(virtualizeAbove(true)).toBe(60); expect(virtualizeAbove(false)).toBe(150)
    let k = { id: 'a', tabs: ['flow'] as never[] } as ReturnType<typeof nextKept>
    keep.max = LITE_KEEP_TABS; k = nextKept(k, 'a', 'runs'); keep.max = KEEP_TABS
    expect(k.tabs).toEqual(['runs']); expect(KEEP_TABS).toBeGreaterThan(LITE_KEEP_TABS)
  })
  it('useLite follows the setting', () => {
    const C = () => <span>{useLite() ? 'lite' : 'full'}</span>
    setLiteSetting('off'); render(<C />)
    expect(screen.getByText('full')).toBeTruthy()
    act(() => setLiteSetting('on'))
    expect(screen.getByText('lite')).toBeTruthy()
  })
})

describe('manageStream', () => {
  const hide = (h: boolean) => { Object.defineProperty(document, 'hidden', { configurable: true, value: h }); document.dispatchEvent(new Event('visibilitychange')) }
  it('closes after 60 s hidden and reopens + resyncs on visible', () => {
    vi.useFakeTimers()
    const made: { close: ReturnType<typeof vi.fn> }[] = []
    const reopen = vi.fn()
    const stop = manageStream(() => { const s = { close: vi.fn() }; made.push(s); return s }, () => {}, reopen)
    hide(true); vi.advanceTimersByTime(HIDDEN_CLOSE_MS - 1)
    expect(made[0].close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1); expect(made[0].close).toHaveBeenCalledTimes(1)
    hide(false); expect(made).toHaveLength(2); expect(reopen).toHaveBeenCalledTimes(1)
    hide(true); vi.advanceTimersByTime(30_000); hide(false)
    expect(made).toHaveLength(2); expect(reopen).toHaveBeenCalledTimes(1)
    stop(); expect(made[1].close).toHaveBeenCalled()
  })
})

describe('copilot selection store', () => {
  it('notifies consumers only on change', () => {
    let renders = 0
    const C = () => { renders++; return <span>{useCopilotSelection()?.label ?? '-'}</span> }
    render(<C />)
    const n = renders
    act(() => setCopilotSelection({ id: 'a', label: 'A', kind: 'x' }))
    expect(renders).toBe(n + 1)
    act(() => setCopilotSelection({ id: 'a', label: 'A', kind: 'x' }))
    expect(renders).toBe(n + 1)
    act(() => setCopilotSelection(null))
  })
})
