import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { Job } from '../api'
import { mockFetch, type Route } from '../test/fetchMock'
import { ProjectsPage } from './Projects'
import { SettingsPage } from './Settings'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP 2026', files: [{ id: 'f1', filename: 'rkap.csv', sha256: 'a', kind: 'csv' }], spec_version: 3, pending: [], approvals: {},
  policy: { checkpoints: {} }, runs: [], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {},
  last_run_error: null, ...over,
})

const RUN = { at: '2026-11-30T10:00:00Z', ref: 'v3', status: 'partial' as const, seconds: 1.25, rows: { hasil: 12, extra: 3 }, checks_failed: [], blocked: ['ditahan'], drift: '' }

describe('ProjectsPage', () => {
  it('shows a skeleton, then a row per project from the single list request', async () => {
    const j = job()
    const { calls } = mockFetch([
      { path: '/api/jobs', body: [
        { id: 'rkap', title: 'RKAP 2026', files: j.files, spec_version: 3, last_run: RUN, decisions: 2 },
        { id: 'kosong', title: 'Tanpa run', files: [], spec_version: null, last_run: null, decisions: 0 },
      ] },
    ])
    render(<ProjectsPage />)
    expect(screen.getByRole('heading', { name: 'Proyek' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Memuat')
    expect(await screen.findByText('2 proyek di workspace')).toBeInTheDocument()
    const row = (await screen.findByText('F1 rkap.csv')).closest('tr')!
    const r = within(row)
    expect(r.getByRole('link', { name: 'rkap' })).toHaveAttribute('href', '#/rkap/flow')
    expect(r.getByText('1 output dilewati')).toBeInTheDocument()
    expect(r.getByText(/1,25 s/)).toBeInTheDocument()
    expect(r.getByText('v3')).toBeInTheDocument()
    expect(r.getByText('2 ditulis, 1 dilewati')).toBeInTheDocument()
    expect(r.getByText('2 menunggu')).toBeInTheDocument()
    const other = (await screen.findByText('belum ada file')).closest('tr')!
    expect(within(other).getByText('belum pernah')).toBeInTheDocument()
    expect(within(other).getByText('belum run')).toBeInTheDocument()
    expect(calls.filter((c) => c.url === '/api/jobs')).toHaveLength(1)
  })

  it('maps every project around the workspace hub with overview panels', async () => {
    mockFetch([
      { path: '/api/jobs', body: [
        { id: 'rkap', title: 'RKAP 2026', files: [], spec_version: 3, last_run: RUN, decisions: 2 },
        { id: 'stok', title: 'Stok', files: [], spec_version: 1, last_run: { ...RUN, status: 'ok' }, decisions: 0 },
      ] },
      { path: '/api/overview', body: {
        days: [{ date: '2026-12-13', ok: 3, partial: 0, failed: 1 }, { date: '2026-12-14', ok: 0, partial: 0, failed: 0 }],
        running: ['stok'], recent: [{ job_id: 'stok', title: 'Stok', at: RUN.at, status: 'ok', seconds: 2 }],
      } },
    ])
    render(<ProjectsPage />)
    const map = await screen.findByRole('region', { name: 'Peta workspace' })
    expect(within(map).getByRole('button', { name: 'Buka peta rkap' })).toHaveTextContent('2 keputusan')
    expect(within(map).getByRole('button', { name: 'Buka peta stok' })).toHaveTextContent('berjalan')
    expect(within(map).getByText('Workspace · 2 proyek')).toBeInTheDocument()
    const summary = screen.getByRole('region', { name: 'Ringkasan' })
    expect(await within(summary).findByText('75%')).toBeInTheDocument()
    expect(within(summary).getByText('3/4 run sukses')).toBeInTheDocument()
    expect(within(summary).getByRole('button', { name: /Keputusan berikutnya\s*rkap · 2 keputusan menunggu/ })).toBeInTheDocument()
    expect(screen.getByText('4 run dalam 2 hari terakhir')).toBeInTheDocument()
    const feed = screen.getByRole('region', { name: 'Butuh perhatian' })
    expect(within(feed).getByText('1 berjalan · 2 perlu tindakan')).toBeInTheDocument()
    await userEvent.click(within(feed).getByRole('tab', { name: 'Run terbaru' }))
    await userEvent.click(within(feed).getByRole('button', { name: /stok/ }))
    expect(location.hash).toBe('#/stok/runs')
  })

  it('empty run history shows a structured chart with a run CTA', async () => {
    mockFetch([
      { path: '/api/jobs', body: [{ id: 'rkap', title: 'RKAP', files: [], spec_version: 2, last_run: null, decisions: 0 }] },
      { path: '/api/overview', body: { days: [{ date: '2026-12-14', ok: 0, partial: 0, failed: 0 }], running: [], recent: [] } },
    ])
    render(<ProjectsPage />)
    expect(await screen.findByText('Belum ada run dalam 1 hari')).toBeInTheDocument()
    expect(screen.getByText('Belum ada run')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Jalankan run' }))
    expect(location.hash).toBe('#/rkap/flow')
  })

  it('a row that fails to load says so, and clicking a row opens the project', async () => {
    mockFetch([{ path: '/api/jobs', body: [{ id: 'rusak', title: 'R', error: 'state corrupt' }] }])
    render(<ProjectsPage />)
    const msg = await screen.findByText('state corrupt')
    expect(screen.getByRole('alert')).toHaveTextContent('Gagal memuat')
    await userEvent.click(msg)
    expect(location.hash).toBe('#/rusak/flow')
  })

  it('empty workspace shows an empty state with a create action', async () => {
    mockFetch([{ path: '/api/jobs', body: [] }])
    render(<ProjectsPage />)
    expect(await screen.findByText('Belum ada proyek')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Proyek baru' })).toHaveLength(2)
  })

  it('a failed list shows an alert and retry reloads', async () => {
    const routes: Route[] = [{ path: '/api/jobs', status: 500, body: { detail: 'disk penuh' } }]
    const { calls } = mockFetch(routes)
    render(<ProjectsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('disk penuh')
    routes[0] = { path: '/api/jobs', body: [] }
    await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(await screen.findByText('Belum ada proyek')).toBeInTheDocument()
    expect(calls.filter((c) => c.url === '/api/jobs')).toHaveLength(2)
  })

  it('creating a project posts lowercased id and title and navigates', async () => {
    const user = userEvent.setup()
    const { calls } = mockFetch([{ path: '/api/jobs', body: [] }, { method: 'POST', path: '/api/jobs', body: { id: 'rkap-2026' } }])
    render(<ProjectsPage />)
    await screen.findByText('Belum ada proyek')
    await user.click(screen.getAllByRole('button', { name: 'Proyek baru' })[0])
    await user.type(screen.getByLabelText('ID'), 'RKAP-2026')
    await user.type(screen.getByLabelText('Judul'), 'Balansitas')
    await user.click(screen.getByRole('button', { name: 'Buat' }))
    await waitFor(() => expect(location.hash).toBe('#/rkap-2026/flow'))
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ id: 'rkap-2026', title: 'Balansitas' })
  })

  it('an invalid ID is flagged on the field and not posted', async () => {
    const user = userEvent.setup()
    const { calls } = mockFetch([{ path: '/api/jobs', body: [] }])
    render(<ProjectsPage />)
    await screen.findByText('Belum ada proyek')
    await user.click(screen.getAllByRole('button', { name: 'Proyek baru' })[0])
    await user.click(screen.getByRole('button', { name: 'Buat' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Wajib diisi')
    await user.type(screen.getByLabelText('ID'), 'rkap 2026')
    expect(screen.getByRole('alert')).toHaveTextContent('Hanya huruf kecil')
    expect(screen.getByLabelText('ID')).toHaveAttribute('aria-invalid', 'true')
    await user.click(screen.getByRole('button', { name: 'Buat' }))
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('a create error is shown as an alert and Batal closes the form', async () => {
    const user = userEvent.setup()
    mockFetch([{ path: '/api/jobs', body: [] }, { method: 'POST', path: '/api/jobs', status: 409, body: { detail: 'job rkap already exists' } }])
    render(<ProjectsPage />)
    await screen.findByText('Belum ada proyek')
    await user.click(screen.getAllByRole('button', { name: 'Proyek baru' })[0])
    await user.type(screen.getByLabelText('ID'), 'rkap')
    await user.click(screen.getByRole('button', { name: 'Buat' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('job rkap already exists')
    await user.click(screen.getByRole('button', { name: 'Batal' }))
    expect(screen.queryByLabelText('ID')).toBeNull()
  })
})

const SETTINGS = {
  model: { MOYUNG_FLOW_MODEL: 'openai/gpt-4.1', OPENAI_API_BASE: '', api_key_set: true, OPENAI_API_KEY: 'sk-live-SECRET123' },
  agent: { max_steps: 30, max_parallel: 4, token_budget: 200000 },
  workspace: { root: 'D:\\moyung', watch_interval_s: 60, retention: null },
  never_for_models: ['run', 'approve'],
  subagents: { explorer: ['workbook_map', 'sample_data'], builder: ['edit_spec'] },
  watch_extensions: ['.csv', '.xlsx'],
}

describe('SettingsPage', () => {
  it('shows model, limits, workspace and guarded tools', async () => {
    mockFetch([{ path: '/api/settings', body: SETTINGS }])
    render(<SettingsPage />)
    expect(screen.getByRole('status')).toHaveTextContent('Memuat')
    expect(await screen.findByRole('heading', { name: 'Pengaturan' })).toBeInTheDocument()
    expect(screen.getByText('openai/gpt-4.1')).toBeInTheDocument()
    expect(screen.getByText('(tidak di-set)')).toBeInTheDocument()
    expect(screen.getByText('terisi (nilainya tidak pernah dikirim ke UI)')).toBeInTheDocument()
    expect(screen.getByText('200.000')).toBeInTheDocument()
    expect(screen.getByText('mati')).toBeInTheDocument()
    expect(screen.getByText('run')).toBeInTheDocument()
    expect(screen.getByText('2 tool')).toBeInTheDocument()
    expect(screen.getByText('workbook_map, sample_data')).toBeInTheDocument()
  })

  it('never renders an API key value even if the server sends one', async () => {
    mockFetch([{ path: '/api/settings', body: SETTINGS }])
    const { container } = render(<SettingsPage />)
    await screen.findByRole('heading', { name: 'Pengaturan' })
    expect(container.textContent).not.toContain('sk-live')
  })

  it('says when the key is missing', async () => {
    mockFetch([{ path: '/api/settings', body: { ...SETTINGS, model: { ...SETTINGS.model, api_key_set: false } } }])
    render(<SettingsPage />)
    expect(await screen.findByText(/belum di-set: co-pilot tidak bisa/)).toBeInTheDocument()
  })

  it('lists configuration problems so a silently ignored setting is visible', async () => {
    const problems = ['LLM_MODEL diabaikan: aplikasi hanya membaca MOYUNG_FLOW_MODEL', 'Kunci ANTHROPIC_API_KEY belum di-set']
    mockFetch([{ path: '/api/settings', body: { ...SETTINGS, problems } }])
    render(<SettingsPage />)
    const box = await screen.findByRole('alert', { name: 'Masalah konfigurasi' })
    expect(box).toHaveTextContent('Co-pilot mungkin tidak berjalan')
    for (const p of problems) expect(box).toHaveTextContent(p)
  })

  it('shows no warning box when the configuration is sound', async () => {
    mockFetch([{ path: '/api/settings', body: { ...SETTINGS, problems: [] } }])
    render(<SettingsPage />)
    await screen.findByRole('heading', { name: 'Pengaturan' })
    expect(screen.queryByRole('alert', { name: 'Masalah konfigurasi' })).toBeNull()
  })

  it('shows an error with retry', async () => {
    mockFetch([{ path: '/api/settings', status: 500, body: { detail: 'env rusak' } }])
    render(<SettingsPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('env rusak')
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })
})
