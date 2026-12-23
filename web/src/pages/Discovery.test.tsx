import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { FileRef, FileRows, Job, Profile, Repair } from '../api'
import { TooltipProvider } from '../components/ui/tooltip'
import { mockFetch, type Route } from '../test/fetchMock'
import { splitSummary } from '../discovery'
import { DiscoveryPage } from './Discovery'

let seq = 0
const file = (filename: string, kind?: string): FileRef => ({ id: `f${++seq}`, filename, sha256: `disc-${seq}`, kind })
const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [file('rkap.csv', 'csv')], spec_version: 3, pending: [], approvals: {},
  policy: { checkpoints: {} }, runs: [], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {},
  last_run_error: null, ...over,
})

const ROWS: FileRows = {
  columns: [{ name: 'Unit', type: 'VARCHAR' }, { name: 'Qty', type: 'BIGINT' }],
  rows: [['Urea', 30], ['Amoniak', 4], [null, 100]], positions: [1, 2, 400], matched: 400, total: 400,
}
const PROFILE: Profile = {
  file: 'F1', ref: 'F1', label: 'rkap.csv', sha256: 'abc', rows: 400, duplicate_rows: 0, key_candidates: [],
  columns: [
    { name: 'Unit', type: 'VARCHAR', null: 1, distinct: 2, unique: false, len_min: 4, len_max: 7, distinct_folded: 2, top: [['Urea', 300], ['Amoniak', 99]] },
    { name: 'Qty', type: 'BIGINT', null: 0, distinct: 9, unique: false, min: 0, max: 120, mean: 12.5, median: 10, q25: 5, q75: 15, outliers: 7, bins: [200, 100, 50, 43, 0, 0, 0, 0, 0, 0, 0, 7] },
  ],
}
const CLEAN: Profile = { ...PROFILE, columns: PROFILE.columns.map((c) => ({ ...c, outliers: 0 })) }
const REPAIR: Repair = {
  read_as: ['LAPORAN'], header: ['Ket', 'Jan'], dropped: ['LAPORAN'], decimal: ',', numbers: [{ name: 'Jan', lost: [['-', 2]], lost_total: 2 }],
  columns: [{ name: 'Ket', type: 'VARCHAR' }, { name: 'Jan', type: 'DOUBLE' }], rows: [['Beban', -640000], ['Lain', null]], total: 2,
}

function setup(j = job(), extra: Route[] = []) {
  const m = mockFetch([
    ...extra,
    { path: /\/files\/F\d\/repair$/, body: { found: null } },
    { path: /\/files\/F\d\/rows\?/, body: ROWS },
    { path: '/api/jobs/rkap/profile', body: PROFILE },
    { method: 'POST', path: '/api/jobs/rkap/tools/workbook_map', body: { text: 'F1|rkap.csv|csv|400 rows|2 columns\n  Unit VARCHAR\nfirst rows:\n  Urea|30' } },
  ])
  const reload = vi.fn()
  const user = userEvent.setup()
  const ui = (x: Job) => <TooltipProvider><DiscoveryPage job={x} gates={[]} reload={reload} /></TooltipProvider>
  const { rerender } = render(ui(j))
  return { user, reload, update: (x: Job) => rerender(ui(x)), ...m }
}
const grid = () => screen.findByRole('table', { name: /^Isi / })
const asked = (calls: { url: string }[]) => calls.filter((c) => c.url.includes('/rows?')).map((c) => new URL(c.url, 'http://x').searchParams)

describe('Eksplorasi', () => {
  it('without files shows the upload empty state and opens the dialog', async () => {
    const { user } = setup(job({ files: [] }))
    expect(screen.getByText('Unggah file dulu')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Unggah file' }))
    expect(await screen.findByRole('dialog', { name: 'Unggah file sumber' })).toBeInTheDocument()
  })

  it('opens on the verdict and the data, with the real row numbers', async () => {
    setup()
    const t = await grid()
    expect(screen.getByRole('heading', { level: 1, name: 'rkap.csv' })).toBeInTheDocument()
    expect(await screen.findByText('1 hal perlu dicek:')).toBeInTheDocument()
    expect(screen.getByText('400 baris, 2 kolom')).toBeInTheDocument()
    expect(within(t).getAllByRole('rowheader').map((h) => h.textContent)).toEqual(['1', '2', '400'])
    expect(within(t).getByRole('cell', { name: 'kosong' })).toBeInTheDocument()
    expect(within(t).getByRole('cell', { name: '30' })).toHaveClass('text-right')
    expect(within(t).getByRole('button', { name: 'Kolom Qty, perlu dicek: 7 angka di luar kebiasaan' })).toBeInTheDocument()
    expect(screen.queryByRole('tab')).toBeNull()
  })

  it('a clean file says so', async () => {
    setup(job(), [{ path: '/api/jobs/rkap/profile', body: CLEAN }])
    expect(await screen.findByText('Tidak ada yang perlu dicek')).toBeInTheDocument()
  })

  it('a problem opens its column and shows the rows it is about; the filter can be undone', async () => {
    const { user, calls } = setup()
    await user.click(await screen.findByRole('button', { name: 'Qty: 7 angka di luar kebiasaan' }))
    expect(await screen.findByRole('complementary', { name: 'Ringkasan kolom' })).toHaveTextContent('Rata-rata12,5')
    await waitFor(() => expect(asked(calls).at(-1)!.get('where')).toBe('"Qty" < -10 OR "Qty" > 30'))
    expect(screen.getByText('Hanya Qty di luar kebiasaan')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tampilkan semua baris lagi' }))
    await waitFor(() => expect(asked(calls).at(-1)!.get('strategy')).toBe('head_tail'))
  })

  it('the column panel leads to rows by bar, by value and by emptiness', async () => {
    const { user, calls } = setup()
    const t = await grid()
    await user.click(within(t).getByRole('button', { name: /^Kolom Qty/ }))
    await user.click(await screen.findByRole('button', { name: '0 sampai 10: 200 baris' }))
    await waitFor(() => expect(asked(calls).at(-1)!.get('where')).toBe('"Qty" >= 0 AND "Qty" < 10'))
    await user.click(within(await grid()).getByRole('button', { name: /^Kolom Unit/ }))
    await user.click(screen.getByRole('button', { name: 'Lihat baris dengan Urea, 300 baris' }))
    await waitFor(() => expect(asked(calls).at(-1)!.get('where')).toBe(`CAST("Unit" AS VARCHAR) = 'Urea'`))
    await user.click(screen.getByRole('button', { name: 'Lihat' }))
    await waitFor(() => expect(asked(calls).at(-1)!.get('strategy')).toBe('nulls'))
    expect(asked(calls).at(-1)!.get('column')).toBe('Unit')
  })

  it('sorts with empty cells last, searches, and shows the full value of a cell', async () => {
    const { user } = setup()
    const t = await grid()
    const first = () => within(t).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[0].textContent)
    await user.click(within(t).getByRole('button', { name: 'Urutkan menurut Unit' }))
    expect(within(t).getAllByRole('columnheader')[1]).toHaveAttribute('aria-sort', 'ascending')
    expect(first()).toEqual(['Amoniak', 'Urea', 'kosong'])
    await user.click(within(t).getByRole('button', { name: 'Urutkan menurut Qty' }))
    expect(first()).toEqual(['Amoniak', 'Urea', 'kosong'])
    await user.type(screen.getByLabelText('Cari di baris yang tampil'), 'ure')
    expect(first()).toEqual(['Urea'])
    expect(screen.getByText('1 dari 3 baris yang tampil')).toBeInTheDocument()
    await user.click(within(t).getByRole('cell', { name: 'Urea' }))
    expect(screen.getByRole('button', { name: 'Salin nilai' }).parentElement).toHaveTextContent('Baris 1, Unit')
  })

  it('columns can be hidden, brought back and kept on the left', async () => {
    const { user } = setup()
    const heads = async () => within(await grid()).getAllByRole('button', { name: /^Kolom / }).map((b) => b.getAttribute('aria-label')!.split(',')[0])
    await user.click(within(await grid()).getByRole('button', { name: /^Kolom Qty/ }))
    await user.click(await screen.findByRole('button', { name: 'Tahan di kiri' }))
    expect(await heads()).toEqual(['Kolom Qty', 'Kolom Unit'])
    await user.click(screen.getByRole('button', { name: 'Sembunyikan' }))
    expect(await heads()).toEqual(['Kolom Unit'])
    expect(screen.queryByRole('complementary', { name: 'Ringkasan kolom' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Kolom (1 disembunyikan)' }))
    await user.click(screen.getByRole('checkbox', { name: 'Qty' }))
    await user.keyboard('{Escape}')
    expect(await heads()).toEqual(['Kolom Qty', 'Kolom Unit'])
  })

  it('a condition is sent only when applied', async () => {
    const { user, calls } = setup()
    await grid()
    await user.selectOptions(screen.getByLabelText('Baris mana'), 'where')
    await user.type(screen.getByLabelText('Syarat'), '"Qty" > 35')
    expect(asked(calls).some((q) => q.has('where'))).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Terapkan' }))
    await waitFor(() => expect(asked(calls).at(-1)!.get('where')).toBe('"Qty" > 35'))
  })

  it('a total row at the end is pointed out', async () => {
    setup(job(), [{ path: '/api/jobs/rkap/profile', body: CLEAN }, { path: /strategy=tail/, body: { ...ROWS, rows: [['Urea', 1], ['Total', 9]], positions: [399, 400] } }])
    expect(await screen.findByRole('button', { name: 'baris 400 sepertinya baris total' })).toBeInTheDocument()
  })

  it('when only the summary fails, the data stays and the page says so', async () => {
    setup(job(), [{ path: '/api/jobs/rkap/profile', status: 422, body: { detail: 'x' } }])
    await grid()
    expect(await screen.findByText(/Ringkasan kolom gagal dihitung/)).toBeInTheDocument()
    expect(screen.queryByText('Tidak ada yang perlu dicek')).toBeNull()
  })

  it('an unreadable file shows a retryable error box', async () => {
    setup(job(), [{ path: /\/rows\?/, status: 422, body: { detail: 'bukan UTF-8' } }])
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('bukan UTF-8')
    expect(within(alert).getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })
})

describe('a misread file', () => {
  const misread = { path: /\/files\/F1\/repair$/, body: { found: REPAIR } }

  it('shows the fix with everything it drops or empties, and saves it as a version to approve', async () => {
    const { user, calls, reload } = setup(job(), [misread, { method: 'POST', path: /\/files\/F1\/repair$/, body: { version: 4 } }])
    const note = await screen.findByRole('region', { name: 'File ini salah terbaca' })
    expect(note).toHaveTextContent('Yang benar sepertinya Ket dan Jan, bukan “LAPORAN”.')
    expect(screen.queryByText(/perlu dicek:/)).toBeNull()
    await user.click(within(note).getByRole('button', { name: 'Lihat perbaikan' }))
    expect(within(note).getByRole('cell', { name: '-640.000' })).toBeInTheDocument()
    expect(note).toHaveTextContent('Dibuang karena bukan data: “LAPORAN”.')
    expect(note).toHaveTextContent('Menjadi kosong karena bukan angka: Jan (- 2 kali).')
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
    await user.click(within(note).getByRole('button', { name: 'Pakai perbaikan ini' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(screen.getByRole('link', { name: 'Tinjau dan setujui' })).toHaveAttribute('href', '#/rkap/approvals')
    expect(screen.queryByRole('region', { name: 'File ini salah terbaca' })).toBeNull()
  })

  it('says why when the pipeline does not accept it', async () => {
    const { user, reload } = setup(job(), [misread, { method: 'POST', path: /\/files\/F1\/repair$/, status: 422, body: { detail: 'not saved: steps.a' } }])
    await user.click(await screen.findByRole('button', { name: 'Lihat perbaikan' }))
    await user.click(screen.getByRole('button', { name: 'Pakai perbaikan ini' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('not saved: steps.a')
    expect(reload).not.toHaveBeenCalled()
  })

  it('stays away once dismissed', async () => {
    const { user } = setup(job(), [misread])
    await user.click(await screen.findByRole('button', { name: 'Abaikan' }))
    expect(screen.queryByRole('region', { name: 'File ini salah terbaca' })).toBeNull()
    expect(await screen.findByText('1 hal perlu dicek:')).toBeInTheDocument()
  })
})

describe('files', () => {
  it('a workbook opens on its first table; another sheet can be picked', async () => {
    const sheets = [{ id: 'F1.S1', name: 'Produksi', hidden: false }, { id: 'F1.S2', name: 'Kurs', hidden: false }]
    const { user, calls } = setup(job({ files: [file('lap.xlsx', 'xlsx')] }), [
      { path: /tables\?sheet=F1\.S2$/, body: { sheets, sheet: 'F1.S2', tables: [{ ref: 'F1.S2.R1', range: 'A1:B13', rows: 12, columns: 2 }] } },
      { path: /tables$/, body: { sheets, sheet: 'F1.S1', tables: [{ ref: 'F1.S1.R2', range: 'A3:E64', rows: 61, columns: 5 }, { ref: 'F1.S1.R3', range: 'H3:J9', rows: 6, columns: 3 }] } },
    ])
    await grid()
    expect(asked(calls)[0].get('ref')).toBe('F1.S1.R2')
    expect(calls.some((c) => c.url.includes('/repair'))).toBe(false)
    await user.selectOptions(screen.getByLabelText('Tabel'), 'H3:J9, 6 baris')
    await waitFor(() => expect(asked(calls).at(-1)!.get('ref')).toBe('F1.S1.R3'))
    await user.selectOptions(await screen.findByLabelText('Lembar'), 'Kurs')
    await waitFor(() => expect(asked(calls).at(-1)!.get('ref')).toBe('F1.S2.R1'))
  })

  it('several files are switched from the title', async () => {
    const { user, calls } = setup(job({ files: [file('a.csv', 'csv'), file('b.csv', 'csv')] }))
    await user.click(screen.getByRole('button', { name: 'a.csv' }))
    await user.click(await screen.findByRole('button', { name: /b\.csv/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'b.csv' })).toBeInTheDocument()
    await waitFor(() => expect(calls.some((c) => c.url.includes('/files/F2/rows'))).toBe(true))
  })

  it('an upload reloads, and the new file is the one shown', async () => {
    const one = file('a.csv', 'csv')
    const { user, reload, update } = setup(job({ files: [one] }), [{ method: 'POST', path: /\/files\?role=/, body: { text: 'ok' } }])
    await user.click(screen.getByRole('button', { name: 'Unggah' }))
    await user.upload(document.querySelector('input[type=file]') as HTMLInputElement, new File(['a'], 'b.csv'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    update(job({ files: [one, file('b.csv', 'csv')] }))
    expect(await screen.findByRole('heading', { level: 1, name: 'b.csv' })).toBeInTheDocument()
  })

  it('Rincian shows what the engine sees, loaded only when opened', async () => {
    const { user, calls } = setup()
    await grid()
    expect(calls.some((c) => c.url.includes('/tools/'))).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Rincian' }))
    const dialog = await screen.findByRole('dialog', { name: 'Rincian rkap.csv' })
    expect(await within(dialog).findByRole('heading', { name: 'Skema kolom' })).toBeInTheDocument()
  })

  it('a workbook map becomes tables with Indonesian headings', async () => {
    const { user } = setup(job({ files: [file('lap.xlsx', 'xlsx')] }), [
      { path: /tables$/, body: { sheets: [], sheet: null, tables: [{ ref: 'F1.S1.R1', range: 'A1:B2', rows: 1, columns: 2 }] } },
      { method: 'POST', path: '/api/jobs/rkap/tools/workbook_map', body: { text: 'F1 2 sheets. id|name|used|cells|formula%\nF1.S1|Dashboard|B2:AF43|379|51' } },
      { method: 'POST', path: '/api/jobs/rkap/tools/propose_datasets', body: { text: 'usulan: rkap_bulanan' } },
    ])
    await grid()
    await user.click(screen.getByRole('button', { name: 'Rincian' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByRole('columnheader', { name: 'Area terpakai' })).toBeInTheDocument()
    expect(within(dialog).getByText('F1 · 2 lembar')).toBeInTheDocument()
    expect(within(dialog).getByRole('cell', { name: '379' })).toHaveClass('text-right')
    expect(within(dialog).getByText('usulan: rkap_bulanan')).toBeInTheDocument()
  })

  it('splitSummary separates the summary sentence from the header', () => {
    expect(splitSummary('F1 72 sheets. id|name|used')).toEqual({ summary: 'F1 72 sheets.', header: 'id|name|used' })
    expect(splitSummary('id|name|used')).toEqual({ summary: '', header: 'id|name|used' })
  })
})
