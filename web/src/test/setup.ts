import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

afterEach(() => {
  localStorage.clear()
  cleanup()
  vi.unstubAllGlobals()
  location.hash = ''
})

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver

class EventSourceStub {
  url: string
  constructor(url: string) { this.url = url }
  addEventListener() {}
  removeEventListener() {}
  close() {}
}
globalThis.EventSource ??= EventSourceStub as unknown as typeof EventSource

if (!globalThis.matchMedia) {
  globalThis.matchMedia = ((q: string) => ({
    matches: false, media: q, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof matchMedia
}
Element.prototype.scrollIntoView ??= function scrollIntoView() {}

// Lite mode follows the CPU count; pin it so tests do not depend on the machine (CI runners have 2-4 cores).
Object.defineProperty(navigator, 'hardwareConcurrency', { value: 8, configurable: true })
