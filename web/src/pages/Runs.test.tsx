import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

/** "Rincian" is remembered per browser; most runs are read without it. */
const withDetail = () => localStorage.setItem('mf-flag:run-detail', '1')
afterEach(() => localStorage.removeItem('mf-flag:run-detail'))

const items = () => within(screen.getByRole('navigation', { name: 'Riwayat eksekusi' })).getAllByRole('button')

describe('RunsPage', () => {
  it('small projects show no paging button; big ones page older runs in', async () => {
    setup()
    expect(screen.queryByRole('button', { name: 'Tampilkan lebih banyak' })).toBeNull()
    cleanup()
    const mk = (n: number) => summary({ at: `2026-10-${String(n % 28 + 1).padStart(2, '0')}T10:${String(n).padStart(2, '0')}:00Z`, ref: `r${n}` })
    const all = Array.from({ length: 30 }, (_, i) => mk(i))
    const { user, calls } = setup(job({ runs: all.slice(10) }), [], [
      { path: '/api/jobs/rkap/runs/last', body: { report: REPORT, text: '' } },
      { path: /\/runs\?limit=50$/, body: { runs: [...all].reverse(), total: 30, next_before: null } },
    ])
    expect(within(screen.getByRole('navigation', { name: 'Riwayat eksekusi' })).getAllByRole('listitem')).toHaveLength(20)
    await user.click(screen.getByRole('button', { name: 'Tampilkan lebih banyak' }))
    await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Riwayat eksekusi' })).getAllByRole('listitem')).toHaveLength(30))
    expect(screen.queryByRole('button', { name: 'Tampilkan lebih banyak' })).toBeNull()
    expect(calls.some((c) => c.url.endsWith('/runs?limit=50'))).toBe(true)
  })

  it('lists history newest first with the latest selected', async () => {
    setup()
    const list = screen.getByRole('navigation', { name: 'Riwayat eksekusi' })
    const opts = within(list).getAllByRole('button')
    expect(opts.map((o) => o.getAttribute('aria-current'))).toEqual(['true', null, null])
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    expect(opts[2]).toHaveTextContent(/v1.*Gagal/)
    await screen.findByText('Eksekusi terakhir')
  })

  it('opens on what matters: outcome, what went wrong and rows per table', async () => {
    const { user } = setup()
    expect(await screen.findByText('Eksekusi terakhir')).toBeInTheDocument()
    expect(screen.queryByText('sha 01234567')).toBeNull()
    expect(screen.queryByRole('button', { name: /Log mentah/ })).toBeNull()
    const table = screen.getByRole('table', { name: 'Buku besar eksekusi' })
    expect(within(table).queryByText('Total')).toBeNull()
    // A failed check is always written out; one that passed only on request.
    expect([...table.querySelectorAll('tr[data-check]')].map((x) => x.getAttribute('data-check'))).toEqual(['positif', 'unik'])
    await user.click(screen.getByRole('button', { name: 'Rincian' }))
    expect(within(table).getByText('Total')).toBeInTheDocument()
    expect(table.querySelectorAll('tr[data-check]')).toHaveLength(3)
    expect(localStorage.getItem('mf-flag:run-detail')).toBe('1')
  })

  it('the details add the rest: technical facts, rows in, time, totals, passed checks and the log', async () => {
    withDetail()
    const { user } = setup()
    expect(await screen.findByText('Eksekusi terakhir')).toBeInTheDocument()
    expect(screen.getByText('sha 01234567')).toBeInTheDocument()
    expect(screen.getByText('moyung 0.9.1')).toBeInTheDocument()
    const kpi = (label: string) => screen.getByText(label).previousElementSibling?.textContent
    expect(kpi('baris dibaca')).toBe('1.000')
    expect(kpi('output ditulis')).toBe('1 dari 2')
    expect(kpi('pemeriksaan lolos')).toBe('1 dari 3')
    expect(kpi('kolom hilang')).toBe('1')
    const ledger = within(screen.getByRole('table', { name: 'Buku besar eksekusi' }))
    const rowOf = (name: string) => ledger.getAllByText(name).map((e) => e.closest('tr')).find(Boolean)!
    expect(ledger.getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['Dibaca', 'Diolah', 'Ditulis', 'Pemeriksaan lain'])
    expect(within(rowOf('clean')).getByText('−100')).toBeInTheDocument()
    expect(within(rowOf('agg')).getByText('−888')).toBeInTheDocument()
    expect(within(rowOf('more')).getByText('+12')).toBeInTheDocument()
    expect(ledger.getByRole('img', { name: 'clean: 900 baris, 100 dibuang' })).toBeInTheDocument()
    expect(rowOf('extra')).toHaveTextContent('dilewati: positif gagal')
    expect(rowOf('Total')).toHaveTextContent('1.000dibaca')
    expect(rowOf('Total')).toHaveTextContent('12ditulis')
    expect(rowOf('positif')).toHaveTextContent('gagal: 3 baris bermasalah')
    expect(screen.getByText('3 baris negatif')).toBeInTheDocument()
    const problems = screen.getByRole('region', { name: 'Masalah' })
    expect(within(problems).getByText('step clean')).toBeInTheDocument()
    expect(within(problems).getByText('kolom x kosong')).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Peringatan' })).getByText('delimiter ditebak')).toBeInTheDocument()
    expect(screen.queryByText('run-rkap-v3.txt')).toBeNull()
    await user.click(screen.getByRole('button', { name: /Log mentah/ }))
    expect(screen.getByText('run-rkap-v3.txt')).toBeInTheDocument()
  })

  it('rerun posts a run when nothing blocks', async () => {
    const { user, calls, reload } = setup(job(), [], [
      { path: '/api/jobs/rkap/runs/last', body: { report: { ...REPORT, checks: [], blocked: {}, verify: null }, text: '' } },
      { method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } },
    ])
    await user.click(await screen.findByRole('button', { name: 'Jalankan ulang' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/jobs/rkap/runs')).toBe(true)
    expect(screen.getByText('tanpa pemeriksaan')).toBeInTheDocument()
  })

  it('rerun is a link to approvals while a run gate blocks', async () => {
    const g: Gate = { checkpoint: 'after_spec', mode: 'required', blocking: true, reason: '', ref: 'v3', blocks: 'run', approval: null }
    const { user } = setup(job({ spec_version: 4 }), [g])
    await user.click(await screen.findByRole('button', { name: 'Jalankan v4' }))
    expect(location.hash).toBe('#/rkap/approvals')
  })

  it('rerun is disabled while running', async () => {
    setup(job({ running: true }))
    expect(await screen.findByRole('button', { name: 'Berjalan...' })).toBeDisabled()
  })

  it('selecting an older run shows it in the same ledger and can go back', async () => {
    withDetail()
    const { user } = setup(job(), [], [
      { path: '/api/jobs/rkap/runs/last', body: { report: REPORT, text: '' } },
      { path: /\/spec(\?|$)/, body: { version: 1, text: JSON.stringify({ steps: [{ id: 'clean', node: 'filter', inputs: ['rkap'], config: { where: 'x > 0' } }], checks: { positif: { kind: 'range', table: 'clean', column: 'x', min: 0 } } }) } },
    ])
    await screen.findByText('Eksekusi terakhir')
    await user.click(items()[2])
    expect(screen.getByText('ringkasan eksekusi lama')).toBeInTheDocument()
    expect(screen.getByText('sha deadbeef')).toBeInTheDocument()
    const kpi = (label: string) => screen.getByText(label).previousElementSibling?.textContent
    expect(kpi('pemeriksaan gagal')).toBe('1')
    expect(kpi('output ditulis')).toBe('0 dari 1')
    const old = await screen.findByRole('table', { name: 'Buku besar eksekusi' })
    await waitFor(() => expect(old).toHaveTextContent('−80'))
    expect(old.querySelector('tr[data-check]')).toHaveTextContent('positif')
    expect(within(old).queryByRole('columnheader', { name: 'Waktu' })).toBeNull()
    expect(screen.getByText('rkap.csv')).toBeInTheDocument()
    expect(screen.getByText('rkap: drift')).toBeInTheDocument()
    expect(screen.getByText('dilewati', { selector: 'span' })).toBeInTheDocument()
    expect(items().map((o) => o.getAttribute('aria-current'))).toEqual([null, null, 'true'])
    await user.click(screen.getByRole('button', { name: 'Ke eksekusi terakhir' }))
    expect(screen.getByText('Eksekusi terakhir')).toBeInTheDocument()
  })

  it('an older run without node rows says so', async () => {
    const { user } = setup()
    await screen.findByText('Eksekusi terakhir')
    await user.click(items()[1])
    expect(screen.getByText('Ringkasan eksekusi ini tidak menyimpan baris per tabel, hanya output.')).toBeInTheDocument()
    await user.click(items()[0])
    expect(screen.getByText('Eksekusi terakhir')).toBeInTheDocument()
  })

  it('no runs: empty history and empty state', async () => {
    setup(job({ runs: [] }), [], [{ path: '/api/jobs/rkap/runs/last', body: { report: null, text: '' } }])
    expect(await screen.findByText('Belum ada eksekusi')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Buka riwayat eksekusi' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Riwayat eksekusi' })).toBeNull()
  })

  it('a failing last-run request shows an alert with retry', async () => {
    setup(job(), [], [{ path: '/api/jobs/rkap/runs/last', status: 500, body: { detail: 'report rusak' } }])
    expect(await screen.findByRole('alert')).toHaveTextContent('report rusak')
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })
})

const V1_WARNINGS = [
  'sources.rkap: 243 more filled row(s) lie below the table after 2 empty row(s), such as a grand total; they are not read. A larger end (until_blank_rows(N)) reads them.',
  "outputs.rkap_long: 70 row(s) with a total label in 'Keterangan'; add a drop_rows step with drop_regex to remove them",
]
const V1: RunReport = {
  status: 'ok', issues: [], warnings: V1_WARNINGS, seconds: 0.19, ref: 'v1', spec_sha256: 'abc12345ff', engine_version: '0.1.0', blocked: {},
  nodes: [
    { id: 'rkap', kind: 'source', node: 'excel', rows_in: 0, rows_out: 163, columns: 21, seconds: 0.01, note: '', schema_out: [] },
    { id: 'detail', kind: 'step', node: 'filter', rows_in: 163, rows_out: 158, columns: 21, seconds: 0.06, note: '', schema_out: [] },
    { id: 'long', kind: 'step', node: 'unpivot', rows_in: 158, rows_out: 1747, columns: 3, seconds: 0.01, note: '', schema_out: [], facts: { value_columns: 14, potential_rows: 2212, nulls_dropped: 465 } },
  ],
  outputs: [{ name: 'rkap_long', path: 'rkap_long.parquet', format: 'parquet', rows: 1747, columns: 3 }],
  checks: [{ name: 'ada_baris', kind: 'row_count', severity: 'error', passed: true, bad_rows: 0, message: '' }],
  verify: { status: 'unexplained', checked: 19, lost: ['rkap.Desain Harian (81 non-zero)', 'rkap.Desain Tahunan (86 non-zero)'], excluded: [], skipped: [] },
}
const RULE = 'Memastikan tabel punya minimal 100 baris'
const v1Job = () => job({ spec_version: 2, runs: [summary({ ref: 'v1', seconds: 0.19, rows: { rkap_long: 1747 } })] })
const v1Routes = (): Route[] => [
  { path: '/api/jobs/rkap/runs/last', body: { report: V1, text: 'run v1 ok' } },
  { path: '/api/jobs/rkap/spec', body: { version: 1, text: JSON.stringify({ checks: { ada_baris: { kind: 'row_count', table: 'long', min: 100, severity: 'error' } } }) } },
]

describe('RunsPage: a run that finished but warns', () => {
  it('is yellow "Berhasil · 2 peringatan" in the header and in the history, never plain green', async () => {
    const { user } = setup(v1Job(), [], v1Routes())
    await user.click(screen.getByRole('button', { name: 'Buka riwayat eksekusi' }))
    const head = (await screen.findByText('Eksekusi terakhir')).closest('h1')!
    const badge = within(head).getByText('Berhasil · 2 peringatan').closest('[data-level]')!
    expect(badge).toHaveAttribute('data-level', 'warn')
    const item = within(screen.getByRole('navigation', { name: 'Riwayat eksekusi' })).getByRole('button')
    expect(item).toHaveTextContent('Berhasil · 2 peringatan')
    expect(item.querySelector('[data-level]')).toHaveAttribute('data-level', 'warn')
  })

  it('shows the warnings right under the header, before the figures, with impact and fix buttons', async () => {
    setup(v1Job(), [], v1Routes())
    const panel = await screen.findByRole('region', { name: 'Peringatan' })
    expect(within(panel).getByText('Peringatan (2)')).toBeInTheDocument()
    expect(within(panel).getByText('243 baris di bawah tabel tidak terbaca')).toBeInTheDocument()
    expect(within(panel).getByText(/setelah 2 baris kosong/)).toBeInTheDocument()
    expect(within(panel).getByText('70 baris total ikut masuk output')).toBeInTheDocument()
    expect(within(panel).getByText('rkap')).toBeInTheDocument()
    expect(within(panel).getByText('rkap_long')).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Tambah until_blank_rows(3)' })).toBeInTheDocument()
    expect(within(panel).getByRole('button', { name: 'Tambah langkah drop_rows (drop_regex)' })).toBeInTheDocument()
    const kpi = screen.getByText('baris dibaca').closest('[role="group"]')!
    expect(panel.compareDocumentPosition(kpi) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('each fix button stages the suggestion for its node and opens Alur', async () => {
    const { user } = setup(v1Job(), [], v1Routes())
    await user.click(await screen.findByRole('button', { name: 'Tambah until_blank_rows(3)' }))
    expect(location.hash).toBe('#/rkap/flow')
    expect(JSON.parse(sessionStorage.getItem('mf-suggestion')!)).toMatchObject({ job: 'rkap', nodeId: 'src:rkap', notice: { code: 'source_rows_unread' } })
    await user.click(screen.getByRole('button', { name: 'Tambah langkah drop_rows (drop_regex)' }))
    expect(JSON.parse(sessionStorage.getItem('mf-suggestion')!)).toMatchObject({ nodeId: 'out:rkap_long', notice: { code: 'output_total_label' } })
    sessionStorage.clear()
  })

  it('rows read says how many were detected but not read, and lost columns open a list by source', async () => {
    const { user } = setup(v1Job(), [], v1Routes())
    await screen.findByText('Eksekusi terakhir')
    const kpi = (l: string) => screen.getByText(l).previousElementSibling?.textContent
    expect(kpi('baris dibaca')).toBe('163 dari 406')
    expect(kpi('kolom hilang')).toBe('2')
    expect(screen.queryByRole('region', { name: 'Kolom hilang' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /kolom hilang/ }))
    const list = screen.getByRole('region', { name: 'Kolom hilang' })
    expect(within(list).getByText('rkap')).toBeInTheDocument()
    expect(within(list).getByText('Desain Harian')).toBeInTheDocument()
    expect(within(list).getByText('81 nilai')).toBeInTheDocument()
  })

  it('the ledger has every table of the run, the check under the table it tests, and the time left over', async () => {
    withDetail()
    setup(v1Job(), [], v1Routes())
    expect(await screen.findByText(RULE)).toBeInTheDocument()
    const table = screen.getByRole('table', { name: 'Buku besar eksekusi' })
    const names = [...table.querySelectorAll('tr[data-state], tr[data-check]')].map((r) => r.querySelector('button')!.textContent)
    expect(names).toEqual(['rkap', 'detail', 'long', 'ada_baris', 'rkap_long'])
    const rowOf = (n: string) => within(table).getByText(n).closest('tr')!
    expect(rowOf('detail')).toHaveTextContent('163158−5')
    expect(rowOf('long')).toHaveTextContent('+1.589')
    expect(rowOf('long')).toHaveTextContent('465 sel kosong dibuang')
    expect(rowOf('ada_baris')).toHaveTextContent('lolos')
    expect(rowOf('Total')).toHaveTextContent('0,11 s di luar tabel')
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Tabel', 'Yang dilakukan', 'Gambar jumlah baris', 'Masuk', 'Baris', 'Selisih', 'Waktu'])
    expect(screen.queryByRole('rowheader', { name: 'Pemeriksaan lain' })).toBeNull()
  })

  it('a name in the ledger opens that node in Alur', async () => {
    withDetail()
    const { user } = setup(v1Job(), [], v1Routes())
    await screen.findByText(RULE)
    const table = within(screen.getByRole('table', { name: 'Buku besar eksekusi' }))
    await user.click(table.getByRole('button', { name: 'ada_baris' }))
    expect(JSON.parse(sessionStorage.getItem('mf-suggestion')!)).toEqual({ job: 'rkap', nodeId: 'check:ada_baris' })
    expect(location.hash).toBe('#/rkap/flow')
    sessionStorage.clear()
  })

  it('figures are right from the first frame: nothing counts up', async () => {
    setup(v1Job(), [], v1Routes())
    const label = await screen.findByText('baris dibaca')
    expect(label.previousElementSibling).toHaveTextContent('163 dari 406')
    await new Promise((r) => setTimeout(r, 120))
    expect(label.previousElementSibling).toHaveTextContent('163 dari 406')
  })
})

describe('RunsPage: check rules', () => {
  it('warns when the spec with the check rules cannot be loaded, and still shows the checks', async () => {
    setup(v1Job(), [], [v1Routes()[0], { path: '/api/jobs/rkap/spec', status: 500, body: { detail: 'boom' } }])
    expect(await screen.findByText(/Aturan pemeriksaan tidak bisa dimuat dari spec v1/)).toBeInTheDocument()
    expect(screen.queryByText(RULE)).toBeNull()
  })

  it('no warning when the rules load', async () => {
    withDetail()
    setup(v1Job(), [], v1Routes())
    expect(await screen.findByText(RULE)).toBeInTheDocument()
    expect(screen.queryByText(/Aturan pemeriksaan tidak bisa dimuat/)).toBeNull()
  })
})

describe('RunsPage: history panel', () => {
  it('starts closed with fewer than 3 runs, opens and closes on demand; with 3 or more it starts open', async () => {
    const { user } = setup(v1Job(), [], v1Routes())
    expect(screen.queryByRole('navigation', { name: 'Riwayat eksekusi' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Buka riwayat eksekusi' }))
    expect(screen.getByRole('navigation', { name: 'Riwayat eksekusi' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tutup riwayat eksekusi' }))
    expect(screen.queryByRole('navigation', { name: 'Riwayat eksekusi' })).toBeNull()
  })

  it('a failed run is red; an older run with a warning count is yellow in the list', async () => {
    const j = job({ runs: [summary({ at: 'a', ref: 'v1', warnings: 2 }), summary({ at: 'b', ref: 'v2', status: 'failed' }), summary({ at: 'c', ref: 'v3' })] })
    setup(j, [], v1Routes())
    const opts = within(screen.getByRole('navigation', { name: 'Riwayat eksekusi' })).getAllByRole('button')
    const level = (o: HTMLElement) => o.querySelector('[data-level]')!.getAttribute('data-level')
    expect(opts.map(level)).toEqual(['ok', 'failed', 'warn'])
    expect(within(opts[2]).getByText('Berhasil · 2 peringatan')).toBeInTheDocument()
  })
})

describe('RunsPage: diagnosis and comparison', () => {
  it('a failed run says so, names where it failed, and opens that node in Alur', async () => {
    const failed: RunReport = { ...REPORT, status: 'failed', outputs: [], blocked: {}, issues: [{ where: 'steps.clean', message: 'kolom Qty tidak ditemukan' }] }
    const { user } = setup(job(), [], [{ path: '/api/jobs/rkap/runs/last', body: { report: failed, text: 'log' } }])
    const box = await screen.findByRole('region', { name: 'Masalah' })
    expect(box).toHaveTextContent('Eksekusi gagal. Tidak ada output yang ditulis pada eksekusi ini.')
    expect(box).toHaveTextContent('Terjadi di steps.clean')
    await user.click(within(box).getByRole('button', { name: 'Buka node' }))
    expect(JSON.parse(sessionStorage.getItem('mf-suggestion')!)).toEqual({ job: 'rkap', nodeId: 'step:clean' })
    expect(window.location.hash).toBe('#/rkap/flow')
  })

  it('"Lihat log" opens the raw log', async () => {
    const { user } = setup()
    const box = await screen.findByRole('region', { name: 'Masalah' })
    await user.click(within(box).getByRole('button', { name: 'Lihat log' }))
    expect(screen.getByRole('button', { name: /Log mentah/ })).toHaveAttribute('aria-expanded', 'true')
  })

  it('an older run says in a few words what is different in the latest one', async () => {
    const { user } = setup()
    await screen.findByText('Eksekusi terakhir')
    await user.click(items()[2])
    const cmp = screen.getByRole('region', { name: 'Perbandingan dengan eksekusi terakhir' })
    expect(within(cmp).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['positif sudah lolos', 'hasil ditulis, 12 baris'])
    expect(within(cmp).queryByRole('table')).toBeNull()
    await user.click(items()[1])
    expect(screen.getByText('Hasilnya sama dengan eksekusi terakhir.')).toBeInTheDocument()
  })

  it('an older run is compared with the latest from history lines, and says what was not recorded', async () => {
    withDetail()
    const { user } = setup()
    await screen.findByText('Eksekusi terakhir')
    await user.click(items()[2])
    const cmp = screen.getByRole('region', { name: 'Perbandingan dengan eksekusi terakhir' })
    expect(cmp).toHaveTextContent('sha tidak tercatat')
    const row = within(cmp).getByRole('row', { name: /^hasil baris/ })
    expect(row).toHaveTextContent('tidak tercatat')
    expect(cmp).toHaveTextContent('Sudah lolos: positif')
    expect(cmp).toHaveTextContent('Output dilewati: 1 → 0')
  })
})
