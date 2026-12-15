import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Job, ScanEntry } from '../api'
import { ConfirmHost } from '../components/confirm'
import { TooltipProvider } from '../components/ui/tooltip'
import { setToastSink } from '../lib'
import { mockFetch, type Route } from '../test/fetchMock'
import { AutomationPage } from './Automation'

afterEach(() => setToastSink(null))

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [{ id: 'f1', filename: 'rkap.csv', sha256: 'a', kind: 'csv' }], spec_version: 3, pending: [], approvals: {},
  policy: { checkpoints: {} }, runs: [], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {},
  last_run_error: null, ...over,
})

const SETTINGS = {
  model: { MOYUNG_FLOW_MODEL: 'm', OPENAI_API_BASE: '', api_key_set: false }, agent: { max_steps: 1, max_parallel: 1, token_budget: 1 },
  workspace: { watch_interval_s: 60 }, never_for_models: [], subagents: {}, watch_extensions: ['.csv', '.xlsx', '.parquet'],
}

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()

const LOG: ScanEntry[] = [
  { at: ago(1), file: 'rkap_jan.csv', result: 'ok', detail: 'rebind: exact (same shape)', run_requested: true },
  { at: ago(5), file: 'rkap_feb.csv', result: 'drift', detail: 'rebind: needs repair; columns changed' },
  { at: ago(10), file: 'notes.txt', result: 'refused', detail: 'extension not in .csv, .xlsx' },
  { at: ago(20), file: 'new.csv', result: 'ok', detail: 'no spec yet' },
  { at: ago(30), file: 'old.csv', result: 'ok', detail: 'rebind: shifted by 2 rows; replaced by a later file in this scan' },
  { at: ago(40), file: 'x.csv', result: 'ok', detail: 'something else' },
  { at: ago(60 * 24 * 10), file: 'lama.csv', result: 'drift', detail: 'rebind: needs repair' },
]

function setup(j = job(), log: ScanEntry[] = LOG, extra: Route[] = []) {
  const m = mockFetch([
    ...extra, { path: '/api/settings', body: SETTINGS }, { path: '/api/jobs/rkap/scan-log', body: log },
    { method: 'PUT', path: '/api/jobs/rkap/watch', body: {} }, { method: 'DELETE', path: '/api/jobs/rkap/watch' },
  ])
  const reload = vi.fn()
  const user = userEvent.setup()
  render(<TooltipProvider><AutomationPage job={j} gates={[]} reload={reload} /><ConfirmHost /></TooltipProvider>)
  return { user, reload, ...m }
}

const WATCH = { folder: 'D:\\masuk', role: 'rkap.csv', seen: [], extensions: [], last_scan: ago(3) }

describe('AutomationPage', () => {
  it('a long scan log renders 200 rows until "Tampilkan semua" is pressed', async () => {
    const many: ScanEntry[] = Array.from({ length: 250 }, (_, i) => ({ at: ago(i + 1), file: `f${i}.csv`, result: 'ok', detail: 'no spec yet' }))
    const { user } = setup(job({ watch: WATCH }), many)
    await screen.findByText('f0.csv')
    expect(screen.queryByText('f200.csv')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Tampilkan semua (250)' }))
    expect(screen.getByText('f249.csv')).toBeInTheDocument()
  }, 20_000)

  it('a failing scan log shows a retryable error, not "no scans yet"', async () => {
    const { calls } = setup(job(), [], [{ path: '/api/jobs/rkap/scan-log', status: 500, body: { detail: 'log rusak' } }])
    const box = (await screen.findByText('log rusak')).closest('[role="alert"]') as HTMLElement
    expect(screen.queryByText('Belum ada pemindaian')).toBeNull()
    await userEvent.click(within(box).getByRole('button', { name: 'Coba lagi' }))
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/jobs/rkap/scan-log')).toHaveLength(2))
  })

  it('without a watch: not watching, scan disabled, empty log', async () => {
    setup(job(), [])
    expect(screen.getByText('tidak memantau')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pindai sekarang' })).toBeDisabled()
    expect(await screen.findByText('Belum ada pemindaian')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Hentikan pantau' })).toBeNull()
  })

  it('save with every extension sends an empty list', async () => {
    const { user, calls, reload } = setup(job(), [])
    await screen.findByRole('button', { name: '.parquet', pressed: true })
    await user.type(screen.getByLabelText('Folder dipantau'), '  D:\\masuk  ')
    await user.type(screen.getByLabelText('Role file'), 'rkap')
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.find((c) => c.method === 'PUT')).toEqual({ method: 'PUT', url: '/api/jobs/rkap/watch', body: { folder: 'D:\\masuk', role: 'rkap', extensions: [] } })
  })

  it('save with a subset sends the chosen extensions', async () => {
    const { user, calls } = setup(job({ watch: WATCH }))
    const xlsx = await screen.findByRole('button', { name: '.xlsx', pressed: true })
    await user.click(xlsx)
    expect(xlsx).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByText('2/3')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ folder: 'D:\\masuk', role: 'rkap.csv', extensions: ['.csv', '.parquet'] }))
  })

  it('unchecking everything shows an error and disables save; Pilih semua restores', async () => {
    const { user } = setup(job({ watch: WATCH }))
    for (const x of ['.csv', '.xlsx', '.parquet']) await user.click(await screen.findByRole('button', { name: x }))
    expect(screen.getByRole('alert')).toHaveTextContent('Pilih minimal satu ekstensi.')
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Pilih semua' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a save error is shown as an alert', async () => {
    const { user } = setup(job({ watch: WATCH }), LOG, [{ method: 'PUT', path: '/api/jobs/rkap/watch', status: 400, body: { detail: 'folder tidak ada' } }])
    await screen.findByRole('button', { name: '.csv' })
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('folder tidak ada')
  })

  it('stopping asks for confirmation and sends DELETE', async () => {
    const { user, calls, reload } = setup(job({ watch: WATCH }))
    expect(screen.getByText('memantau')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Hentikan pantau' }))
    const dlg = await screen.findByRole('alertdialog', { name: 'Hentikan pemantauan folder ini?' })
    await user.click(within(dlg).getByRole('button', { name: 'Hentikan' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/api/jobs/rkap/watch')).toBe(true)
  })

  it.each([
    [[{ file: 'a.csv', add: {}, rebind: {} }], '1 file dipungut'],
    [[], 'tidak ada file baru'],
  ])('scan now with picked=%j toasts %s and reloads the log', async (picked, text) => {
    const sink = vi.fn()
    setToastSink(sink)
    const { user, calls, reload } = setup(job({ watch: WATCH }), LOG, [{ method: 'POST', path: '/api/jobs/rkap/watch/scan', body: { picked } }])
    await user.click(await screen.findByRole('button', { name: 'Pindai sekarang' }))
    await waitFor(() => expect(sink).toHaveBeenCalledWith({ text, error: undefined }))
    expect(reload).toHaveBeenCalled()
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/jobs/rkap/scan-log')).toHaveLength(2))
  })

  it('shows the log with KPIs, translated details and filters', async () => {
    const { user } = setup(job({ watch: WATCH }))
    expect(await screen.findByText('rkap_jan.csv')).toBeInTheDocument()
    expect(screen.getByText('3 mnt lalu')).toBeInTheDocument()
    const kpi = (label: string) => screen.getByText(label).previousElementSibling?.textContent
    expect(kpi('file dipungut, 7 hari')).toBe('5')
    expect(kpi('drift, 7 hari')).toBe('1')
    expect(kpi('eksekusi diminta, 7 hari')).toBe('1')
    expect(screen.getByText(/Bentuk sama persis dengan file sebelumnya/)).toBeInTheDocument()
    expect(screen.getByText('eksekusi diminta')).toBeInTheDocument()
    expect(screen.getAllByText(/Bentuk file berubah \(drift\)/)).toHaveLength(2)
    expect(screen.getByText(/Ekstensi tidak diterima/)).toBeInTheDocument()
    expect(screen.getByText('File dicatat; belum ada spec untuk dijalankan.')).toBeInTheDocument()
    expect(screen.getByText(/posisi tabel bergeser/)).toBeInTheDocument()
    expect(screen.getByText('· digantikan file berikutnya di scan ini')).toBeInTheDocument()
    expect(screen.getByText('something else')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Tinjau' })[0]).toHaveAttribute('href', '#/rkap/approvals')
    const group = screen.getByRole('group', { name: 'Filter hasil' })
    await user.click(within(group).getByRole('button', { name: /Ditolak/ }))
    expect(within(group).getByRole('button', { name: /Ditolak/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.getByText('notes.txt')).toBeInTheDocument()
    await user.click(within(group).getByRole('button', { name: /Drift/ }))
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })

  it('a filter with no entries says so', async () => {
    const { user } = setup(job({ watch: WATCH }), [LOG[0]])
    await screen.findByText('rkap_jan.csv')
    await user.click(screen.getByRole('button', { name: /Ditolak/ }))
    expect(screen.getByText('Tidak ada entri dengan hasil ini.')).toBeInTheDocument()
  })
})
