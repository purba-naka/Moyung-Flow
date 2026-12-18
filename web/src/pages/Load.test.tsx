import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Gate, Job, RunSummary } from '../api'
import { TooltipProvider } from '../components/ui/tooltip'
import { setToastSink } from '../lib'
import { mockFetch, type Route } from '../test/fetchMock'
import { LoadPage } from './Load'

afterEach(() => setToastSink(null))

const run = (over: Partial<RunSummary> = {}): RunSummary => ({
  at: '2026-11-30T10:00:00Z', ref: 'v3', status: 'ok', seconds: 1, rows: { hasil: 12 }, checks_failed: [], blocked: [], drift: '', ...over,
})
const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [{ id: 'f1', filename: 'rkap.csv', sha256: 'a', kind: 'csv' }], spec_version: 3, pending: [], approvals: {},
  policy: { checkpoints: {} }, runs: [run()], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {},
  last_run_error: null, ...over,
})
const loadGate = (over: Partial<Gate> = {}): Gate => ({
  checkpoint: 'before_load', mode: 'required', blocking: false, reason: "before_load needs a person's approval; none given yet", ref: 'v3', blocks: 'load',
  approval: { by: 'budi', at: '2026-11-30T09:00:00Z', ref: 'v3' }, ...over,
})
const SPEC = { version: 3, text: JSON.stringify({ outputs: { hasil: { input: 'x', load: { table: 'DW.HASIL', mode: 'merge', keys: ['unit'] } }, lain: { input: 'y', load: { table: 'DW.LAIN', mode: 'replace' } }, plain: { input: 'z' } } }) }

async function fillTarget(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText('Database'), 'DB')
  await user.type(screen.getByLabelText('Schema'), 'S')
  await user.type(screen.getByLabelText('Stage'), '@s')
}

function setup(j = job(), gates: Gate[] = [loadGate()], extra: Route[] = []) {
  const m = mockFetch([...extra, { path: '/api/jobs/rkap/spec', body: SPEC }])
  const reload = vi.fn()
  const user = userEvent.setup()
  render(<TooltipProvider><LoadPage job={j} gates={gates} reload={reload} /></TooltipProvider>)
  return { user, reload, ...m }
}

describe('LoadPage - warehouse', () => {
  it('shows tabs, loading, then the plan form with loadable outputs only', async () => {
    setup()
    expect(screen.getByRole('tab', { name: 'Muat ke warehouse' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('heading', { level: 1, name: 'Muat & ML' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Memuat')
    const out = await screen.findByLabelText('Output')
    expect([...(out as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['hasil -> DW.HASIL (merge)', 'lain -> DW.LAIN (replace)'])
    expect(screen.getByText('2/2 terpenuhi')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Buat rencana' })).toBeEnabled()
  })

  it('plan sends the form fields and shows the SQL', async () => {
    const { user, calls, reload } = setup(job(), [loadGate()], [{ method: 'POST', path: '/api/jobs/rkap/load/plan', body: { text: 'COPY INTO DW.LAIN ...' } }])
    await user.selectOptions(await screen.findByLabelText('Output'), 'lain')
    await user.selectOptions(screen.getByLabelText('Platform'), 'bigquery')
    await user.type(screen.getByLabelText('Database'), 'ANALYTICS')
    await user.type(screen.getByLabelText('Schema'), 'PUBLIC')
    await user.type(screen.getByLabelText('Stage'), '@stg')
    await user.type(screen.getByLabelText('Kolom tabel target (opsional)'), 'unit VARCHAR{Enter}{Enter}  qty DOUBLE  ')
    await user.click(screen.getByRole('button', { name: 'Buat rencana' }))
    expect(await screen.findByText('COPY INTO DW.LAIN ...')).toBeInTheDocument()
    expect(screen.getByText('lain → bigquery')).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({
      platform: 'bigquery', output: 'lain', database: 'ANALYTICS', schema: 'PUBLIC', stage: '@stg', existing_columns: ['unit VARCHAR', 'qty DOUBLE'],
    })
    expect(reload).toHaveBeenCalled()
  })

  it('a plan error is shown as an alert', async () => {
    const { user } = setup(job(), [loadGate()], [{ method: 'POST', path: '/api/jobs/rkap/load/plan', status: 400, body: { detail: 'kolom qty tidak ada di target' } }])
    await fillTarget(user)
    await user.click(await screen.findByRole('button', { name: 'Buat rencana' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('kolom qty tidak ada di target')
  })

  it('copy SQL uses the clipboard', async () => {
    const { user } = setup(job(), [loadGate()], [{ method: 'POST', path: '/api/jobs/rkap/load/plan', body: { text: 'SQL' } }])
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await fillTarget(user)
    await user.click(await screen.findByRole('button', { name: 'Buat rencana' }))
    await user.click(await screen.findByRole('button', { name: 'Salin SQL' }))
    expect(writeText).toHaveBeenCalledWith('SQL')
  })

  it.each([
    ['no run', job({ runs: [] }), [loadGate()], 'Belum ada eksekusi'],
    ['failed run', job({ runs: [run({ status: 'failed' })] }), [loadGate()], /gagal/],
    ['stale run', job({ runs: [run({ ref: 'v2' })] }), [loadGate()], /spec sekarang/],
    ['blocking gate', job(), [loadGate({ blocking: true, approval: null })], 'Belum disetujui.'],
  ] as const)('%s locks the plan button', async (_n, j, gates, text) => {
    const { calls } = setup(j, [...gates])
    expect(await screen.findByText(text)).toBeInTheDocument()
    const btn = screen.getByRole('button', { name: 'Buat rencana' })
    expect(btn).toHaveAttribute('aria-disabled', 'true')
    expect(btn).toBeEnabled()
    btn.focus()
    expect(btn).toHaveFocus()
    expect(btn).toHaveAccessibleDescription(/prasyarat di langkah 1/)
    expect(screen.getByText('Terkunci sampai prasyarat terpenuhi.')).toBeInTheDocument()
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('database, schema and stage are required before posting', async () => {
    const { user, calls } = setup()
    const db = await screen.findByLabelText('Database')
    expect(db).toBeRequired()
    await user.click(db)
    await user.tab()
    expect(db).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getAllByText('Wajib diisi')).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: 'Buat rencana' }))
    expect(screen.getAllByText('Wajib diisi')).toHaveLength(3)
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('without loadable outputs shows an empty state', async () => {
    mockFetch([{ path: '/api/jobs/rkap/spec', body: { version: 0, text: '' } }])
    render(<TooltipProvider><LoadPage job={job()} gates={[]} reload={vi.fn()} /></TooltipProvider>)
    await userEvent.click(screen.getByRole('tab', { name: 'Muat ke warehouse' }))
    expect(await screen.findByText('Belum ada output dengan load')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Buka Alur untuk Edit JSON' })).toHaveAttribute('href', '#/rkap/flow')
  })

  it('a spec error shows an alert', async () => {
    mockFetch([{ path: '/api/jobs/rkap/spec', status: 500, body: { detail: 'spec hilang' } }])
    render(<TooltipProvider><LoadPage job={job()} gates={[]} reload={vi.fn()} /></TooltipProvider>)
    await userEvent.click(screen.getByRole('tab', { name: 'Muat ke warehouse' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('spec hilang')
  })

  it('without load work the page opens on Hasil data: written and skipped outputs of the last run', async () => {
    mockFetch([{ path: '/api/jobs/rkap/runs/last', body: { text: '', report: {
      status: 'partial', issues: [], warnings: [], seconds: 1, ref: 'v3', spec_sha256: 'a', engine_version: '1', verify: null, nodes: [], checks: [],
      blocked: { extra: ['positif'] }, outputs: [{ name: 'hasil', path: 'out/hasil.parquet', format: 'parquet', rows: 1200, columns: 4 }],
    } } }])
    render(<TooltipProvider><LoadPage job={job()} gates={[]} reload={vi.fn()} /></TooltipProvider>)
    expect(screen.getByRole('tab', { name: 'Hasil data' })).toHaveAttribute('aria-selected', 'true')
    const written = (await screen.findByText('out/hasil.parquet')).closest('tr')!
    expect(written).toHaveTextContent('1.200')
    expect(written).toHaveTextContent('Ditulis')
    expect(screen.getByText('extra').closest('tr')).toHaveTextContent('Dilewati')
  })

  const REPORT = {
    status: 'ok', issues: [], warnings: [], seconds: 1, ref: 'v3', spec_sha256: 'a', engine_version: '1', checks: [], blocked: {},
    verify: { status: 'ok', checked: 1, lost: [], excluded: [], values: [], skipped: [] },
    nodes: [
      { id: 'sales', kind: 'source', node: 'csv', rows_in: 0, rows_out: 3, columns: 2, seconds: 0, note: '', schema_out: [] },
      { id: 'big', kind: 'step', node: 'filter', rows_in: 3, rows_out: 2, columns: 2, seconds: 0, note: '', schema_out: [] },
    ],
    outputs: [{ name: 'big_out', path: 'big_out.parquet', format: 'parquet', rows: 2, columns: 2 }],
  }
  const OUT = '/api/jobs/rkap/outputs/big_out'
  const viewer = (extra: Route[] = []) => mockFetch([
    ...extra,
    { path: '/api/jobs/rkap/runs/last', body: { text: '', report: REPORT } },
    { path: `${OUT}/sample`, body: { output: 'big_out', format: 'parquet', columns: [{ name: 'Item', type: 'VARCHAR' }, { name: 'Qty', type: 'BIGINT' }], rows: [['pen', 2], ['pad', null]], positions: [1, 2], matched: 2, total: 2, basis: 'head' } },
    { path: `${OUT}/totals`, body: { output: 'big_out', ref: 'v3', rows: 2, totals: { Qty: 5 }, steps: ['big'], sources: [{ source: 'sales', file: 's.csv', totals: { Qty: 6 } }], verify: REPORT.verify } },
  ])

  it('an output opens like a dataset: its rows, a NULL shown as kosong, and the scope', async () => {
    const { calls } = viewer()
    const user = userEvent.setup()
    render(<TooltipProvider><LoadPage job={job()} gates={[]} reload={vi.fn()} /></TooltipProvider>)
    await user.click(await screen.findByRole('button', { name: 'Lihat data big_out' }))
    expect(screen.getByRole('heading', { name: 'big_out' })).toBeInTheDocument()
    const grid = await screen.findByRole('table')
    expect(within(grid).getByRole('cell', { name: 'pen' })).toBeInTheDocument()
    expect(within(grid).getByText('kosong')).toBeInTheDocument()
    expect(screen.getByText(/seluruh 2 baris output/)).toBeInTheDocument()
    expect(calls.some((c) => c.url === `${OUT}/sample?strategy=head&n=50`)).toBe(true)
    await user.click(screen.getByRole('button', { name: /Semua output/ }))
    expect(await screen.findByText('big_out.parquet')).toBeInTheDocument()
  })

  it('Unduh offers the original file, CSV and Excel as plain download links', async () => {
    viewer()
    const user = userEvent.setup()
    render(<TooltipProvider><LoadPage job={job()} gates={[]} reload={vi.fn()} /></TooltipProvider>)
    await user.click(await screen.findByRole('button', { name: 'Lihat data big_out' }))
    await user.click(screen.getByRole('button', { name: 'Unduh' }))
    const list = screen.getByRole('list', { name: 'Format unduhan' })
    expect(within(list).getByRole('link', { name: /File asli/ })).toHaveAttribute('href', `${OUT}/download?format=original`)
    expect(within(list).getByRole('link', { name: /CSV/ })).toHaveAttribute('href', `${OUT}/download?format=csv`)
    expect(within(list).getByRole('link', { name: /Excel/ })).toHaveAttribute('href', `${OUT}/download?format=xlsx`)
    await user.click(within(list).getByRole('link', { name: /CSV/ }))
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Format unduhan' })).toBeNull())
  })

  it('Rekonsiliasi shows moyung verification and output vs source totals with the difference', async () => {
    viewer()
    const user = userEvent.setup()
    render(<TooltipProvider><LoadPage job={job()} gates={[]} reload={vi.fn()} /></TooltipProvider>)
    await user.click(await screen.findByRole('button', { name: 'Lihat data big_out' }))
    await user.click(screen.getByRole('tab', { name: 'Rekonsiliasi' }))
    expect(await screen.findByText(/semua kolom angka sumber terlacak ke output/)).toBeInTheDocument()
    const row = screen.getByRole('cell', { name: 'Qty' }).closest('tr')!
    expect(row).toHaveTextContent('5')
    expect(row).toHaveTextContent('6')
    expect(row).toHaveTextContent('−1')
  })

  it('Lineage lists the source and steps that built the output with rows in and out', async () => {
    viewer()
    const user = userEvent.setup()
    render(<TooltipProvider><LoadPage job={job()} gates={[]} reload={vi.fn()} /></TooltipProvider>)
    await user.click(await screen.findByRole('button', { name: 'Lihat data big_out' }))
    await user.click(screen.getByRole('tab', { name: 'Lineage' }))
    const steps = within(await screen.findByRole('list', { name: 'Lineage output' })).getAllByRole('listitem')
    expect(steps.map((s) => s.textContent)).toEqual([
      expect.stringContaining('sales'), expect.stringContaining('big'), expect.stringContaining('2 baris ditulis'),
    ])
    expect(steps[1]).toHaveTextContent('(−1)')
  })

  it('record result: rows required for ok, then posts the record', async () => {
    const planned = { output: 'hasil', platform: 'snowflake', table: 'DW.HASIL', ref: 'v3' }
    const { user, calls, reload } = setup(job({ planned }), [loadGate()], [{ method: 'POST', path: '/api/jobs/rkap/load/record', body: {} }])
    const catat = await screen.findByRole('button', { name: 'Catat' })
    await user.click(catat)
    expect(screen.getByRole('spinbutton', { name: 'Jumlah baris' })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Wajib diisi')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
    await user.type(screen.getByRole('spinbutton', { name: 'Jumlah baris' }), '12')
    await user.type(screen.getByRole('textbox', { name: 'Catatan' }), 'lancar')
    await user.click(catat)
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.find((c) => c.url.endsWith('/load/record'))!.body).toEqual({ output: 'hasil', status: 'ok', rows: 12, note: 'lancar' })
  })

  it('a failed load can be recorded without rows', async () => {
    const planned = { output: 'hasil', platform: 'snowflake', table: 'DW.HASIL', ref: 'v3' }
    const { user, calls } = setup(job({ planned }), [loadGate()], [{ method: 'POST', path: '/api/jobs/rkap/load/record', body: {} }])
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Hasil' }), 'failed')
    expect(screen.getByRole('textbox', { name: 'Catatan' })).toHaveAttribute('placeholder', 'Pesan error dari warehouse')
    await user.click(screen.getByRole('button', { name: 'Catat' }))
    await waitFor(() => expect(calls.find((c) => c.url.endsWith('/load/record'))?.body).toEqual({ output: 'hasil', status: 'failed', rows: 0, note: '' }))
  })

  it('load history lists newest first', async () => {
    setup(job({ loads: [
      { output: 'hasil', platform: 'snowflake', table: 'DW.HASIL', status: 'ok', rows: 1200, note: '', at: '2026-11-01T00:00:00Z', ref: 'v2' },
      { output: 'hasil', platform: 'snowflake', table: 'DW.HASIL', status: 'failed', rows: 0, note: 'timeout' },
    ] }))
    expect(await screen.findByText('2 catatan')).toBeInTheDocument()
    const rows = screen.getAllByRole('row')
    expect(rows[1]).toHaveTextContent('timeout')
    expect(rows[2]).toHaveTextContent('1.200')
  })
})

describe('LoadPage - ML', () => {
  it('lists files and outputs and queries ml_candidates with a debounced target', async () => {
    const { user, calls } = setup(job(), [], [{ method: 'POST', path: '/api/jobs/rkap/tools/ml_candidates', body: { text: 'kandidat: qty' } }])
    await user.click(screen.getByRole('tab', { name: 'Persiapan ML' }))
    expect(await screen.findByText('kandidat: qty')).toBeInTheDocument()
    const table = screen.getByLabelText('Tabel') as HTMLSelectElement
    expect([...table.options].map((o) => o.value)).toEqual(['F1', 'hasil'])
    expect(screen.getByText('spec belum punya bagian ml')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Target (opsional)'), 'qty')
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('ml_candidates')).map((c) => c.body)).toContainEqual({ table: 'F1', target: 'qty' }))
    await user.selectOptions(table, 'hasil')
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('ml_candidates')).at(-1)!.body).toMatchObject({ table: 'hasil' }))
  })

  it('shows a tool error as an alert and an empty state without tables', async () => {
    const { user } = setup(job({ has_ml: true }), [], [{ method: 'POST', path: '/api/jobs/rkap/tools/ml_candidates', body: { error: 'tabel kosong' } }])
    await user.click(screen.getByRole('tab', { name: 'Persiapan ML' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('tabel kosong')
    expect(screen.getByText('spec punya bagian ml')).toBeInTheDocument()
  })

  it('a failed request shows an error box with retry', async () => {
    const { user } = setup(job(), [], [{ method: 'POST', path: '/api/jobs/rkap/tools/ml_candidates', status: 500, body: { detail: 'server mati' } }])
    await user.click(screen.getByRole('tab', { name: 'Persiapan ML' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('server mati')
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })

  it('empty state without files or runs', async () => {
    const { user } = setup(job({ files: [], runs: [] }), [])
    await user.click(screen.getByRole('tab', { name: 'Persiapan ML' }))
    expect(screen.getByText('Belum ada tabel')).toBeInTheDocument()
  })
})
