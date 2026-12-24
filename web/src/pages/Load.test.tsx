import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Gate, Job, RunSummary, Warehouse } from '../api'
import { ConfirmHost } from '../components/confirm'
import { TooltipProvider } from '../components/ui/tooltip'
import { takeFixRequest } from '../fixRequest'
import { setToastSink } from '../lib'
import { mockFetch, type Route } from '../test/fetchMock'
import { LoadPage } from './Load'

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); location.hash = '' })
afterEach(() => setToastSink(null))

const J = '/api/jobs/rkap'
const run = (over: Partial<RunSummary> = {}): RunSummary => ({ at: '2026-11-30T10:00:00Z', ref: 'v3', status: 'ok', seconds: 1, rows: { hasil: 12 }, checks_failed: [], blocked: [], drift: '', ...over })
const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [{ id: 'f1', filename: 'rkap.csv', sha256: 'a', kind: 'csv' }], spec_version: 3, pending: [], approvals: {},
  policy: { checkpoints: {} }, runs: [run()], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})
const loadGate = (over: Partial<Gate> = {}): Gate => ({
  checkpoint: 'before_load', mode: 'required', blocking: false, reason: "before_load needs a person's approval; none given yet", ref: 'v3', blocks: 'load', approval: { by: 'budi', at: '2026-11-30T09:00:00Z', ref: 'v3' }, ...over,
})
const SPEC = {
  steps: [{ id: 'besar', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 1' } }],
  checks: { cukup: { kind: 'row_count', table: 'besar', min: 1000 } },
  outputs: { hasil: { input: 'besar', format: 'parquet', load: { table: 'T_HASIL', mode: 'merge', keys: ['Item'] } }, polos: { input: 'besar', format: 'parquet' }, tahan: { input: 'besar' } },
}
const VERIFY = { status: 'ok', checked: 1, lost: [] as string[], excluded: [], skipped: [] }
const REPORT = {
  status: 'partial', issues: [], warnings: [], seconds: 1, ref: 'v3', spec_sha256: 'a', engine_version: '1', verify: VERIFY, blocked: { tahan: ['cukup'] },
  checks: [{ name: 'cukup', kind: 'row_count', severity: 'error', passed: false, bad_rows: 1, message: '' }],
  nodes: [
    { id: 'sales', kind: 'source', node: 'csv', rows_in: 0, rows_out: 3, columns: 2, seconds: 0, note: '', schema_out: [] },
    { id: 'besar', kind: 'step', node: 'filter', rows_in: 3, rows_out: 2, columns: 2, seconds: 0, note: '', schema_out: [] },
  ],
  outputs: [{ name: 'hasil', path: 'hasil.parquet', format: 'parquet', rows: 1200, columns: 2 }, { name: 'polos', path: 'polos.parquet', format: 'parquet', rows: 2, columns: 2 }],
}
const SAMPLE = { output: 'hasil', format: 'parquet', columns: [{ name: 'Item', type: 'VARCHAR' }, { name: 'Qty', type: 'BIGINT' }], rows: [['pen', 2], ['pad', null]], positions: [1, 2], matched: 1200, total: 1200, basis: 'head' }
const PROFILE = {
  file: 'hasil', ref: 'hasil', label: '', sha256: 'b', rows: 1200, duplicate_rows: 0, key_candidates: [],
  columns: [{ name: 'Item', type: 'VARCHAR', null: 0, distinct: 2, unique: false, len_min: 3, len_max: 3, top: [['pen', 700], ['pad', 500]] }, { name: 'Qty', type: 'BIGINT', null: 900, distinct: 9, unique: false, min: 1, max: 9, bins: [1, 2] }],
}
const PLAN = 'load hasil to snowflake table T_HASIL (merge)\n  1. upload: send the parquet file to the stage\n       PUT x @s\n  2. merge: update rows with the same keys, add the others\n       MERGE INTO "T_HASIL"\nThe host runs these steps, then calls record_load.'

function setup(j = job(), { gates = [loadGate()], extra = [], report = REPORT as unknown }: { gates?: Gate[]; extra?: Route[]; report?: unknown } = {}) {
  const m = mockFetch([
    ...extra,
    { path: `${J}/spec`, body: { version: 3, text: JSON.stringify(SPEC) } },
    { path: `${J}/runs/last`, body: { text: '', report } },
    { path: /\/outputs\/\w+\/sample/, body: SAMPLE },
    { path: /\/outputs\/\w+\/profile/, body: PROFILE },
    { path: `${J}/outputs/hasil/totals`, body: { output: 'hasil', ref: 'v3', rows: 1200, totals: { Qty: 5, Baru: 1 }, steps: ['besar'], sources: [{ source: 'sales', file: 's.csv', totals: { Qty: 6 } }], verify: VERIFY } },
  ])
  const reload = vi.fn()
  const user = userEvent.setup()
  const view = (x: Job) => <TooltipProvider><LoadPage job={x} gates={gates} reload={reload} /><ConfirmHost /></TooltipProvider>
  const r = render(view(j))
  return { user, reload, again: (x: Job) => r.rerender(view(x)), ...m }
}
const card = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}`) })
const tab = (name: string) => screen.findByRole('tab', { name })
const posts = (calls: { method: string; url: string; body: unknown }[], end: string) => calls.filter((c) => c.method !== 'GET' && c.url.endsWith(end)).map((c) => c.body)

describe('Hasil', () => {
  it('shows every output with its size and where it stands, and the rows of the first one', async () => {
    setup()
    expect(await card('hasil')).toHaveTextContent('1.200 baris, 2 kolomBelum dikirim ke T_HASIL')
    expect(await card('hasil')).toHaveAttribute('aria-pressed', 'true')
    expect(await card('polos')).toHaveTextContent('Tersimpan sebagai file')
    expect(await card('tahan')).toHaveTextContent('Ditahan, pemeriksaan gagal')
    const grid = await screen.findByRole('table', { name: 'Baris hasil' })
    expect(within(grid).getByRole('cell', { name: 'pen' })).toBeInTheDocument()
    expect(within(grid).getByText('kosong')).toBeInTheDocument()
    expect(await screen.findByText('1 hal perlu dicek:')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Qty: 75% kosong' })).toBeInTheDocument()
  })

  it('says why an output was held back, in words and with the real count', async () => {
    const { user } = setup()
    await user.click(await card('tahan'))
    const list = await screen.findByRole('list', { name: 'Pemeriksaan yang gagal' })
    await waitFor(() => expect(list).toHaveTextContent('Memastikan besar punya minimal 1000 baris'))
    expect(list).toHaveTextContent('isinya 2 baris')
    expect(screen.queryByRole('button', { name: /^Unduh/ })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Lihat di Eksekusi' }))
    expect(location.hash).toBe('#/rkap/runs')
  })

  it('an output that is new in the pipeline has not been made yet', async () => {
    const { user } = setup(job({ spec_version: 4 }), { report: { ...REPORT, blocked: {} } })
    expect(await screen.findByText(/Pipeline sudah v4 sejak itu/)).toBeInTheDocument()
    expect(await card('tahan')).toHaveTextContent('Belum dibuat')
    await user.click(await card('tahan'))
    expect(screen.getByRole('heading', { name: 'tahan belum dibuat' })).toBeInTheDocument()
  })

  it('without a run, and after a failed one, it says what to do', async () => {
    const { again } = setup(job({ runs: [] }), { report: null })
    expect(await screen.findByText('Belum ada hasil')).toBeInTheDocument()
    mockFetch([{ path: `${J}/spec`, body: { version: 3, text: JSON.stringify(SPEC) } }, { path: `${J}/runs/last`, body: { text: '', report: { ...REPORT, status: 'failed', outputs: [], blocked: {} } } }])
    again(job({ runs: [run({ status: 'failed' })] }))
    expect(await screen.findByText('Eksekusi terakhir gagal')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lihat penyebabnya' })).toBeInTheDocument()
  })

  it('a server error is shown with retry', async () => {
    setup(job(), { extra: [{ path: `${J}/spec`, status: 500, body: { detail: 'spec hilang' } }] })
    expect(await screen.findByRole('alert')).toHaveTextContent('spec hilang')
  })

  it('downloads as Excel, CSV or the file itself, through plain links', async () => {
    const { user } = setup()
    await user.click(await screen.findByRole('button', { name: 'Unduh hasil' }))
    const list = screen.getByRole('list', { name: 'Format unduhan' })
    for (const [name, f] of [[/^Excel/, 'xlsx'], [/^CSV/, 'csv'], [/^File asli/, 'original']] as const) {
      expect(within(list).getByRole('link', { name })).toHaveAttribute('href', `${J}/outputs/hasil/download?format=${f}`)
    }
    await user.click(within(list).getByRole('link', { name: /^CSV/ }))
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Format unduhan' })).toBeNull())
  })
})

describe('Periksa angka', () => {
  it('compares each number column with the source and tells the steps in words', async () => {
    const { user } = setup()
    await user.click(await tab('Periksa angka'))
    expect(await screen.findByText(/Qty berbeda dari sumbernya/)).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /^Qty/ })).toHaveTextContent('Qty65−1 (16,7%)')
    expect(screen.getByRole('row', { name: /^Baru/ })).toHaveTextContent('kolom baru')
    expect(screen.getByText('Semuanya (1) masuk ke hasil.')).toBeInTheDocument()
    const steps = within(screen.getByRole('list', { name: 'Langkah pembuatan' }))
    await waitFor(() => expect(steps.getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Membaca s.csv3 baris', 'Hanya menyimpan baris dengan Qty > 12 baris (−1)', 'Ditulis ke hasil.parquet1.200 baris']))
  })

  it('a source column that got lost is said at the top, one click from the details', async () => {
    const { user } = setup(job(), { report: { ...REPORT, verify: { ...VERIFY, status: 'unexplained', lost: ['sales.Diskon'] } } })
    expect(await screen.findByText(/1 kolom angka sumber tidak masuk ke hasil mana pun/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Lihat' }))
    expect(await tab('Periksa angka')).toHaveAttribute('aria-selected', 'true')
  })
})

describe('Kirim ke database', () => {
  const fill = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.type(await screen.findByLabelText('Database'), 'DB')
    await user.type(screen.getByLabelText('Schema'), 'S')
    await user.type(screen.getByLabelText('Stage'), '@s')
  }
  const planned = { output: 'hasil', platform: 'snowflake', table: 'T_HASIL', ref: 'v3' }

  it('lists only what is in the way, and shows no form until it is solved', async () => {
    const { user, calls } = setup(job(), { gates: [loadGate({ blocking: true, approval: null })] })
    await user.click(await tab('Kirim ke database'))
    expect(within(screen.getByRole('list', { name: 'Yang harus selesai dulu' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Pengiriman ke database belum disetujui.'])
    expect(screen.queryByRole('button', { name: 'Buat SQL' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Buka Persetujuan' }))
    expect(location.hash).toBe('#/rkap/approvals')
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('address, then SQL in steps, then the result', async () => {
    const { user, calls, reload, again } = setup(job(), { extra: [{ method: 'POST', path: `${J}/load/plan`, body: { text: PLAN } }, { method: 'POST', path: `${J}/load/record`, body: {} }] })
    await user.click(await tab('Kirim ke database'))
    expect(screen.getByRole('heading', { name: /dengan Item yang sama diperbarui/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Buat SQL' }))
    expect(screen.getAllByText('Belum diisi')).toHaveLength(3)
    expect(posts(calls, '/load/plan')).toEqual([])
    await fill(user)
    await user.type(screen.getByLabelText('Kolom tabel tujuan'), 'Item VARCHAR{Enter}{Enter}  Qty DOUBLE  ')
    await user.click(screen.getByRole('button', { name: 'Buat SQL' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(posts(calls, '/load/plan')).toEqual([{ platform: 'snowflake', output: 'hasil', database: 'DB', schema: 'S', stage: '@s', existing_columns: ['Item VARCHAR', 'Qty DOUBLE'] }])

    again(job({ planned }))
    expect(await card('hasil')).toHaveTextContent('Hasil pengiriman belum dicatat')
    expect(screen.getByText('Snowflake, DB.S lewat @s')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Perintah SQL' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Kirim file ke stagePUT x @s', 'Perbarui baris yang kuncinya sama, tambahkan sisanyaMERGE INTO "T_HASIL"'])
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await user.click(screen.getByRole('button', { name: 'Salin semua SQL' }))
    expect(writeText).toHaveBeenCalledWith('PUT x @s;\n\nMERGE INTO "T_HASIL";')

    await user.click(screen.getByRole('button', { name: 'Berhasil' }))
    await user.click(screen.getByRole('button', { name: 'Catat hasil' }))
    expect(screen.getByLabelText('Baris yang masuk')).toHaveAttribute('aria-invalid', 'true')
    expect(posts(calls, '/load/record')).toEqual([])
    await user.type(screen.getByLabelText('Baris yang masuk'), '1198')
    expect(screen.getByText('Kurang 2 dari isi file (1.200 baris)')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Catatan (boleh kosong)'), 'lancar')
    await user.click(screen.getByRole('button', { name: 'Catat hasil' }))
    await waitFor(() => expect(posts(calls, '/load/record')).toEqual([{ output: 'hasil', status: 'ok', rows: 1198, note: 'lancar' }]))

    again(job({ planned, loads: [{ ...planned, status: 'ok', rows: 1198, note: 'lancar', at: '2026-11-30T11:00:00Z' }] }))
    expect(await card('hasil')).toHaveTextContent('Sudah masuk T_HASIL')
    expect(screen.getByText('Sudah masuk, 1.198 baris tercatat.')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Riwayat pengiriman' })).toHaveTextContent('lancar')
    await user.click(screen.getByRole('button', { name: 'Kirim sekali lagi' }))
    expect(screen.getByLabelText('Database')).toHaveValue('DB')
  })

  it('work left halfway opens again with its SQL, also after a reload', async () => {
    localStorage.setItem('mf-plan:rkap', JSON.stringify({ output: 'hasil', ref: 'v3', table: 'T_HASIL', platform: 'snowflake', text: PLAN, address: 'Snowflake, DB.S lewat @s', run: '2026-11-30T10:00:00Z', sent: 0 }))
    setup(job({ planned }))
    expect(await tab('Kirim ke database')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('list', { name: 'Perintah SQL' })).toHaveTextContent('MERGE INTO')
  })

  it('SQL made elsewhere can still be recorded, and a failure needs no rows', async () => {
    const { user, calls } = setup(job({ planned }), { extra: [{ method: 'POST', path: `${J}/load/record`, body: {} }] })
    expect(await screen.findByText(/dibuat di browser lain/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Gagal' }))
    await user.type(screen.getByLabelText('Pesan kesalahannya'), 'stage hilang')
    await user.click(screen.getByRole('button', { name: 'Catat hasil' }))
    await waitFor(() => expect(posts(calls, '/load/record')).toEqual([{ output: 'hasil', status: 'failed', rows: 0, note: 'stage hilang' }]))
  })

  it('a refused plan says which columns do not fit', async () => {
    const { user } = setup(job(), { extra: [{ method: 'POST', path: `${J}/load/plan`, status: 422, body: { detail: "the snowflake table 'T_HASIL' does not fit the file, so merge would fail or lose data:\nnew column 'Qty' (NUMBER(19,0)) is not in the table" } }] })
    await user.click(await tab('Kirim ke database'))
    await fill(user)
    await user.click(screen.getByRole('button', { name: 'Buat SQL' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('SQL tidak dibuat. Kolom tabel T_HASIL tidak cocok dengan file ini:Qty (NUMBER(19,0)) belum ada di tabel tujuan')
  })

  it('the words of the address follow the platform', async () => {
    const { user } = setup()
    await user.click(await tab('Kirim ke database'))
    await user.selectOptions(screen.getByLabelText('Jenis database'), 'bigquery')
    expect(screen.getByLabelText('Project')).toBeInTheDocument()
    expect(screen.getByLabelText('Folder Cloud Storage')).toBeInTheDocument()
  })

  describe('straight from here', () => {
    const DBX: Warehouse = {
      platform: 'databricks', name: 'Databricks', ready: true, driver: true, install: '', missing: [], proven: false, settings: [],
      address: { database: 'workspace', schema: 'default', stage: '/Volumes/workspace/default/m' },
    }
    const SNOW: Warehouse = { ...DBX, platform: 'snowflake', name: 'Snowflake', ready: false, missing: ['SNOWFLAKE_USER'], address: { database: '', schema: '', stage: '' } }
    const ways = (list = [DBX, SNOW]): Route => ({ path: '/api/warehouse', body: list })
    const started: Route = { method: 'POST', path: `${J}/load/send`, status: 202, body: { started: true } }
    const address = { platform: 'databricks', database: 'workspace', schema: 'default', stage: '/Volumes/workspace/default/m' }
    const record = { output: 'hasil', platform: 'databricks', table: 'T_HASIL', ref: 'v3', at: '2026-11-30T11:00:00Z' }

    it('starts with the address from the settings, sends on one click, and follows it to the end', async () => {
      const { user, calls, reload, again } = setup(job(), { extra: [ways(), started] })
      await user.click(await tab('Kirim ke database'))
      expect(await screen.findByLabelText('Catalog')).toHaveValue('workspace')
      expect(screen.queryByRole('list', { name: 'Langkah pengiriman' })).toBeNull()
      expect(screen.getByText(/Belum pernah dicoba ke akun Databricks sungguhan/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Kirim sekarang' }))
      await waitFor(() => expect(reload).toHaveBeenCalled())
      expect(posts(calls, '/load/send')).toEqual([{ ...address, output: 'hasil' }])

      again(job({ sending: { output: 'hasil', platform: 'databricks', phase: 'copy', at: '' } }))
      expect(await card('hasil')).toHaveTextContent('Sedang dikirim ke T_HASIL')
      expect(screen.getByText(/^Memasukkan isi file/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Kirim sekarang' })).toBeNull()

      again(job({ loads: [{ ...record, status: 'ok', rows: 1200, note: '' }] }))
      expect(await screen.findByText('Sudah masuk, 1.200 baris tercatat.')).toBeInTheDocument()
    })

    it('while one is being sent, another output waits its turn', async () => {
      setup(job({ sending: { output: 'polos', platform: 'databricks', phase: 'copy', at: '' } }), { extra: [ways()] })
      await userEvent.click(await tab('Kirim ke database'))
      expect(await screen.findByText(/polos sedang dikirim/)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Kirim sekarang' })).toBeNull()
    })

    it('replacing a whole table is asked once more, with its full address', async () => {
      const replace = { ...SPEC, outputs: { ...SPEC.outputs, hasil: { input: 'besar', load: { table: 'T_HASIL', mode: 'replace' } } } }
      const { user, calls } = setup(job(), { extra: [ways(), started, { path: `${J}/spec`, body: { version: 3, text: JSON.stringify(replace) } }] })
      await user.click(await tab('Kirim ke database'))
      await user.click(await screen.findByRole('button', { name: 'Kirim sekarang' }))
      const ask = await screen.findByRole('alertdialog', { name: 'Ganti seluruh isi workspace.default.T_HASIL?' })
      await user.click(within(ask).getByRole('button', { name: 'Batal' }))
      expect(posts(calls, '/load/send')).toEqual([])
      await user.click(screen.getByRole('button', { name: 'Kirim sekarang' }))
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Ganti dan kirim' }))
      await waitFor(() => expect(posts(calls, '/load/send')).toHaveLength(1))
    })

    it('a refusal and a failure are told in words, and it can be tried again', async () => {
      const { user, again } = setup(job(), { extra: [ways(), { ...started, status: 422, body: { detail: "output 'hasil' changed on disk since the last run; run_pipeline again before planning the load" } }] })
      await user.click(await tab('Kirim ke database'))
      await user.click(await screen.findByRole('button', { name: 'Kirim sekarang' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Tidak dikirim. File hasil berubah setelah pipeline dijalankan. Jalankan ulang dulu.')
      const note = "the databricks table 'T_HASIL' does not fit the file, so merge would fail or lose data: | new column 'Qty' (BIGINT) is not in the table"
      again(job({ loads: [{ ...record, status: 'failed', rows: 0, note }] }))
      expect(await screen.findByText('Pengiriman terakhir gagal.')).toBeInTheDocument()
      expect(screen.getAllByText('Qty (BIGINT) belum ada di tabel tujuan').length).toBeGreaterThan(0)
      await user.click(screen.getByRole('button', { name: 'Coba kirim lagi' }))
      expect(screen.getByRole('button', { name: 'Kirim sekarang' })).toBeInTheDocument()
    })

    it('SQL by hand stays possible, and is the only way for a platform without a login', async () => {
      const { user, calls } = setup(job(), { extra: [ways(), { method: 'POST', path: `${J}/load/plan`, body: { text: PLAN } }] })
      await user.click(await tab('Kirim ke database'))
      await user.click(await screen.findByRole('button', { name: 'Buat SQL saja' }))
      await waitFor(() => expect(posts(calls, '/load/plan')).toMatchObject([{ platform: 'databricks' }]))
      await user.selectOptions(await screen.findByLabelText('Jenis database'), 'snowflake')
      expect(screen.getByLabelText('Database')).toHaveValue('')
      expect(screen.queryByRole('button', { name: 'Kirim sekarang' })).toBeNull()
      expect(screen.getByRole('link', { name: 'Isi koneksi Snowflake' })).toHaveAttribute('href', '#/settings')
    })

    it('a send that never finished can simply be sent again', async () => {
      const { user } = setup(job({ planned: { ...planned, platform: 'databricks' } }), { extra: [ways()] })
      await user.click(await tab('Kirim ke database'))
      expect(await screen.findByRole('button', { name: 'Kirim sekarang' })).toBeInTheDocument()
      expect(screen.queryByText(/dibuat di browser lain/)).toBeNull()
    })
  })

  it('an output without a table gets one here, saved as a new version of the pipeline', async () => {
    const { user, calls, reload } = setup(job(), { extra: [{ method: 'PATCH', path: `${J}/spec`, body: { saved: true, version: 4 } }] })
    await user.click(await card('polos'))
    await user.click(await tab('Kirim ke database'))
    await user.type(screen.getByLabelText('Nama tabel'), '1 salah')
    await user.click(screen.getByRole('radio', { name: /Perbarui/ }))
    await user.click(screen.getByRole('button', { name: 'Simpan tujuan' }))
    expect(screen.getByText(/Hanya huruf, angka/)).toBeInTheDocument()
    expect(screen.getByText('Pilih minimal satu kolom')).toBeInTheDocument()
    await user.clear(screen.getByLabelText('Nama tabel'))
    await user.type(screen.getByLabelText('Nama tabel'), 'T_POLOS')
    await user.click(await screen.findByRole('checkbox', { name: 'Item' }))
    await user.click(screen.getByRole('button', { name: 'Simpan tujuan' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(posts(calls, '/spec')).toEqual([{ patch: { outputs: { polos: { input: 'besar', format: 'parquet', load: { table: 'T_POLOS', mode: 'merge', keys: ['Item'] } } } }, note: 'kirim polos ke tabel T_POLOS' }])
  })

  it('the history is newest first and folds when long', async () => {
    const rec = (n: number) => ({ output: 'hasil', platform: 'snowflake', table: 'T_HASIL', status: 'ok' as const, rows: n, note: '', at: '2026-11-01T00:00:00Z', ref: 'v2' })
    const { user } = setup(job({ loads: [1, 2, 3, 4, 5, 6, 7].map(rec) }))
    expect(await card('hasil')).toHaveTextContent('Yang ada di T_HASIL masih hasil lama')
    await user.click(await tab('Kirim ke database'))
    const list = screen.getByRole('list', { name: 'Riwayat pengiriman' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(6)
    expect(within(list).getAllByRole('listitem')[0]).toHaveTextContent('7 baris')
    await user.click(screen.getByRole('button', { name: 'Tampilkan semua (7)' }))
    expect(within(list).getAllByRole('listitem')).toHaveLength(7)
  })
})

describe('Siapkan untuk ML', () => {
  const TEXT = '1200 rows|2 columns|columns 1-2\ncolumn|type|empty|distinct|notes\nItem|VARCHAR|0|1200|almost every value differs: an id? list it under ids\nQty|BIGINT|900|9|75% empty'
  const tool = (body: unknown, status = 200): Route => ({ method: 'POST', path: `${J}/tools/ml_candidates`, body, status })

  it('gives each column one advice, and writes the request for the co-pilot without sending it', async () => {
    const { user, calls } = setup(job(), { extra: [tool({ text: TEXT })] })
    await user.click(await tab('Siapkan untuk ML'))
    expect(await screen.findByRole('row', { name: /Item/ })).toHaveTextContent('Hanya untuk ID')
    expect(screen.getByRole('row', { name: /Qty/ })).toHaveTextContent('Jangan dipakai75% kosong')
    expect(screen.getByRole('button', { name: 'Minta Co-pilot menyiapkan' })).toBeDisabled()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Kolom apa yang ingin diprediksi?' }), 'Qty')
    await waitFor(() => expect(posts(calls, 'ml_candidates')).toContainEqual({ table: 'hasil', target: 'Qty', limit: 500 }))
    await user.click(await screen.findByRole('button', { name: 'Minta Co-pilot menyiapkan' }))
    expect(location.hash).toBe('#/rkap/flow')
    expect(takeFixRequest('rkap')).toContain('Siapkan data untuk ML dari tabel besar.\nYang ingin diprediksi: Qty.')
    expect(calls.some((c) => c.url.includes('/chat'))).toBe(false)
  })

  it('a failed request shows the reason with retry', async () => {
    const { user } = setup(job(), { extra: [tool({ detail: 'server mati' }, 500)] })
    await user.click(await tab('Siapkan untuk ML'))
    expect(await screen.findByRole('alert')).toHaveTextContent('server mati')
    expect(screen.getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })
})
