import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Gate, Job, ScanEntry } from '../api'
import { ConfirmHost } from '../components/confirm'
import { TooltipProvider } from '../components/ui/tooltip'
import { setToastSink } from '../lib'
import { mockFetch, type Route } from '../test/fetchMock'
import { AutomationPage } from './Automation'

afterEach(() => setToastSink(null))

const J = '/api/jobs/rkap'
const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [{ id: 'f1', filename: 'rkap_nov.csv', sha256: 'a', kind: 'csv' }], roles: { rkap: 'f1' }, spec_version: 3, pending: [], approvals: {},
  policy: { checkpoints: {} }, runs: [], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})
const settings = (watch_interval_s: number | null = 60) => ({
  model: { MOYUNG_FLOW_MODEL: 'm', OPENAI_API_BASE: '', api_key_set: false }, agent: { max_steps: 1, max_parallel: 1, token_budget: 1 },
  workspace: { watch_interval_s }, never_for_models: [], subagents: {}, watch_extensions: ['.csv', '.tsv', '.xlsx', '.parquet'],
})
const SPEC = { version: 3, text: JSON.stringify({ sources: { a: { file_role: 'rkap' }, b: { file_role: 'kurs' } } }) }
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const DRIFT: ScanEntry = { at: ago(1), file: 'rkap_feb.csv', result: 'drift', detail: 'rebind: needs repair' }
const FITS: ScanEntry = { at: ago(5), file: 'rkap_jan.csv', result: 'ok', detail: 'rebind: ok', run_requested: true }
const TXT: ScanEntry = { at: ago(10), file: 'notes.txt', result: 'refused', detail: 'extension not in .csv, .xlsx' }
const driftGate: Gate = { checkpoint: 'on_rebind_drift', mode: 'required', blocking: true, reason: '', ref: 'd1', blocks: 'run', approval: null }
const WATCH = { folder: 'D:\\masuk', role: 'rkap', seen: [], extensions: [], last_scan: ago(3) }

function setup(j = job(), { log = [] as ScanEntry[], extra = [] as Route[], gates = [] as Gate[], folder = { found: true, files: 4 }, interval = 60 as number | null } = {}) {
  const m = mockFetch([
    ...extra, { path: '/api/settings', body: settings(interval) }, { path: `${J}/scan-log`, body: log }, { path: `${J}/spec`, body: SPEC }, { path: `${J}/watch/folder`, body: folder },
    { method: 'PUT', path: `${J}/watch`, body: {} }, { method: 'DELETE', path: `${J}/watch` },
  ])
  const reload = vi.fn()
  const user = userEvent.setup()
  render(<TooltipProvider><AutomationPage job={j} gates={gates} reload={reload} /><ConfirmHost /></TooltipProvider>)
  return { user, reload, ...m }
}
const put = (calls: { method: string; body: unknown }[]) => calls.find((c) => c.method === 'PUT')?.body
const box = () => screen.findByRole('region', { name: 'Pemantauan folder' })
const row = async (file: string) => (await screen.findByText(file)).closest('li')!

describe('Otomasi, setting it up', () => {
  it('asks for a folder and which source it replaces; all kinds are on, which is saved as no limit', async () => {
    const { user, calls, reload } = setup()
    expect(await screen.findByText('Belum ada. File muncul di sini setelah sebuah folder dipantau.')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Mulai memantau' }))
    expect(screen.getAllByText('Belum diisi')).toHaveLength(2)
    expect(put(calls)).toBeUndefined()
    await user.type(screen.getByLabelText('Folder'), '  "D:\\laporan masuk" ')
    await user.selectOptions(screen.getByLabelText('File baru menggantikan'), 'rkap')
    expect(screen.getByText('Sekarang memakai rkap_nov.csv')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Mulai memantau' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(put(calls)).toEqual({ folder: 'D:\\laporan masuk', role: 'rkap', extensions: [] })
  })

  it('without a pipeline the source gets a name here', async () => {
    const { user, calls } = setup(job({ spec_version: null }), { extra: [{ path: `${J}/spec`, body: { version: 0, text: '' } }] })
    await user.type(await screen.findByLabelText('Folder'), 'D:\\a')
    await user.type(screen.getByLabelText('File baru menggantikan'), 'penjualan')
    await user.click(screen.getByRole('button', { name: 'Mulai memantau' }))
    await waitFor(() => expect(put(calls)).toMatchObject({ role: 'penjualan' }))
  })

  it('a kind covers its extensions; none at all is refused', async () => {
    const { user, calls } = setup(job({ watch: { ...WATCH, extensions: ['.csv', '.xlsx'] } }))
    await user.click(within(await box()).getByRole('button', { name: 'Ubah' }))
    for (const k of ['CSV', 'Excel']) expect(screen.getByRole('checkbox', { name: k })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Parquet' })).not.toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: 'CSV' }))
    await user.click(screen.getByRole('checkbox', { name: 'Excel' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Pilih minimal satu jenis')
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    expect(put(calls)).toBeUndefined()
    await user.click(screen.getByRole('checkbox', { name: 'CSV' }))
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(put(calls)).toEqual({ folder: 'D:\\masuk', role: 'rkap', extensions: ['.csv', '.tsv'] }))
    expect(await box()).toBeInTheDocument()
  })

  it('an untouched kind keeps exactly the extensions it had', async () => {
    const { user, calls } = setup(job({ watch: { ...WATCH, extensions: ['.csv'] } }))
    await user.click(within(await box()).getByRole('button', { name: 'Ubah' }))
    await user.click(screen.getByRole('checkbox', { name: 'Excel' }))
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(put(calls)).toMatchObject({ extensions: ['.xlsx', '.csv'] }))
  })

  it('a folder that does not exist is said at the field, and Batal keeps the old one', async () => {
    const { user, reload } = setup(job({ watch: WATCH }), { extra: [{ method: 'PUT', path: `${J}/watch`, status: 422, body: { detail: "'D:\\\\x' is not a folder" } }] })
    await user.click(within(await box()).getByRole('button', { name: 'Ubah' }))
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Folder ini tidak ditemukan.')
    expect(screen.getByLabelText('Folder')).toHaveAttribute('aria-invalid', 'true')
    expect(reload).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Batal' }))
    expect(await box()).toHaveTextContent('D:\\masuk')
  })
})

describe('Otomasi, while it watches', () => {
  it('says the folder, what it replaces, how often and what is there', async () => {
    setup(job({ watch: WATCH }))
    const b = await box()
    expect(within(b).getByRole('status')).toHaveTextContent('Folder ini dipantau')
    expect(b).toHaveTextContent('File baru menggantikan rkap (sekarang rkap_nov.csv). Diperiksa setiap menit.')
    await waitFor(() => expect(b).toHaveTextContent('Jenis yang diambil: Excel, CSV dan Parquet. Saat ini ada 4 file seperti itu di folder.'))
  })

  it('a folder that is gone is an error, not silence', async () => {
    setup(job({ watch: WATCH }), { folder: { found: false, files: 0 } })
    expect(await screen.findByRole('heading', { name: 'Folder tidak ditemukan' })).toBeInTheDocument()
    expect(await box()).toHaveTextContent('drive-nya terputus')
  })

  it('without automatic checks it says to press the button', async () => {
    setup(job({ watch: WATCH }), { interval: null })
    expect(await box()).toHaveTextContent('Pemeriksaan otomatis mati di server ini')
  })

  it.each([
    [[{ file: 'a.csv', add: {}, rebind: {} }], '1 file baru masuk'],
    [[], 'Tidak ada file baru'],
  ])('checking now with picked=%j says %s and reads the list again', async (picked, text) => {
    const sink = vi.fn()
    setToastSink(sink)
    const { user, calls, reload } = setup(job({ watch: WATCH }), { extra: [{ method: 'POST', path: `${J}/watch/scan`, body: { picked } }] })
    await user.click(within(await box()).getByRole('button', { name: 'Periksa sekarang' }))
    await waitFor(() => expect(sink).toHaveBeenCalledWith({ text, error: undefined }))
    expect(reload).toHaveBeenCalled()
    await waitFor(() => expect(calls.filter((c) => c.url === `${J}/scan-log`)).toHaveLength(2))
  })

  it('stopping asks first', async () => {
    const { user, calls, reload } = setup(job({ watch: WATCH }))
    await user.click(within(await box()).getByRole('button', { name: 'Berhenti memantau' }))
    const dlg = await screen.findByRole('alertdialog', { name: 'Berhenti memantau folder ini?' })
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    await user.click(within(dlg).getByRole('button', { name: 'Berhenti memantau' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.some((c) => c.method === 'DELETE' && c.url === `${J}/watch`)).toBe(true)
  })
})

describe('Otomasi, the files', () => {
  it('only the newest file that still waits has a button', async () => {
    setup(job({ watch: WATCH, run_requests: [{ reason: '', by: 'watch' }] }), { log: [DRIFT, FITS, TXT], gates: [driftGate] })
    const feb = await row('rkap_feb.csv')
    expect(feb).toHaveTextContent('Pipeline ditahan sampai ini ditinjau.')
    expect(within(feb).getByRole('link', { name: 'Tinjau perubahannya' })).toHaveAttribute('href', '#/rkap/approvals')
    const jan = await row('rkap_jan.csv')
    expect(jan).toHaveTextContent('Sudah digantikan file yang lebih baru.')
    expect(within(jan).queryByRole('link')).toBeNull()
    expect(await row('notes.txt')).toHaveTextContent('Dilewati, jenis file ini tidak dipantau.')
    expect(screen.queryByLabelText('Tampilkan')).toBeNull()
  })

  it('a file that fits leads to its request, until the request is gone', async () => {
    setup(job({ watch: WATCH, run_requests: [{ reason: '', by: 'watch' }] }), { log: [TXT, FITS] })
    expect(within(await row('rkap_jan.csv')).getByRole('link', { name: 'Buka permintaannya' })).toBeInTheDocument()
  })

  it('after the review nothing is left to press', async () => {
    setup(job({ watch: WATCH }), { log: [DRIFT] })
    expect(within(await row('rkap_feb.csv')).queryByRole('link')).toBeNull()
  })

  it('a long list can be narrowed down and shows 100 until asked for all', async () => {
    const many: ScanEntry[] = [DRIFT, ...Array.from({ length: 120 }, (_, i): ScanEntry => ({ at: ago(i + 2), file: `f${i}.csv`, result: 'ok', detail: 'no spec yet' }))]
    const { user } = setup(job({ watch: WATCH }), { log: many })
    await screen.findByText('f0.csv')
    expect(screen.queryByText('f110.csv')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Tampilkan semua (121)' }))
    expect(screen.getByText('f110.csv')).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Tampilkan'), 'Susunan berbeda (1)')
    expect(within(screen.getByRole('list', { name: 'File yang ditemukan' })).getAllByRole('listitem')).toHaveLength(1)
    await user.selectOptions(screen.getByLabelText('Tampilkan'), 'Dilewati (0)')
    expect(screen.getByText('Tidak ada yang seperti ini.')).toBeInTheDocument()
  })

  it('a list that cannot be read is an error with retry, not "nothing yet"', async () => {
    const { calls } = setup(job({ watch: WATCH }), { extra: [{ path: `${J}/scan-log`, status: 500, body: { detail: 'log rusak' } }] })
    const alert = (await screen.findByText('log rusak')).closest('[role="alert"]') as HTMLElement
    expect(screen.queryByText('Belum ada file yang ditemukan.')).toBeNull()
    await userEvent.click(within(alert).getByRole('button', { name: 'Coba lagi' }))
    await waitFor(() => expect(calls.filter((c) => c.url === `${J}/scan-log`)).toHaveLength(2))
  })
})
