import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Job } from './api'
import App from './App'
import { mockFetch, type Route } from './test/fetchMock'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 3, pending: [{ id: 'q1', kind: 'confirm', question: 'Lanjut?', options: [], ref: null }],
  approvals: {}, policy: { checkpoints: {} }, runs: [], run_requests: [{ reason: 'x' }], running: false, watch: null, loads: [], planned: null,
  has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})

const BASE: Route[] = [
  { path: '/api/health', body: { ok: true, user: 'budi', model: 'm' } },
  { path: '/api/jobs', body: [{ id: 'rkap', title: 'RKAP' }, { id: 'lain', title: 'Proyek lain' }] },
  { path: '/api/jobs/rkap', body: job() },
  { path: '/api/jobs/rkap/view', body: { job: job(), gates: [], errors: [], vtoken: 'v1' } },
  { path: '/api/jobs/rkap/gates', body: { gates: [], errors: [] } },
  { path: '/api/jobs/lain', body: job({ id: 'lain', pending: [], run_requests: [] }) },
  { path: '/api/jobs/lain/view', body: { job: job({ id: 'lain', pending: [], run_requests: [] }), gates: [], errors: [], vtoken: 'v1' } },
  { path: '/api/jobs/lain/gates', body: { gates: [], errors: [] } },
  { path: '/api/jobs/rkap/knowledge', body: { brief: '', glossary: {}, rules: [], target_schema: null, examples: [], qa_log: [] } },
  { path: '/api/jobs/rkap/runs/last', body: { report: null, text: '' } },
  { path: '/api/jobs/rkap/flow', body: { nodes: [], edges: [] } },
  { path: '/api/jobs/rkap/spec', body: { version: null, text: '' } },
  { path: '/api/settings', body: { model: { MOYUNG_FLOW_MODEL: 'm', OPENAI_API_BASE: '', api_key_set: true }, agent: { max_steps: 1, max_parallel: 1, token_budget: 1 }, workspace: {}, never_for_models: [], subagents: {}, watch_extensions: [] } },
]

function start(hash: string, routes: Route[] = BASE) {
  location.hash = hash
  const m = mockFetch(routes)
  const user = userEvent.setup()
  render(<App />)
  return { user, ...m }
}

const tabLink = (name: string) => within(screen.getByRole('navigation', { name: 'Halaman proyek' })).getByRole('link', { name: new RegExp(`^${name}`) })

describe('App routing', () => {
  it.each([[''], ['#/']])('%j shows the project list with the user avatar', async (hash) => {
    start(hash)
    expect(await screen.findByRole('heading', { name: 'Proyek' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Proyek' })).toHaveAttribute('aria-current', 'page')
    expect(await screen.findByRole('img', { name: 'Masuk sebagai budi' })).toHaveTextContent('B')
  })

  it('#/settings shows settings and marks the nav link current', async () => {
    start('#/settings')
    expect(await screen.findByRole('heading', { name: 'Pengaturan' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Pengaturan' })).toHaveAttribute('aria-current', 'page')
  })

  it.each([
    ['#/rkap/runs', 'Alur'],
    ['#/rkap/approvals', 'Alur'],
    ['#/rkap/knowledge', 'Pengetahuan'],
    ['#/rkap/bogus', 'Alur'],
    ['#/rkap', 'Alur'],
  ])('%s opens the job with tab %s current', async (hash, tab) => {
    start(hash)
    await waitFor(() => expect(tabLink(tab)).toHaveAttribute('aria-current', 'page'))
    await waitFor(() => expect(tabLink('Alur')).toHaveAccessibleDescription('Menunggu 2 persetujuan'))
    expect(screen.queryByRole('region', { name: 'Konteks workflow' })).toBeNull()
  })

  it('every job tab link has a name and only one is current', async () => {
    start('#/rkap/runs')
    const nav = await screen.findByRole('navigation', { name: 'Halaman proyek' })
    const links = within(nav).getAllByRole('link')
    expect(links).toHaveLength(5)
    expect(links.filter((l) => l.getAttribute('aria-current') === 'page')).toHaveLength(1)
  })

  it('follows hash changes', async () => {
    start('#/')
    await screen.findByRole('heading', { name: 'Proyek' })
    act(() => {
      location.hash = '#/settings'
      window.dispatchEvent(new HashChangeEvent('hashchange'))
    })
    expect(await screen.findByRole('heading', { name: 'Pengaturan' })).toBeInTheDocument()
  })

  it('a failing job load shows a retryable error', async () => {
    start('#/rusak/runs', [BASE[0], { path: '/api/jobs/rusak/view', status: 404, body: { detail: 'job rusak not found' } }])
    const alert = (await screen.findByText('job rusak not found')).closest('[role="alert"]') as HTMLElement
    expect(alert).toHaveTextContent('job rusak not found')
    expect(within(alert).getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })

  it('a failed refresh keeps the data but says it may be stale, with retry', async () => {
    const listeners: Record<string, () => void> = {}
    vi.stubGlobal('EventSource', class { url = ''; addEventListener(k: string, fn: () => void) { listeners[k] = fn } close() {} })
    const { fn } = start('#/rkap/runs')
    await screen.findByText('Menunggu 2 persetujuan')
    const orig = fn.getMockImplementation()!
    fn.mockImplementation(async (input, init) => (String(input) === '/api/jobs/rkap/view' ? new Response(JSON.stringify({ detail: 'server mati' }), { status: 500 }) : orig(input, init)))
    act(() => listeners.run_finished())
    const banner = (await screen.findByText('Gagal menyegarkan data.', {}, { timeout: 2000 })).closest('[role="alert"]') as HTMLElement
    expect(banner).toHaveTextContent('server mati')
    expect(screen.getByText('Menunggu 2 persetujuan')).toBeInTheDocument()
    fn.mockImplementation(orig)
    await userEvent.click(within(banner).getByRole('button', { name: 'Coba lagi' }))
    await waitFor(() => expect(screen.queryByText('Gagal menyegarkan data.')).toBeNull())
  })

  it('switching to a project that fails to load does not show the previous project', async () => {
    start('#/rkap/runs', [...BASE, { path: '/api/jobs/rusak/view', status: 404, body: { detail: 'job rusak not found' } }])
    await screen.findByText('Menunggu 2 persetujuan')
    act(() => { location.hash = '#/rusak/runs'; window.dispatchEvent(new HashChangeEvent('hashchange')) })
    expect(await screen.findByText('job rusak not found')).toBeInTheDocument()
    expect(screen.queryByText('Gagal menyegarkan data.')).toBeNull()
    expect(screen.queryByText('Menunggu 2 persetujuan')).toBeNull()
  })

  it('an event whose vtoken we already hold does not reload', async () => {
    const listeners: Record<string, (e?: unknown) => void> = {}
    vi.stubGlobal('EventSource', class { url = ''; addEventListener(k: string, fn: () => void) { listeners[k] = fn } close() {} })
    const { calls } = start('#/rkap/runs')
    await screen.findByText('Menunggu 2 persetujuan')
    const before = calls.filter((c) => c.url === '/api/jobs/rkap/view').length
    act(() => listeners.run_finished({ data: JSON.stringify({ vtoken: 'v1' }) }))
    await new Promise((r) => setTimeout(r, 200))
    expect(calls.filter((c) => c.url === '/api/jobs/rkap/view').length).toBe(before)
    act(() => listeners.run_finished({ data: JSON.stringify({ vtoken: 'v2' }) }))
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/jobs/rkap/view').length).toBe(before + 1))
  })

  it('server events trigger a debounced reload of the job', async () => {
    const listeners: Record<string, () => void> = {}
    const close = vi.fn()
    vi.stubGlobal('EventSource', class {
      url = ''
      addEventListener(k: string, fn: () => void) { listeners[k] = fn }
      close = close
    })
    const { calls } = start('#/rkap/runs')
    await waitFor(() => expect(tabLink('Alur')).toHaveAttribute('aria-current', 'page'))
    await screen.findByText('Menunggu 2 persetujuan')
    const before = calls.filter((c) => c.url === '/api/jobs/rkap/view').length
    act(() => { listeners.run_finished(); listeners.approved() })
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/jobs/rkap/view').length).toBe(before + 1))
    expect(Object.keys(listeners).sort()).toEqual(['agent_delta', 'agent_step', 'agent_text', 'agent_turn', 'approved', 'job_changed', 'resync', 'run_finished', 'spec_saved'])
  })
})

describe('project switcher', () => {
  it('opens from the project pill, lists projects and switches keeping the tab', async () => {
    const { user } = start('#/rkap/runs')
    await user.click(await screen.findByRole('button', { name: /Ganti proyek/ }))
    const option = await screen.findByRole('option', { name: /lain/ })
    await user.click(option)
    await waitFor(() => expect(location.hash).toBe('#/lain/runs'))
  })

  it('a failing project list says so with retry, not "no match"', async () => {
    const { user } = start('#/rkap/runs', [{ path: '/api/jobs', status: 500, body: { detail: 'x' } }, ...BASE])
    await user.click(await screen.findByRole('button', { name: 'Proyek: rkap. Ganti proyek' }))
    expect(await screen.findByText('Gagal memuat proyek.')).toBeInTheDocument()
    expect(screen.queryByText('Tidak ada proyek yang cocok.')).toBeNull()
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })

  it('Ctrl+K toggles it and "Semua proyek" goes home', async () => {
    const { user } = start('#/rkap/runs')
    await screen.findByRole('button', { name: 'Proyek: rkap. Ganti proyek' })
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    await user.click(await screen.findByRole('option', { name: /Semua proyek/ }))
    await waitFor(() => expect(location.hash).toBe(''))
  })

  it('Ctrl+K is ignored while typing in a field', async () => {
    start('#/rkap/runs')
    await screen.findByRole('button', { name: 'Proyek: rkap. Ganti proyek' })
    const input = document.createElement('input')
    document.body.appendChild(input)
    fireEvent.keyDown(input, { key: 'k', ctrlKey: true })
    expect(screen.queryByRole('option', { name: /Semua proyek/ })).toBeNull()
    input.remove()
  })
})
