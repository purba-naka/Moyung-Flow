import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { Job } from './api'
import App from './App'
import { KEEP_TABS, nextKept } from './keepTabs'
import { buildAdjacency, lineageOf } from './lineage'
import { layout } from './flowLayout'
import { mockFetch } from './test/fetchMock'

describe('nextKept', () => {
  it('adds visited tabs, keeps at most KEEP_TABS (oldest dropped) and restarts on a new job', () => {
    let k = { id: 'a', tabs: ['flow'] as never[] } as ReturnType<typeof nextKept>
    for (const t of ['runs', 'approvals', 'knowledge'] as const) k = nextKept(k, 'a', t)
    expect(k.tabs).toEqual(['runs', 'approvals', 'knowledge'])
    expect(k.tabs).toHaveLength(KEEP_TABS)
    expect(nextKept(k, 'a', 'approvals')).toBe(k)
    expect(nextKept(k, 'b', 'flow')).toEqual({ id: 'b', tabs: ['flow'] })
  })
})

describe('lineage', () => {
  const edges = [['a', 'b'], ['b', 'c'], ['x', 'c'], ['c', 'd'], ['q', 'r']].map(([source, target]) => ({ source, target }))
  it('walks both directions and ignores unrelated components', () => {
    const adj = buildAdjacency(edges)
    expect([...lineageOf(adj, 'c')].sort()).toEqual(['a', 'b', 'c', 'd', 'x'])
    expect([...lineageOf(adj, 'q')].sort()).toEqual(['q', 'r'])
    expect([...lineageOf(adj, 'solo')]).toEqual(['solo'])
  })
  it('does not treat siblings as lineage and survives cycles', () => {
    expect([...lineageOf(buildAdjacency([{ source: 'a', target: 'b' }, { source: 'a', target: 'c' }]), 'b')].sort()).toEqual(['a', 'b'])
    expect([...lineageOf(buildAdjacency([{ source: 'a', target: 'b' }, { source: 'b', target: 'a' }]), 'a')].sort()).toEqual(['a', 'b'])
  })
})

describe('layout memo', () => {
  const graph = { nodes: [{ id: 's', kind: 'source', label: 's', zone: 'ingest', data: {} }], edges: [] } as never
  it('returns the same object for the same inputs, a new one when an input changes', () => {
    const a = layout(graph, null, false, 'compact')
    expect(layout(graph, null, false, 'compact')).toBe(a)
    expect(layout(graph, null, true, 'compact')).not.toBe(a)
    expect(layout(graph, null, false, 'detailed')).not.toBe(a)
  })
})

const job = (id: string): Job => ({
  id, title: id, files: [], spec_version: 1, pending: [], approvals: {}, policy: { checkpoints: {} }, runs: [], run_requests: [],
  running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null,
})

describe('keep-alive tabs', () => {
  it('a visited tab stays mounted but hidden from the accessibility tree, and comes back as the same DOM', async () => {
    location.hash = '#/rkap/knowledge'
    mockFetch([
      { path: '/api/health', body: { ok: true, user: 'budi', model: 'm' } },
      { path: '/api/jobs/rkap/view', body: { job: job('rkap'), gates: [], errors: [], vtoken: 'v1' } },
      { path: '/api/jobs/rkap/knowledge', body: { brief: 'brief rkap', glossary: {}, rules: [], target_schema: null, examples: [], qa_log: [] } },
      { path: '/api/jobs/rkap/runs/last', body: { report: null, text: '' } },
      { path: '/api/jobs/rkap/gates', body: { gates: [], errors: [] } },
    ])
    const user = userEvent.setup()
    render(<App />)
    const nav = () => within(screen.getByRole('navigation', { name: 'Halaman proyek' }))
    await waitFor(() => expect(nav().getByRole('link', { name: /^Pengetahuan/ })).toHaveAttribute('aria-current', 'page'))
    const brief = (await screen.findAllByText('Tentang proyek'))[0]
    await user.click(nav().getByRole('link', { name: /^Eksekusi/ }))
    await waitFor(() => expect(nav().getByRole('link', { name: /^Eksekusi/ })).toHaveAttribute('aria-current', 'page'))
    expect(brief).not.toBeVisible() // hidden tab: display:none, so also out of role queries
    expect(brief.closest('[style*="display: none"]')).not.toBeNull()
    await user.click(nav().getByRole('link', { name: /^Pengetahuan/ }))
    expect((await screen.findAllByText('Tentang proyek'))[0]).toBe(brief)
  })
})
