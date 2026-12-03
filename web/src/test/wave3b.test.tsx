import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { api, resetApiCache } from '../api'
import { clearAgentProgress, progressLine, pushAgentEvent } from '../agentProgress'
import { DiagnosticsBody } from '../components/diagnostics/Diagnostics'
import { SLO, SYMPTOMS, sloWarnings } from '../slo'
import budgets from '../../../src/moyung_flow/perf_budgets.json'
import { fetchMetrics } from '../metricsApi'
import { mockFetch } from './fetchMock'
import type { Metrics } from '../api'

beforeEach(() => { resetApiCache(); clearAgentProgress() })

const M = (over: Partial<Metrics> = {}): Metrics => ({
  endpoints: [], recent_errors: [], runs: [], llm: { calls: 0, p50_s: null, p95_s: null, prompt_tokens: 0, completion_tokens: 0, errors: 0 }, ...over,
})

describe('agent progress', () => {
  it('formats step, tool and sub-agent', () => {
    expect(progressLine({ agent: 'orchestrator', step: 3, max: 12, tool: 'read_file' })).toBe('Langkah 3/12 · memanggil read_file')
    expect(progressLine({ agent: 'sub:builder', step: 1, max: 5 })).toBe('builder · Langkah 1/5 · berpikir')
  })
  it('keeps max_steps and interim text across events', () => {
    pushAgentEvent('a', 'agent_step', { agent: 'orchestrator', step: 2, max_steps: 12 })
    pushAgentEvent('a', 'agent_text', { agent: 'orchestrator', step: 2, text: 'hmm' })
    pushAgentEvent('a', 'agent_step', { agent: 'orchestrator', step: 2, tool: 'x' })
    expect(progressLine({ agent: 'orchestrator', step: 2, max: 12, tool: 'x' })).toContain('2/12')
  })
})

describe('llm breaker', () => {
  it('open state comes from health and from a 503 with Retry-After', async () => {
    const { llmStatus } = await import('../api')
    mockFetch([{ path: '/api/health', body: { ok: true, user: 'u', model: 'm', llm: { state: 'open', failures: 5, threshold: 5, cooldown_s: 30 } } }])
    await api.health()
    expect(llmStatus.get()?.state).toBe('open')
    resetApiCache()
    expect(llmStatus.get()).toBeUndefined()
    vi_fetch503()
    await expect(api.chat('x', 'hi')).rejects.toMatchObject({ status: 503, retryAfter: 12 })
    expect(llmStatus.get()).toMatchObject({ state: 'open', retryAfter: 12 })
  })
})
function vi_fetch503() {
  globalThis.fetch = (async () => new Response(JSON.stringify({ detail: 'llm_unavailable: cooling down' }), { status: 503, headers: { 'retry-after': '12' } })) as typeof fetch
}

describe('slo banner', () => {
  it('thresholds come from perf_budgets.json', () => {
    expect(SLO).toEqual(budgets.slo)
    expect(SYMPTOMS).toEqual(budgets.symptoms)
  })
  it('warns only past the limits and with enough samples', () => {
    expect(sloWarnings(M())).toEqual([])
    const slow = { endpoint: 'GET /api/jobs', count: 10, p50_ms: 10, p95_ms: SYMPTOMS.endpointP95Ms + 1, p99_ms: null, errors: 0 }
    expect(sloWarnings(M({ endpoints: [slow] }))).toHaveLength(1)
    expect(sloWarnings(M({ endpoints: [{ ...slow, count: 2 }] }))).toEqual([])
    expect(sloWarnings(M({ endpoints: [{ ...slow, p95_ms: SYMPTOMS.endpointP95Ms }] }))).toEqual([])
    expect(sloWarnings(M({ llm: { ...M().llm, calls: 9, p95_s: SYMPTOMS.llmP95Ms / 1000 + 1 } }))).toHaveLength(1)
  })
})

describe('diagnostics', () => {
  it('shows the enable hint when metrics are off', () => {
    render(<DiagnosticsBody m={null} />)
    expect(screen.getByTestId('diag-empty')).toHaveTextContent('MOYUNG_FLOW_METRICS=1')
  })
  it('shows endpoints and the SLO banner', () => {
    render(<DiagnosticsBody m={M({ endpoints: [{ endpoint: 'GET /api/jobs', count: 9, p50_ms: 20, p95_ms: 5000, p99_ms: 6000, errors: 1 }] })} />)
    expect(screen.getByRole('alert', { name: 'Peringatan SLO' })).toHaveTextContent('GET /api/jobs')
    expect(screen.getByText('5.000 ms')).toBeInTheDocument()
  })
  it('metrics() is null on 404', async () => {
    mockFetch([{ path: '/api/metrics', status: 404, body: { detail: 'Not Found' } }])
    expect(await fetchMetrics()).toBeNull()
  })
})
