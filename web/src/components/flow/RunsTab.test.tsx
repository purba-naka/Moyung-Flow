import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Job, RunReport, RunSummary } from '@/api'
import { TooltipProvider } from '@/components/ui/tooltip'
import { mockFetch, type Route } from '@/test/fetchMock'
import RunsTab from './RunsTab'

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

function setup(j = job(), report: RunReport | null = REPORT, routes: Route[] = []) {
  const m = mockFetch(routes)
  const onOpen = vi.fn(), onFix = vi.fn()
  const user = userEvent.setup()
  render(<TooltipProvider><RunsTab job={j} report={report} text={'run v3 partial\n  wrote hasil 12 rows'} validation={null} onOpen={onOpen} onFix={onFix} /></TooltipProvider>)
  return { user, onOpen, onFix, ...m }
}
const facts = () => screen.getByRole('group', { name: 'Ringkasan eksekusi' })
const table = () => screen.getByRole('table', { name: 'Hasil per tabel' })
const lines = () => [...table().querySelectorAll('[data-state], [data-check]')]
const lineOf = (name: string) => lines().find((l) => l.querySelector('button, .font-medium')?.textContent === name) as HTMLElement

/** "Rincian" is remembered per browser; most runs are read without it. */
const withDetail = () => localStorage.setItem('mf-flag:run-detail', '1')
afterEach(() => localStorage.removeItem('mf-flag:run-detail'))

const items = () => within(screen.getByRole('navigation', { name: 'Riwayat eksekusi' })).getAllByRole('listitem').map((li) => within(li).getByRole('button'))

describe('RunsTab', () => {
  it('small projects show no paging button; big ones page older runs in', async () => {
    setup()
    expect(screen.queryByRole('button', { name: 'Tampilkan lebih banyak' })).toBeNull()
    cleanup()
    const mk = (n: number) => summary({ at: `2026-10-${String(n % 28 + 1).padStart(2, '0')}T10:${String(n).padStart(2, '0')}:00Z`, ref: `r${n}` })
    const all = Array.from({ length: 30 }, (_, i) => mk(i))
    const { user, calls } = setup(job({ runs: all.slice(10) }), REPORT, [{ path: /\/runs\?limit=50$/, body: { runs: [...all].reverse(), total: 30, next_before: null } }])
    expect(items()).toHaveLength(20)
    await user.click(screen.getByRole('button', { name: 'Tampilkan lebih banyak' }))
    await waitFor(() => expect(items()).toHaveLength(30))
    expect(screen.queryByRole('button', { name: 'Tampilkan lebih banyak' })).toBeNull()
    expect(calls.some((c) => c.url.endsWith('/runs?limit=50'))).toBe(true)
  })

  it('lists history newest first with the latest selected', () => {
    setup()
    expect(items().map((o) => o.getAttribute('aria-current'))).toEqual(['true', null, null])
    expect(items()[2]).toHaveTextContent(/v1.*Gagal/)
  })

  it('opens on what matters: figures, rows per table, and what failed under its table', async () => {
    const { user } = setup()
    expect(facts()).toHaveTextContent(/1\.000\s*baris dibaca/)
    expect(facts()).toHaveTextContent(/1 dari 2\s*output ditulis/)
    expect(facts()).toHaveTextContent(/1 dari 3\s*pemeriksaan lolos/)
    expect(lineOf('clean')).toHaveTextContent('900−100')
    expect(lineOf('extra')).toHaveTextContent('dilewati: positif gagal')
    expect(table().querySelector('[data-check="positif"]')).toHaveTextContent('gagal, 3 baris bermasalah')
    // A check that passed is only named on request, and so is everything technical.
    expect(table().querySelector('[data-check="not_null"]')).toBeNull()
    expect(screen.queryByText(/sha 01234567/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Rincian' }))
    expect(screen.getByText(/sha 01234567 · moyung 0\.9\.1/)).toBeInTheDocument()
    expect(within(table()).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Tabel', 'Yang dilakukan', 'Masuk', 'Baris', 'Selisih', 'Waktu'])
    expect(lineOf('clean')).toHaveTextContent('1.000900−100')
    expect(localStorage.getItem('mf-flag:run-detail')).toBe('1')
    await user.click(screen.getByRole('button', { name: 'Log mentah' }))
    expect(screen.getByText('run-rkap-v3.txt')).toBeInTheDocument()
  })

  it('says once what went wrong: a problem the table shows is not repeated above it', () => {
    setup(job(), { ...REPORT, status: 'failed', issues: [{ where: 'checks.positif', message: '3 baris negatif' }, { where: 'outputs.lain', message: 'disk penuh' }] })
    const notes = screen.getByRole('list', { name: 'Perlu diperhatikan' })
    expect(notes).toHaveTextContent('lain disk penuh')
    expect(notes).not.toHaveTextContent('3 baris negatif')
  })

  it('a failed run names where it stopped, and shows it on the canvas', async () => {
    const { user, onOpen } = setup(job(), { ...REPORT, status: 'failed', outputs: [], blocked: {}, issues: [{ where: 'steps.clean', message: 'kolom Qty tidak ditemukan' }] })
    expect(facts()).toHaveTextContent(/^Gagaldi clean/)
    await user.click(within(facts()).getByRole('button', { name: 'clean' }))
    expect(onOpen).toHaveBeenCalledWith('step:clean')
  })

  it('while a run is going, what is shown is called the previous result', () => {
    setup(job({ running: true }))
    expect(screen.getByRole('status')).toHaveTextContent('Sedang berjalan. Ini hasil sebelumnya:')
  })

  it('an older run: its lines from what history kept, and in a few words what is different now', async () => {
    const { user } = setup(job(), REPORT, [
      { path: /\/spec(\?|$)/, body: { version: 1, text: JSON.stringify({ steps: [{ id: 'clean', node: 'filter', inputs: ['rkap'], config: { where: 'x > 0' } }], checks: { positif: { kind: 'range', table: 'clean', column: 'x', min: 0 } } }) } },
    ])
    await user.click(items()[2])
    expect(facts()).toHaveTextContent(/0 dari 1\s*output ditulis/)
    expect(facts()).toHaveTextContent(/1\s*pemeriksaan gagal/)
    await waitFor(() => expect(lineOf('clean')).toHaveTextContent('20−80'))
    expect(table().querySelector('[data-check]')).toHaveTextContent('positif')
    expect(screen.getByText('rkap: drift')).toBeInTheDocument()
    const now = screen.getByRole('list', { name: 'Yang berubah di eksekusi terakhir' })
    expect(within(now).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['positif sudah lolos', 'hasil ditulis, 12 baris'])
    await user.click(items()[1])
    expect(screen.getByText('Hasilnya sama dengan eksekusi terakhir.')).toBeInTheDocument()
    expect(screen.getByText('Ringkasan eksekusi ini tidak menyimpan baris per tabel, hanya output.')).toBeInTheDocument()
  })

  it('an older run with details: files, versions and the full comparison', async () => {
    withDetail()
    const { user } = setup()
    await user.click(items()[2])
    expect(screen.getByText(/rkap: rkap\.csv \(sha abcdef12\) · sha deadbeef · moyung 0\.8/)).toBeInTheDocument()
    const cmp = screen.getByRole('region', { name: 'Perbandingan dengan eksekusi terakhir' })
    expect(cmp).toHaveTextContent('sha tidak tercatat')
    expect(within(cmp).getByRole('row', { name: /^hasil baris/ })).toHaveTextContent('tidak tercatat')
    expect(cmp).toHaveTextContent('Sudah lolos: positif')
    expect(cmp).toHaveTextContent('Output dilewati: 1 → 0')
  })

  it('no runs yet', () => {
    setup(job({ runs: [] }), null)
    expect(screen.getByText(/Belum ada eksekusi/)).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).toBeNull()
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
const v1Job = () => job({ spec_version: 2, runs: [summary({ ref: 'v1', seconds: 0.19, rows: { rkap_long: 1747 } })] })
const v1Routes = (): Route[] => [
  { path: '/api/jobs/rkap/spec', body: { version: 1, text: JSON.stringify({ checks: { ada_baris: { kind: 'row_count', table: 'long', min: 100, severity: 'error' } } }) } },
]

describe('RunsTab: a run that finished but warns', () => {
  it('is yellow "Berhasil · 2 peringatan", never plain green; one run is nothing to choose from', () => {
    setup(v1Job(), V1, v1Routes())
    expect(within(facts()).getByText('Berhasil · 2 peringatan').closest('[data-level]')).toHaveAttribute('data-level', 'warn')
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(facts()).toHaveTextContent('v1 · ')
  })

  it('each warning is one line with its impact, its node and its fix', async () => {
    const { user, onOpen, onFix } = setup(v1Job(), V1, v1Routes())
    const [read, total] = within(screen.getByRole('list', { name: 'Perlu diperhatikan' })).getAllByRole('listitem')
    expect(read).toHaveTextContent('rkap: 243 baris di bawah tabel tidak terbaca')
    expect(read).toHaveTextContent(/setelah 2 baris kosong/)
    expect(total).toHaveTextContent('rkap_long: 70 baris total ikut masuk output')
    await user.click(within(read).getByRole('button', { name: 'rkap' }))
    expect(onOpen).toHaveBeenCalledWith('src:rkap')
    await user.click(within(read).getByRole('button', { name: 'Tambah until_blank_rows(3)' }))
    expect(onFix).toHaveBeenLastCalledWith('src:rkap', expect.objectContaining({ code: 'source_rows_unread' }))
    await user.click(within(total).getByRole('button', { name: 'Tambah langkah drop_rows (drop_regex)' }))
    expect(onFix).toHaveBeenLastCalledWith('out:rkap_long', expect.objectContaining({ code: 'output_total_label' }))
  })

  it('rows read says how many were detected but not read, and lost columns open a list by source', async () => {
    const { user, onOpen } = setup(v1Job(), V1, v1Routes())
    expect(facts()).toHaveTextContent(/163 dari 406\s*baris dibaca/)
    expect(screen.queryByRole('region', { name: 'Kolom hilang' })).toBeNull()
    await user.click(screen.getByRole('button', { name: /kolom hilang/ }))
    const list = screen.getByRole('region', { name: 'Kolom hilang' })
    expect(within(list).getByText('Desain Harian')).toBeInTheDocument()
    expect(within(list).getByText('81 nilai')).toBeInTheDocument()
    await user.click(within(list).getByRole('button', { name: 'Tunjukkan di kanvas' }))
    expect(onOpen).toHaveBeenCalledWith('src:rkap')
  })

  it('with details, a check that passed is named beside its table, with the note of the engine', async () => {
    withDetail()
    const { user, onOpen } = setup(v1Job(), V1, v1Routes())
    await waitFor(() => expect(lineOf('long')).toHaveTextContent('ada_baris'))
    expect(lines().map((l) => l.querySelector('button')!.textContent)).toEqual(['rkap', 'detail', 'long', 'rkap_long'])
    expect(lineOf('detail')).toHaveTextContent('163158−5')
    expect(lineOf('long')).toHaveTextContent('465 sel kosong dibuang')
    expect(lineOf('long')).toHaveTextContent('+1.589')
    await user.click(within(lineOf('detail')).getByRole('button', { name: 'detail' }))
    expect(onOpen).toHaveBeenCalledWith('step:detail')
  })

  it('says so when the rules of the checks cannot be read', async () => {
    setup(v1Job(), V1, [{ path: '/api/jobs/rkap/spec', status: 500, body: { detail: 'boom' } }])
    expect(await screen.findByText(/Aturan pemeriksaan tidak bisa dimuat dari spec v1/)).toBeInTheDocument()
  })

  it('a failed run is red and an older run with a warning count is yellow in the list', () => {
    setup(job({ runs: [summary({ at: 'a', ref: 'v1', warnings: 2 }), summary({ at: 'b', ref: 'v2', status: 'failed' }), summary({ at: 'c', ref: 'v3' })] }), { ...REPORT, status: 'ok', issues: [], warnings: [], verify: null, blocked: {}, checks: [] })
    expect(items().map((o) => o.querySelector('[data-level]')!.getAttribute('data-level'))).toEqual(['ok', 'failed', 'warn'])
    expect(items()[2]).toHaveTextContent('Berhasil · 2 peringatan')
  })
})
