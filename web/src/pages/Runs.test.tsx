import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Gate, Job, RunReport, RunSummary } from '../api'
import { TooltipProvider } from '../components/ui/tooltip'
import { mockFetch, type Route } from '../test/fetchMock'
import { RunsPage } from './Runs'

const summary = (over: Partial<RunSummary> = {}): RunSummary => ({
  at: '2026-11-30T10:00:00Z', ref: 'v3', status: 'ok', seconds: 1.5, rows: { hasil: 12 }, checks_failed: [], blocked: [], drift: '', ...over,
})
const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 3, pending: [], approvals: {}, policy: { checkpoints: {} },
  runs: [
    summary({ at: '2026-11-28T10:00:00Z', ref: 'v1', status: 'failed', checks_failed: ['positif'], blocked: ['hasil'], rows: {}, drift: 'rkap: drift',
      spec_sha256: 'deadbeefcafe', engine_version: '0.8', files: { rkap: 'abcdef123456' }, names: { rkap: 'rkap.csv' },
      nodes: [{ id: 'clean', rows_in: 100, rows_out: 20 }, { id: 'hasil', rows_in: 20, rows_out: 30 }] }),
    summary({ at: '2026-11-29T10:00:00Z', ref: 'v2', status: 'partial' }),
    summary(),
  ],
  run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})

const REPORT: RunReport = {
  status: 'partial', issues: [{ where: 'step clean', message: 'kolom x kosong' }], warnings: ['delimiter ditebak'], seconds: 0.08,
  ref: 'v3', spec_sha256: '0123456789abcdef', engine_version: '0.9.1', blocked: { extra: ['positif'] },
  verify: { status: 'partial', checked: 4, lost: ['nilai_lama'], excluded: [], skipped: [] },
  nodes: [
    { id: 'rkap', kind: 'source', node: 'csv', rows_in: 0, rows_out: 1000, columns: 4, seconds: 0.01, note: '', schema_out: [] },
    { id: 'clean', kind: 'step', node: 'filter', rows_in: 1000, rows_out: 900, columns: 4, seconds: 0.02, note: '', schema_out: [] },
    { id: 'agg', kind: 'step', node: 'group_by', rows_in: 900, rows_out: 12, columns: 3, seconds: 0.03, note: '', schema_out: [] },
    { id: 'more', kind: 'step', node: 'unpivot', rows_in: 12, rows_out: 24, columns: 3, seconds: 0.01, note: '', schema_out: [] },
    { id: 'extra', kind: 'output', node: 'output', rows_in: 24, rows_out: 24, columns: 3, seconds: 0.01, note: '', schema_out: [] },
  ],
  outputs: [{ name: 'hasil', path: 'out/hasil.csv', format: 'csv', rows: 12, columns: 3 }],
  checks: [
    { name: 'not_null', kind: 'not_null', severity: 'error', passed: true, bad_rows: 0, message: '' },
    { name: 'positif', kind: 'range', severity: 'error', passed: false, bad_rows: 3, message: '3 baris negatif' },
    { name: 'unik', kind: 'unique', severity: 'warn', passed: false, bad_rows: 1, message: 'duplikat' },
  ],
}

function setup(j = job(), gates: Gate[] = [], routes: Route[] = [{ path: '/api/jobs/rkap/runs/last', body: { report: REPORT, text: 'run v3 partial\n  wrote hasil 12 rows' } }]) {
  const m = mockFetch(routes)
  const reload = vi.fn()
  const user = userEvent.setup()
  render(<TooltipProvider><RunsPage job={j} gates={gates} reload={reload} /></TooltipProvider>)
  return { user, reload, ...m }
}

describe('RunsPage', () => {
  it('lists history newest first with the latest selected', async () => {
    setup()
    const list = screen.getByRole('listbox', { name: 'Riwayat run' })
    const opts = within(list).getAllByRole('option')
    expect(opts.map((o) => o.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect(within(opts[0]).getByText('terakhir')).toBeInTheDocument()
    expect(within(opts[2]).getByText(/1 check gagal/)).toBeInTheDocument()
    expect(screen.getByText(/riwayat menyimpan ringkasan 20 run/)).toBeInTheDocument()
    await screen.findByText('Run terakhir')
  })

  it('shows the full report: badges, KPIs, timeline, checks, issues and the log', async () => {
    setup()
    expect(await screen.findByText('Run terakhir')).toBeInTheDocument()
    expect(screen.getByText('sha 01234567')).toBeInTheDocument()
    expect(screen.getByText('moyung 0.9.1')).toBeInTheDocument()
    const kpi = (label: string) => screen.getByText(label).previousElementSibling?.textContent
    expect(kpi('baris dibaca')).toBe('1 000')
    expect(kpi('baris ditulis')).toBe('12')
    expect(kpi('output ditulis')).toBe('1 / 2')
    expect(kpi('check lolos')).toBe('1 / 3')
    expect(kpi('kolom LOST')).toBe('1')
    expect(screen.getByLabelText('agg 0.030 detik')).toBeInTheDocument()
    expect(screen.getByText('-99%')).toBeInTheDocument()
    expect(screen.getByText('+100%')).toBeInTheDocument()
    expect(screen.getByText('-10%')).toBeInTheDocument()
    expect(screen.getByText('3 baris negatif')).toBeInTheDocument()
    expect(screen.getByText('step clean: kolom x kosong')).toBeInTheDocument()
    expect(screen.getByText('delimiter ditebak')).toBeInTheDocument()
    expect(screen.getByText('run-rkap-v3.txt')).toBeInTheDocument()
  })

  it('rerun posts a run when nothing blocks', async () => {
    const { user, calls, reload } = setup(job(), [], [
      { path: '/api/jobs/rkap/runs/last', body: { report: { ...REPORT, checks: [], blocked: {}, verify: null }, text: '' } },
      { method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } },
    ])
    await user.click(await screen.findByRole('button', { name: 'Jalankan ulang v3' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/jobs/rkap/runs')).toBe(true)
    expect(screen.getByText('Spec ini tidak punya check.')).toBeInTheDocument()
  })

  it('rerun is a link to approvals while a run gate blocks', async () => {
    const g: Gate = { checkpoint: 'after_spec', mode: 'required', blocking: true, reason: '', ref: 'v3', blocks: 'run', approval: null }
    const { user } = setup(job(), [g])
    await user.click(await screen.findByRole('button', { name: 'Jalankan ulang' }))
    expect(location.hash).toBe('#/rkap/approvals')
  })

  it('rerun is disabled while running', async () => {
    setup(job({ running: true }))
    expect(await screen.findByRole('button', { name: 'Berjalan...' })).toBeDisabled()
  })

  it('selecting an older run shows its summary and can go back', async () => {
    const { user } = setup()
    await screen.findByText('Run terakhir')
    await user.click(screen.getAllByRole('option')[2])
    expect(screen.getByText('ringkasan run lama')).toBeInTheDocument()
    expect(screen.getByText('sha deadbeef')).toBeInTheDocument()
    const kpi = (label: string) => screen.getByText(label).previousElementSibling?.textContent
    expect(kpi('check gagal')).toBe('1')
    expect(kpi('node ditahan')).toBe('1')
    expect(kpi('file input')).toBe('1')
    expect(screen.getByText('-80%')).toBeInTheDocument()
    expect(screen.getByText('rkap.csv')).toBeInTheDocument()
    expect(screen.getByText('rkap: drift')).toBeInTheDocument()
    expect(screen.getByText('ditahan')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ke run terakhir' }))
    expect(screen.getByText('Run terakhir')).toBeInTheDocument()
  })

  it('an older run without node rows says so', async () => {
    const { user } = setup()
    await screen.findByText('Run terakhir')
    await user.click(screen.getAllByRole('option')[1])
    expect(screen.getByText('Ringkasan run ini tidak menyimpan baris per node.')).toBeInTheDocument()
    await user.click(screen.getAllByRole('option')[0])
    expect(screen.getByText('Run terakhir')).toBeInTheDocument()
  })

  it('no runs: empty history and empty state', async () => {
    setup(job({ runs: [] }), [], [{ path: '/api/jobs/rkap/runs/last', body: { report: null, text: '' } }])
    expect(screen.getByText('Belum ada run.')).toBeInTheDocument()
    expect(await screen.findByText('Belum ada run')).toBeInTheDocument()
  })

  it('a failing last-run request shows an alert with retry', async () => {
    setup(job(), [], [{ path: '/api/jobs/rkap/runs/last', status: 500, body: { detail: 'report rusak' } }])
    expect(await screen.findByRole('alert')).toHaveTextContent('report rusak')
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })
})
