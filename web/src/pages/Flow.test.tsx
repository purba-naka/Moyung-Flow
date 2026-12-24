import { configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMsg, FlowGraph, Gate, Job, RunReport } from '../api'
import { ConfirmHost } from '../components/confirm'
import { TooltipProvider } from '../components/ui/tooltip'
import { setToastSink } from '../lib'
import { mockFetch, type Route } from '../test/fetchMock'
import { FlowPage } from './Flow'

configure({ asyncUtilTimeout: 5000 })

afterEach(() => {
  setToastSink(null)
  localStorage.clear()
})

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 3, pending: [], approvals: {}, policy: { checkpoints: {} },
  runs: [{ at: '2026-11-30T10:00:00Z', ref: 'v3', status: 'ok', seconds: 1.5, rows: { hasil: 12 }, checks_failed: [], blocked: [], drift: '' }],
  run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})

const GRAPH: FlowGraph = {
  nodes: [
    { id: 'src:rkap', zone: 'ingest', kind: 'source', label: 'rkap', data: { kind: 'csv', file_role: 'rkap' } },
    { id: 'step:clean', zone: 'transform', kind: 'filter', label: 'clean', data: { where: 'nilai > 0' } },
    { id: 'check:pos', zone: 'quality', kind: 'check', label: 'pos', data: { kind: 'range', table: 'clean' } },
    { id: 'out:hasil', zone: 'output', kind: 'output', label: 'hasil', data: { format: 'csv', input: 'clean' } },
  ],
  edges: [
    { id: 'e0', source: 'src:rkap', target: 'step:clean', table: 'rkap' },
    { id: 'e1', source: 'step:clean', target: 'check:pos', table: 'clean' },
    { id: 'e2', source: 'step:clean', target: 'out:hasil', table: 'clean' },
  ],
}
const REPORT: RunReport = {
  status: 'partial', issues: [], warnings: [], seconds: 1, ref: 'v3', spec_sha256: 'a', engine_version: '1', verify: null,
  blocked: { hasil: ['pos'] },
  nodes: [
    { id: 'rkap', kind: 'source', node: 'csv', rows_in: 0, rows_out: 19, columns: 2, seconds: 0.1, note: '', schema_out: [] },
    { id: 'clean', kind: 'step', node: 'filter', rows_in: 19, rows_out: 17, columns: 2, seconds: 0.123, note: 'dua baris dibuang', schema_out: ['unit VARCHAR', 'nilai DOUBLE'] },
  ],
  outputs: [],
  checks: [{ name: 'pos', kind: 'range', severity: 'error', passed: false, bad_rows: 2, message: '2 baris negatif' }],
}
const COLUMNS = [{ name: 'unit', type: 'VARCHAR' }, { name: 'nilai', type: 'DOUBLE' }]
const CHECK = { ok: true, issues: [], columns: { rkap: COLUMNS, clean: COLUMNS } }
const ROWS = { table: 'clean', columns: COLUMNS, rows: [['A', 5]], total: 1, profile: [], nodes: [] }
const SPEC = { version: 3, text: JSON.stringify({
  sources: { rkap: { kind: 'csv', file_role: 'rkap' } }, steps: [{ id: 'clean', node: 'filter', inputs: ['rkap'], config: { where: 'nilai > 0' } }],
  checks: { pos: { kind: 'range', table: 'clean' } }, outputs: { hasil: { format: 'csv', input: 'clean' } },
}) }

function routes(over: { chat?: ChatMsg[]; graph?: FlowGraph; extra?: Route[] } = {}): Route[] {
  return [
    ...(over.extra ?? []),
    { path: '/api/jobs/rkap/flow', body: over.graph ?? GRAPH },
    { path: '/api/jobs/rkap/runs/last', body: { report: REPORT, text: '' } },
    { path: '/api/jobs/rkap/spec', body: SPEC },
    { method: 'POST', path: '/api/jobs/rkap/draft/check', body: CHECK },
    { method: 'POST', path: '/api/jobs/rkap/draft/tables/clean', body: ROWS },
    { path: '/api/jobs/rkap/chat', body: over.chat ?? [] },
    { path: '/api/jobs/rkap/chat/page', body: { messages: over.chat ?? [], total: (over.chat ?? []).length, next_before: null } },
  ]
}

function setup(j = job(), gates: Gate[] = [], r = routes()) {
  const m = mockFetch(r)
  const reload = vi.fn()
  const sink = vi.fn()
  setToastSink(sink)
  const user = userEvent.setup()
  render(<TooltipProvider><FlowPage job={j} gates={gates} reload={reload} /><ConfirmHost /></TooltipProvider>)
  return { user, reload, sink, routes: r, ...m }
}

const openCopilot = async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole('button', { name: 'Co-pilot' }))
const dock = () => within(screen.getByRole('region', { name: 'Panel data' }))
const showTab = async (user: ReturnType<typeof userEvent.setup>, name: string) => user.click(await dock().findByRole('tab', { name }))

const runGate: Gate = { checkpoint: 'after_spec', mode: 'required', blocking: true, reason: '', ref: 'v3', blocks: 'run', approval: null }

describe('FlowPage canvas', () => {
  it('loads, then renders a node per table with status and rows', async () => {
    setup()
    expect(screen.getByText('Memuat…')).toBeInTheDocument()
    expect(await screen.findByLabelText('Sumber · csv, rkap, Berhasil, 19 baris')).toBeInTheDocument()
    expect(screen.getByLabelText('Transformasi · filter, clean, Berhasil, 17 baris')).toBeInTheDocument()
    expect(screen.getByLabelText('Validasi, pos, Gagal, 2 baris bermasalah')).toBeInTheDocument()
    expect(screen.getByLabelText('Keluaran, hasil, Dilewati')).toBeInTheDocument()
    expect(screen.getByRole('toolbar', { name: 'Kontrol kanvas' })).toBeInTheDocument()
  })

  it('canvas toolbar buttons all have accessible names', async () => {
    setup()
    await screen.findByLabelText(/rkap/)
    const bar = screen.getByRole('toolbar', { name: 'Kontrol kanvas' })
    const names = within(bar).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)
    expect(names).toEqual(['Perkecil', 'Perbesar', 'Muat semua', 'Peta mini', 'Detail node', 'Rapikan'])
    expect(within(bar).getByRole('button', { name: 'Peta mini' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('empty pipeline without files leads to upload first', async () => {
    const { user } = setup(job({ spec_version: null, runs: [] }), [], routes({ graph: { nodes: [], edges: [] } }))
    expect(await screen.findByRole('heading', { name: 'Bangun pipeline pertama Anda' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Validasi/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Jalankan/ })).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Susun dengan Co-pilot' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Unggah data' }))
    expect(window.location.hash).toBe('#/rkap/discovery')
  })

  it('empty pipeline with files offers the co-pilot', async () => {
    const files = [{ role: 'sales', name: 'sales.csv', path: 'sales.csv' }] as unknown as Job['files']
    const { user } = setup(job({ spec_version: null, runs: [], files }), [], routes({ graph: { nodes: [], edges: [] } }))
    expect(await screen.findByText(/1 file sudah diunggah/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Susun dengan Co-pilot' }))
    expect(screen.getByRole('tab', { name: 'Co-pilot' })).toHaveAttribute('aria-selected', 'true')
  })

  it('a load error shows a retryable alert', async () => {
    setup(job(), [], [{ path: '/api/jobs/rkap/flow', status: 500, body: { detail: 'graph gagal' } }, ...routes()])
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('graph gagal')
  })
})

describe('FlowPage run and validate', () => {
  it.each([
    [true, 'Validasi lolos', 'validasi lolos'],
    [false, 'Validasi gagal', 'validasi menemukan masalah'],
  ])('validate ok=%s shows %s', async (ok, badge, msg) => {
    const { user, sink, calls } = setup(job(), [], routes({ extra: [{ method: 'POST', path: '/api/jobs/rkap/spec/validate', body: { ok, text: 'hasil validasi' } }] }))
    await screen.findByLabelText(/rkap/)
    await user.click(screen.getByRole('button', { name: /Validasi/ }))
    expect(await screen.findByText(badge)).toBeInTheDocument()
    expect(sink).toHaveBeenCalledWith({ text: msg, error: undefined })
    expect(screen.getByText('hasil validasi')).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST')).toEqual({ method: 'POST', url: '/api/jobs/rkap/spec/validate', body: undefined })
  })

  it('V key validates and a validate error toasts', async () => {
    const { sink } = setup(job(), [], routes({ extra: [{ method: 'POST', path: '/api/jobs/rkap/spec/validate', status: 500, body: { detail: 'validator crash' } }] }))
    await screen.findByLabelText(/rkap/)
    fireEvent.keyDown(document.body, { key: 'v' })
    await waitFor(() => expect(sink).toHaveBeenCalledWith({ text: 'validator crash', error: true }))
  })

  it('Run posts a run; R key does too', async () => {
    const { user, calls, reload } = setup(job(), [], routes({ extra: [{ method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } }] }))
    await screen.findByLabelText(/rkap/)
    await user.click(screen.getByRole('button', { name: /Jalankan v3/ }))
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    fireEvent.keyDown(document.body, { key: 'r' })
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && c.url === '/api/jobs/rkap/runs')).toHaveLength(2))
  })

  it('a blocking run gate turns Run into the way to the decision, in the panel under the canvas', async () => {
    localStorage.setItem('mf-flag:flow-dock', '0')
    const { user, calls } = setup(job(), [runGate])
    await screen.findByLabelText(/rkap/)
    expect(dock().getByRole('tab', { name: /^Persetujuan/ })).toHaveTextContent('1 menunggu')
    await user.click(screen.getByRole('button', { name: /Jalankan v3/ }))
    expect(location.hash).toBe('#/rkap/approvals')
    expect(await dock().findByRole('article', { name: 'Setujui pipeline v3?' })).toBeInTheDocument()
    // Opened by a button, not a choice to remember.
    expect(localStorage.getItem('mf-flag:flow-dock')).toBe('0')
    fireEvent.keyDown(document.body, { key: 'r' })
    expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/runs'))).toBe(false)
  })

  it('Run is disabled while running', async () => {
    setup(job({ running: true }))
    expect(await screen.findByRole('button', { name: /Berjalan/ })).toBeDisabled()
  })

  it('a run request opens the panel on it: run and decline', async () => {
    const { user, calls } = setup(job({ run_requests: [{ reason: 'spec v3 siap', spec_version: 3 }] }), [], routes({ extra: [
      { method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } }, { method: 'DELETE', path: '/api/jobs/rkap/run-requests' },
    ] }))
    const ask = await screen.findByRole('article', { name: 'Jalankan v3?' })
    expect(ask).toHaveTextContent('spec v3 siap')
    await user.click(within(ask).getByRole('button', { name: 'Jalankan v3' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/runs'))).toBe(true))
    await user.click(within(ask).getByRole('button', { name: 'Tolak' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Tolak' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
  })

  it('approving and running is one answer, and what the version changed is marked on the canvas', async () => {
    const V2 = JSON.stringify({ ...JSON.parse(SPEC.text), steps: [{ id: 'clean', node: 'filter', inputs: ['rkap'], config: { where: 'nilai > 5' } }] })
    const gate: Gate = { ...runGate, checkpoint: 'after_propose_datasets', approval: { by: 'budi', at: '2026-11-01T10:00:00Z', ref: 'v2' } }
    const { user, calls } = setup(job(), [gate], routes({ extra: [
      { path: /\/spec\?version=2$/, body: { version: 2, text: V2 } }, { path: /\/spec\?version=3$/, body: SPEC },
      { method: 'POST', path: '/api/jobs/rkap/approve', body: {} }, { method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } },
    ] }))
    expect(await screen.findByLabelText(/clean, diubah/)).toHaveClass('own')
    const ask = await screen.findByRole('article', { name: 'Setujui pipeline v3?' })
    await user.click(await within(ask).findByRole('button', { name: 'Hanya menyimpan baris dengan nilai > 0' }))
    expect(screen.getByLabelText(/clean, diubah/)).toHaveClass('sel')
    expect(ask).toBeInTheDocument()
    await user.click(within(ask).getByRole('button', { name: 'Setujui dan jalankan v3' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'POST' && /approve|runs$/.test(c.url)).map((c) => c.url)).toEqual(['/api/jobs/rkap/approve', '/api/jobs/rkap/runs']))
  })

  it('two decisions are a list; asking for a fix opens the co-pilot with the note', async () => {
    const load: Gate = { ...runGate, checkpoint: 'before_load', blocks: 'load', outputs: ['hasil'] }
    const { user } = setup(job(), [runGate, load])
    const list = await screen.findByRole('navigation', { name: 'Menunggu keputusan' })
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['Pipeline v3', 'Pemuatan data v3'])
    await user.click(within(list).getAllByRole('button')[1])
    expect(screen.getByRole('article', { name: 'Izinkan pemuatan data v3?' })).toHaveTextContent('Risiko tinggi.')
    await user.click(within(list).getAllByRole('button')[0])
    await user.click(screen.getByRole('button', { name: 'Minta perbaikan' }))
    await user.keyboard('kurangi diskon')
    await user.click(screen.getByRole('button', { name: 'Lanjut ke Co-pilot' }))
    expect((await screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Pesan untuk co-pilot' })).value).toContain('Yang perlu diperbaiki: kurangi diskon')
  })
})

describe('FlowPage inspector', () => {
  it('without selection the panel shows the last run: outcome, figures, and what failed under its table', async () => {
    const { user } = setup()
    await screen.findByLabelText(/rkap/)
    expect(screen.queryByRole('complementary', { name: 'Panel samping' })).toBeNull()
    expect(dock().getAllByRole('tab').map((t) => t.textContent)).toEqual(['Data', 'Eksekusi'])
    const facts = await dock().findByRole('group', { name: 'Ringkasan eksekusi' })
    expect(facts).toHaveTextContent(/19\s*baris dibaca/)
    expect(facts).toHaveTextContent(/0 dari 1\s*output ditulis/)
    const table = dock().getByRole('table', { name: 'Hasil per tabel' })
    expect(table).toHaveTextContent('pos')
    // One run is nothing to choose from.
    expect(dock().queryByRole('navigation')).toBeNull()
    await user.click(within(table).getByRole('button', { name: 'pos' }))
    expect(screen.getByLabelText(/Validasi, pos/)).toHaveClass('sel')
    expect(dock().getByRole('tab', { name: 'Eksekusi' })).toHaveAttribute('aria-selected', 'true')
    await showTab(user, 'Data pos')
    expect(await dock().findByText(/Menghitung ulang tabel/)).toBeInTheDocument()
  })

  it('older runs are listed beside the last one and say what is different now', async () => {
    const old = { ...job().runs[0], at: '2026-11-29T10:00:00Z', ref: 'v2', rows: { hasil: 9 } }
    const { user } = setup(job({ runs: [old, ...job().runs] }))
    const list = await screen.findByRole('navigation', { name: 'Riwayat eksekusi' })
    expect(within(list).getAllByRole('button').map((b) => b.getAttribute('aria-current'))).toEqual(['true', null])
    await user.click(within(list).getByRole('button', { name: /v2/ }))
    expect(dock().getByRole('list', { name: 'Yang berubah di eksekusi terakhir' })).toHaveTextContent('hasil dari 9 menjadi 12 baris')
  })

  it('a warning is one line with its fix, which opens the node with the change ready', async () => {
    const notice = { code: 'source_rows_unread', where: 'sources.rkap', node: 'rkap', text: 't', params: { unread_rows: 243, blank_gap: 2 }, suggestion: { action: 'set_region_end', params: { end: 'until_blank_rows(3)' } } }
    const { user } = setup(job(), [], routes({ extra: [{ path: '/api/jobs/rkap/runs/last', body: { report: { ...REPORT, notices: [notice] }, text: '' } }] }))
    const notes = await screen.findByRole('list', { name: 'Perlu diperhatikan' })
    expect(notes).toHaveTextContent('243 baris di bawah tabel tidak terbaca')
    await user.click(within(notes).getByRole('button', { name: 'Tambah until_blank_rows(3)' }))
    expect(await screen.findByRole('region', { name: 'Saran dari peringatan' })).toBeInTheDocument()
  })

  it('clicking a step shows run stats, schema and a form; the edit is a draft until it is saved as one version', async () => {
    const { user, calls, reload } = setup(job(), [], routes({ extra: [{ method: 'PUT', path: '/api/jobs/rkap/spec', body: { version: 4, text: 'saved v4' } }] }))
    fireEvent.click(await screen.findByLabelText(/clean/))
    expect(await screen.findByText('Saring baris')).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Data clean', 'Eksekusi', 'Baris', 'Kolom', 'Statistik', 'Detail', 'Co-pilot'])
    await showTab(user, 'Statistik')
    expect(screen.getByText('Catatan mesin: dua baris dibuang')).toBeInTheDocument()
    expect(screen.getByText('0,12 s')).toBeInTheDocument()
    await showTab(user, 'Kolom')
    expect(within(screen.getByRole('list', { name: 'Kolom tabel' })).getByText('nilai')).toBeInTheDocument()

    expect(screen.queryByRole('region', { name: 'Draf' })).not.toBeInTheDocument()
    fireEvent.change(await screen.findByRole('textbox', { name: 'Nilai' }), { target: { value: '7' } })
    expect(within(await screen.findByRole('region', { name: 'Draf' })).getByText('1 langkah diubah')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
    const save = await screen.findByRole('button', { name: 'Simpan sebagai v4' })
    await waitFor(() => expect(save).toBeEnabled())
    await user.click(save)
    await waitFor(() => expect(reload).toHaveBeenCalled())
    const body = calls.find((c) => c.method === 'PUT')!.body as { spec_json: string; note: string; base: number }
    expect(JSON.parse(body.spec_json).steps[0].config).toEqual({ where: '"nilai" > 7' })
    expect([body.base, body.note]).toEqual([3, 'Diubah: Hanya menyimpan baris dengan nilai > 7'])
  })

  it('a refused save keeps the draft and says why', async () => {
    const { user, sink } = setup(job(), [], routes({ extra: [{ method: 'PUT', path: '/api/jobs/rkap/spec', status: 422, body: { detail: 'kolom nilai2 tidak ada' } }] }))
    fireEvent.click(await screen.findByLabelText(/clean/))
    fireEvent.change(await screen.findByRole('textbox', { name: 'Nilai' }), { target: { value: '7' } })
    const save = await screen.findByRole('button', { name: 'Simpan sebagai v4' })
    await waitFor(() => expect(save).toBeEnabled())
    await user.click(save)
    await waitFor(() => expect(sink).toHaveBeenCalledWith(expect.objectContaining({ text: 'kolom nilai2 tidak ada', error: true })))
    expect(screen.getByRole('region', { name: 'Draf' })).toBeInTheDocument()
  })

  it('a draft survives choosing another node and leaving the page, and undo brings the saved version back', async () => {
    const { user } = setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    fireEvent.change(await screen.findByRole('textbox', { name: 'Nilai' }), { target: { value: '7' } })
    fireEvent.click(screen.getByLabelText(/pos/))
    fireEvent.click(screen.getByLabelText(/clean/))
    expect(await screen.findByRole('textbox', { name: 'Nilai' })).toHaveValue('7')
    expect(JSON.parse(localStorage.getItem('flow-draft:rkap')!).base).toBe(3)
    await user.click(screen.getByRole('button', { name: 'Urungkan' }))
    expect(await screen.findByRole('textbox', { name: 'Nilai' })).toHaveValue('0')
    expect(screen.getByText('Tidak ada perubahan')).toBeInTheDocument()
    expect(localStorage.getItem('flow-draft:rkap')).toBeNull()
  })

  it('+ on a table adds a connected step from the searchable list', async () => {
    const { user } = setup()
    await screen.findByLabelText(/clean/)
    fireEvent.click(screen.getAllByLabelText('Tambah langkah')[1])
    await user.type(await screen.findByRole('combobox', { name: 'Cari operasi' }), 'vlookup')
    expect(screen.getAllByRole('option')).toHaveLength(1)
    await user.keyboard('{Enter}')
    expect(await screen.findByLabelText(/rkap_gabung.*belum lengkap/)).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: '1 belum lengkap' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Simpan sebagai v4' })).toBeDisabled()
  })

  it('a check says what it wants, what happens when it fails and what it found; a blocked output says what holds it', async () => {
    setup()
    fireEvent.click(await screen.findByLabelText(/Validasi, pos/))
    const panel = within(await screen.findByRole('complementary', { name: 'Panel samping' }))
    expect(await panel.findByText('gagal, 2 baris')).toBeInTheDocument()
    expect(panel.getByText('Kalau gagal, output yang memakainya tidak ditulis.')).toBeInTheDocument()
    expect(panel.getByText('2 baris negatif')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(/Keluaran, hasil/))
    expect(await panel.findByText(/Tidak ditulis karena/)).toHaveTextContent('Tidak ditulis karena pos gagal.')
  })
})

describe('FlowPage co-pilot', () => {
  it('shows the intro when the chat is empty', async () => {
    const { user } = setup()
    await openCopilot(user)
    expect(await screen.findByRole('heading', { name: 'Co-pilot' })).toBeInTheDocument()
    expect(screen.getByText('Tidak menjalankan pipeline: Anda yang menekan Jalankan')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Jelaskan pipeline ini' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kirim' })).toBeDisabled()
  })

  it('sending posts the message, then shows the markdown reply, trace and stop notices', async () => {
    const r = routes({ extra: [{ method: 'POST', path: '/api/jobs/rkap/chat', body: { reply: 'ok', stopped: 'request_run', trace: [], run_request: null, tokens: 1500 } }] })
    const { user, calls, reload } = setup(job(), [], r)
    await openCopilot(user)
    await screen.findByRole('heading', { name: 'Co-pilot' })
    const chatRoute = r.find((x) => x.path === '/api/jobs/rkap/chat' && !x.method)!
    chatRoute.body = [
      { role: 'user', content: 'buat spec' },
      { role: 'assistant', content: 'Saya pakai **filter** pada `nilai`.\n- langkah satu', stopped: 'request_run', tokens: 1500,
        trace: [{ agent: 'main', tool: 'workbook_map', args: '{}', result: 'F1|rkap.csv\nmore', at: '' }, { agent: 'sub:builder', tool: 'edit_spec', args: '{}', result: 'ok', at: '' }] },
      { role: 'assistant', content: '', stopped: 'ask_human' },
      { role: 'assistant', content: '', stopped: 'error' },
    ]
    const pageRoute = r.find((x) => x.path === '/api/jobs/rkap/chat/page')!
    pageRoute.body = { messages: chatRoute.body, total: 4, next_before: null }
    await user.type(screen.getByRole('textbox', { name: 'Pesan untuk co-pilot' }), 'buat spec{Enter}')
    expect(await screen.findByText('filter', { selector: 'strong' })).toBeInTheDocument()
    expect(calls.find((c) => c.method === 'POST')).toEqual({ method: 'POST', url: '/api/jobs/rkap/chat', body: { message: 'buat spec', context: { run: 'v3' } } })
    expect(screen.getByText('nilai', { selector: 'code' })).toBeInTheDocument()
    expect(within(screen.getByRole('complementary', { name: 'Panel samping' })).getByRole('listitem')).toHaveTextContent('langkah satu')
    expect(screen.getByText(/2 panggilan tool, 1.500 token/)).toBeInTheDocument()
    expect(screen.getByText('sub:builder')).toHaveClass('text-agent')
    expect(screen.getByRole('link', { name: 'Agent meminta eksekusi · Konfirmasi di Alur' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Agent menunggu jawaban Anda · Buka Persetujuan' })).toBeInTheDocument()
    expect(screen.getByText('LLM gagal dipanggil.')).toBeInTheDocument()
    expect(screen.getByText('(berhenti: ask_human)')).toBeInTheDocument()
    expect(reload).toHaveBeenCalled()
  })

  it('a chat failure shows an error toast and keeps the composer usable', async () => {
    const { user, sink } = setup(job(), [], routes({ extra: [{ method: 'POST', path: '/api/jobs/rkap/chat', status: 502, body: { detail: 'model tidak tersedia' } }] }))
    await openCopilot(user)
    const box = await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' })
    await user.type(box, 'halo')
    await user.click(screen.getByRole('button', { name: 'Kirim' }))
    await waitFor(() => expect(sink).toHaveBeenCalledWith({ text: 'model tidak tersedia', error: true }))
    expect(box).toBeEnabled()
  })

  it('Shift+Enter adds a newline instead of sending', async () => {
    const { user, calls } = setup()
    await openCopilot(user)
    const box = await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' })
    await user.type(box, 'a{Shift>}{Enter}{/Shift}b')
    expect(box).toHaveValue('a\nb')
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })
})

describe('FlowPage JSON editor', () => {
  it('shows the spec, flags invalid JSON and blocks saving', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Edit JSON' }))
    const dlg = await screen.findByRole('dialog', { name: 'Editor JSON spec' })
    const area = within(dlg).getByRole('textbox', { name: 'Spec JSON' })
    await waitFor(() => expect(area).toHaveValue(SPEC.text))
    expect(within(dlg).getByText('JSON valid')).toBeInTheDocument()
    await user.type(area, '{{')
    expect(area).toHaveAttribute('aria-invalid', 'true')
    expect(within(dlg).getByText('JSON tidak valid')).toBeInTheDocument()
    expect(within(dlg).getByRole('button', { name: /Simpan sebagai v4/ })).toBeDisabled()
    expect(within(dlg).getByRole('button', { name: /Format/ })).toBeDisabled()
  })

  it('format, validate and save with a note', async () => {
    const { user, calls, reload } = setup(job(), [], routes({ extra: [
      { method: 'POST', path: '/api/jobs/rkap/spec/validate', body: { ok: false, text: 'step clean: unknown column' } },
      { method: 'PUT', path: '/api/jobs/rkap/spec', body: { text: 'saved v4' } },
    ] }))
    await user.click(screen.getByRole('button', { name: 'Edit JSON' }))
    const dlg = await screen.findByRole('dialog', { name: 'Editor JSON spec' })
    const area = within(dlg).getByRole('textbox', { name: 'Spec JSON' })
    await waitFor(() => expect(area).toHaveValue(SPEC.text))
    await user.click(within(dlg).getByRole('button', { name: /Format/ }))
    expect((area as HTMLTextAreaElement).value).toContain('\n  "sources"')
    expect(within(dlg).getByText('belum disimpan')).toBeInTheDocument()
    await user.click(within(dlg).getByRole('button', { name: /^Validasi/ }))
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('step clean: unknown column')
    await user.type(within(dlg).getByRole('textbox', { name: 'Catatan versi' }), 'rapikan')
    await user.click(within(dlg).getByRole('button', { name: /Simpan sebagai v4/ }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    const put = calls.find((c) => c.method === 'PUT')!
    expect(put.body).toEqual({ spec_json: JSON.stringify(JSON.parse(SPEC.text), null, 2), note: 'rapikan' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a rejected save shows moyung\'s message', async () => {
    const { user } = setup(job(), [], routes({ extra: [{ method: 'PUT', path: '/api/jobs/rkap/spec', status: 400, body: { detail: 'spec invalid: x' } }] }))
    await user.click(screen.getByRole('button', { name: 'Edit JSON' }))
    const dlg = await screen.findByRole('dialog', { name: 'Editor JSON spec' })
    await waitFor(() => expect(within(dlg).getByRole('textbox', { name: 'Spec JSON' })).toHaveValue(SPEC.text))
    await user.click(within(dlg).getByRole('button', { name: /Simpan sebagai v4/ }))
    expect(await within(dlg).findByRole('alert')).toHaveTextContent('spec invalid: x')
  })

  it('closing with unsaved changes asks; closing clean does not', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Edit JSON' }))
    let dlg = await screen.findByRole('dialog', { name: 'Editor JSON spec' })
    await user.click(within(dlg).getByRole('button', { name: /^Tutup\s*Esc/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await user.click(screen.getByRole('button', { name: 'Edit JSON' }))
    dlg = await screen.findByRole('dialog', { name: 'Editor JSON spec' })
    const area = within(dlg).getByRole('textbox', { name: 'Spec JSON' })
    await waitFor(() => expect(area).toHaveValue(SPEC.text))
    await user.type(area, ' ')
    await user.click(within(dlg).getByRole('button', { name: /^Tutup\s*Esc/ }))
    const ask = await screen.findByRole('alertdialog', { name: 'Buang perubahan yang belum disimpan?' })
    await user.click(within(ask).getByRole('button', { name: 'Buang perubahan' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Editor JSON spec' })).toBeNull())
  })
})

describe('FlowPage redesign', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => localStorage.clear())
  it('detailed nodes show only what the run reported; compact hides it and persists the choice', async () => {
    const { user } = setup()
    const clean = await screen.findByLabelText(/clean/)
    expect(within(clean).getByText('nilai > 0')).toBeInTheDocument()
    expect(within(clean).getByText('17 baris')).toBeInTheDocument()
    expect(within(clean).getByText('−2 baris')).toBeInTheDocument()
    expect(within(clean).getByText('2 kolom')).toBeInTheDocument()
    expect([...clean.querySelectorAll('.ncol-name')].map((c) => c.textContent)).toEqual(['unit', 'nilai'])
    const src = screen.getByLabelText('Sumber · csv, rkap, Berhasil, 19 baris')
    expect(within(src).getByText('19 baris')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Detail node' }))
    expect(within(await screen.findByLabelText(/clean/)).queryByText('nilai > 0')).toBeNull()
    expect(localStorage.getItem('flow-density')).toBe('compact')
    expect(screen.getByRole('button', { name: 'Detail node' })).toHaveAttribute('aria-pressed', 'false')
  })

  it('selection dims everything outside its lineage and highlights its edges', async () => {
    setup()
    fireEvent.click(await screen.findByLabelText(/pos/))
    await waitFor(() => expect(screen.getByLabelText(/Keluaran, hasil/)).toHaveClass('st-dim'))
    expect(screen.getByLabelText(/clean/)).not.toHaveClass('st-dim')
    expect(screen.getByLabelText(/rkap/)).not.toHaveClass('st-dim')
    fireEvent.click(await screen.findByRole('button', { name: 'Tutup panel samping' }))
    await waitFor(() => expect(screen.getByLabelText(/Keluaran, hasil/)).not.toHaveClass('st-dim'))
  })

  it('selection tags upstream and downstream nodes in words, not only colour', async () => {
    setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    await waitFor(() => expect(within(screen.getByLabelText('Sumber · csv, rkap, Berhasil, 19 baris')).getByText('hulu')).toBeInTheDocument())
    expect(screen.getByLabelText('Validasi, pos, Gagal, 2 baris bermasalah')).toHaveClass('r-down')
    expect(within(screen.getByLabelText('Keluaran, hasil, Dilewati')).getByText('hilir')).toBeInTheDocument()
    expect(within(screen.getByLabelText('Transformasi · filter, clean, Berhasil, 17 baris')).queryByText(/hulu|hilir/)).toBeNull()
  })

  it('node search finds by name or kind, selects with Enter and says when nothing matches', async () => {
    const { user } = setup()
    await screen.findByLabelText(/clean/)
    await user.click(screen.getByRole('button', { name: /Cari node/ }))
    const box = screen.getByRole('combobox', { name: 'Cari node' })
    await user.type(box, 'zzz')
    expect(screen.getByText(/Tidak ada node yang cocok/)).toBeInTheDocument()
    await user.clear(box)
    await user.type(box, 'filter')
    const opts = within(screen.getByRole('listbox', { name: 'Hasil pencarian node' })).getAllByRole('option')
    expect(opts).toHaveLength(1)
    expect(opts[0]).toHaveTextContent('clean')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByLabelText('Transformasi · filter, clean, Berhasil, 17 baris')).toHaveClass('sel'))
    expect(screen.queryByRole('combobox', { name: 'Cari node' })).toBeNull()
  })

  it('Escape closes node search without changing the selection', async () => {
    const { user } = setup()
    await screen.findByLabelText(/clean/)
    await user.click(screen.getByRole('button', { name: /Cari node/ }))
    await user.type(screen.getByRole('combobox', { name: 'Cari node' }), 'has{Escape}')
    expect(screen.queryByRole('combobox', { name: 'Cari node' })).toBeNull()
    expect(screen.getByLabelText(/Keluaran, hasil/)).not.toHaveClass('sel')
  })

  it('"Daftar langkah" lists every node in order and selects from the list', async () => {
    const { user } = setup()
    await screen.findByLabelText(/clean/)
    await user.click(screen.getByRole('radio', { name: 'Daftar langkah' }))
    const list = screen.getByRole('list', { name: 'Daftar langkah pipeline' })
    const items = within(list).getAllByRole('button')
    expect(items).toHaveLength(4)
    expect(items[0]).toHaveTextContent('rkap')
    expect(items[1]).toHaveTextContent('clean')
    expect(items[1]).toHaveTextContent('dari rkap')
    await user.click(items[1])
    expect(within(list).getAllByRole('button')[1]).toHaveAttribute('aria-current', 'true')
    await user.click(screen.getByRole('radio', { name: 'Diagram' }))
    expect(await screen.findByLabelText('Transformasi · filter, clean, Berhasil, 17 baris')).toHaveClass('sel')
  })
  it('columns and statistics of the selected table come from the run, and say so when it has none', async () => {
    const { user } = setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    await showTab(user, 'Statistik')
    const stats = within(screen.getByLabelText('Hasil eksekusi node'))
    expect(stats.getByText('Dibuang')).toBeInTheDocument()
    expect(stats.getByText(/10,5%/)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Pemeriksaan pada tabel ini' })).toHaveTextContent('2 baris negatif')
    fireEvent.click(screen.getByLabelText('Sumber · csv, rkap, Berhasil, 19 baris'))
    await showTab(user, 'Kolom')
    expect(await screen.findByText('Eksekusi terakhir tidak melaporkan kolom untuk node ini.')).toBeInTheDocument()
  })

  it('long schemas are cut to 24 columns until asked for', async () => {
    const cols = Array.from({ length: 30 }, (_, i) => `c${i} VARCHAR`)
    const rep = { ...REPORT, nodes: REPORT.nodes.map((n) => (n.id === 'clean' ? { ...n, schema_out: cols } : n)) }
    const { user } = setup(job(), [], routes({ extra: [{ path: '/api/jobs/rkap/runs/last', body: { report: rep, text: '' } }] }))
    fireEvent.click(await screen.findByLabelText(/clean/))
    await showTab(user, 'Kolom')
    const list = within(screen.getByRole('list', { name: 'Kolom tabel' }))
    expect(list.getAllByRole('listitem')).toHaveLength(24)
    await user.click(screen.getByRole('button', { name: 'Tampilkan semua 30 kolom' }))
    expect(list.getAllByRole('listitem')).toHaveLength(30)
  })

  describe('real rows in the data panel', () => {
    const ROWS = { table: 'clean', ref: 'v3', columns: [{ name: 'unit', type: 'VARCHAR' }, { name: 'nilai', type: 'DOUBLE' }], rows: [['Gresik', 12.5], ['Bontang', null]], total: 17 }

    it('a step shows its rows and says which run they are from', async () => {
      setup(job(), [], routes({ extra: [{ path: '/api/jobs/rkap/tables/clean/sample', body: ROWS }] }))
      fireEvent.click(await screen.findByLabelText(/clean/))
      expect(await dock().findByRole('cell', { name: 'Gresik' })).toBeInTheDocument()
      expect(dock().getByText('kosong')).toBeInTheDocument()
      expect(dock().getByText('2 dari 17 baris · dari eksekusi v3')).toBeInTheDocument()
    })

    it('says when the spec on screen is newer than the rows', async () => {
      setup(job({ spec_version: 4 }), [], routes({ extra: [{ path: '/api/jobs/rkap/tables/clean/sample', body: ROWS }] }))
      fireEvent.click(await screen.findByLabelText(/clean/))
      expect(await dock().findByText(/spec sekarang v4, belum dijalankan/)).toBeInTheDocument()
    })

    it('a check shows the table it tests', async () => {
      const { calls } = setup(job(), [], routes({ extra: [{ path: '/api/jobs/rkap/tables/clean/sample', body: ROWS }] }))
      fireEvent.click(await screen.findByLabelText(/Validasi, pos/))
      expect(await dock().findByText(/^tabel clean/)).toBeInTheDocument()
      expect(calls.some((c) => c.url.startsWith('/api/jobs/rkap/tables/clean/sample'))).toBe(true)
    })

    it('a refusal is shown with a retry, and a skipped output explains itself without asking', async () => {
      const { calls } = setup(job(), [], routes({ extra: [{ path: '/api/jobs/rkap/tables/clean/sample', status: 422, body: { detail: 'file sumber berubah sejak eksekusi terakhir; jalankan ulang pipeline' } }] }))
      fireEvent.click(await screen.findByLabelText(/clean/))
      expect(await dock().findByText(/file sumber berubah/)).toBeInTheDocument()
      expect(dock().getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
      fireEvent.click(screen.getByLabelText(/Keluaran, hasil/))
      expect(await dock().findByText('Tidak ada file: output ini dilewati karena pos gagal.')).toBeInTheDocument()
      expect(calls.some((c) => c.url.includes('/outputs/'))).toBe(false)
    })

    it('a closed panel asks for nothing and stays closed next time', async () => {
      const { user, calls } = setup(job(), [], routes({ extra: [{ path: '/api/jobs/rkap/tables/clean/sample', body: ROWS }] }))
      await screen.findByLabelText(/clean/)
      await user.click(screen.getByRole('button', { name: 'Tutup panel data' }))
      fireEvent.click(screen.getByLabelText(/clean/))
      await screen.findByText('Saring baris')
      await new Promise((r) => setTimeout(r, 400))
      expect(calls.some((c) => c.url.includes('/tables/'))).toBe(false)
      expect(localStorage.getItem('mf-flag:flow-dock')).toBe('0')
    })
  })

  it('the co-pilot tab talks about the selected node', async () => {
    const { user } = setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    await user.click(await screen.findByRole('tab', { name: 'Co-pilot' }))
    expect(await screen.findByText(/membahas node clean/)).toBeInTheDocument()
  })

  it('the name is changed where it is read, and everything that reads the table follows', async () => {
    const { user } = setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    const name = await screen.findByRole('textbox', { name: 'Nama tabel' })
    await user.clear(name)
    await user.type(name, 'bersih{Enter}')
    expect(await screen.findByLabelText(/filter, bersih/)).toHaveClass('sel')
    const draft = JSON.parse(localStorage.getItem('flow-draft:rkap')!).now
    expect([draft.steps[0].id, draft.outputs.hasil.input, draft.checks.pos.table]).toEqual(['bersih', 'bersih', 'bersih'])
    await user.type(screen.getByRole('textbox', { name: 'Nama tabel' }), 'xx{Escape}')
    expect(screen.getByRole('textbox', { name: 'Nama tabel' })).toHaveValue('bersih')
  })
})

describe('FlowPage: a fix proposed by a run warning', () => {
  const SPEC_WITH = {
    version: 3,
    text: JSON.stringify({
      sources: { rkap: { file_role: 'rkap', region: { header_rows: 1, end: 'until_blank_rows(2)' } } },
      steps: [{ id: 'clean', node: 'filter', inputs: ['rkap'], config: { where: 'nilai > 0' } }],
      outputs: { hasil: { input: 'clean', format: 'csv' } },
    }),
  }
  const READ = { code: 'source_rows_unread', where: 'sources.rkap', node: 'rkap', text: 't', params: { unread_rows: 243, blank_gap: 2 }, suggestion: { action: 'set_region_end', params: { end: 'until_blank_rows(3)' } } }
  const TOTAL = { code: 'output_total_label', where: 'outputs.hasil', node: 'hasil', text: 't', params: { rows: 70, column: 'unit' }, suggestion: { action: 'add_drop_rows', params: { column: 'unit', drop_regex: '(?i)^total' } } }
  /** The last run warned about this; its fix is picked in the panel under the canvas. */
  const propose = async (notice: { suggestion: { action: string } }, extra: Route[] = []) => {
    const m = setup(job(), [], routes({ extra: [
      { path: '/api/jobs/rkap/spec', body: SPEC_WITH }, { path: '/api/jobs/rkap/runs/last', body: { report: { ...REPORT, notices: [notice] }, text: '' } }, ...extra,
    ] }))
    const label = notice.suggestion.action === 'set_region_end' ? 'Tambah until_blank_rows(3)' : 'Tambah langkah drop_rows (drop_regex)'
    await m.user.click(within(await screen.findByRole('list', { name: 'Perlu diperhatikan' })).getByRole('button', { name: label }))
    return { ...m, card: await screen.findByRole('region', { name: 'Saran dari peringatan' }), label }
  }

  it('opens on the node the warning is about, with the change prefilled and nothing saved yet', async () => {
    const { calls, card, label } = await propose(READ)
    expect(screen.getByLabelText(/Sumber · .*rkap/)).toHaveClass('sel')
    expect(within(card).getByText('243 baris di bawah tabel tidak terbaca')).toBeInTheDocument()
    expect(JSON.parse(within(card).getByLabelText('Perubahan yang diusulkan').textContent!)).toEqual({ sources: { rkap: { region: { end: 'until_blank_rows(3)' } } } })
    expect(within(card).getByRole('button', { name: label })).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
  })

  it('applying sends one patch that keeps the rest of the source, then reloads', async () => {
    const { user, calls, reload, card, label } = await propose(READ, [{ method: 'PATCH', path: '/api/jobs/rkap/spec', body: { text: 'saved v4' } }])
    await user.click(within(card).getByRole('button', { name: label }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      patch: { sources: { rkap: { file_role: 'rkap', region: { header_rows: 1, end: 'until_blank_rows(3)' } } } },
      note: 'until_blank_rows(3) pada sumber rkap: baca baris di bawah celah kosong',
    })
  })

  it('the total-label fix adds a drop_rows step before the output and rewires only that output', async () => {
    const { user, calls, card, label } = await propose(TOTAL, [{ method: 'PATCH', path: '/api/jobs/rkap/spec', body: { text: 'saved v4' } }])
    await user.click(within(card).getByRole('button', { name: label }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toMatchObject({
      patch: {
        steps: [{ id: 'tanpa_total', node: 'drop_rows', inputs: ['clean'], config: { column: 'unit', drop_regex: '(?i)^total' } }],
        outputs: { hasil: { input: 'tanpa_total', format: 'csv' } },
      },
    })
  })

  it('dismissing removes the card', async () => {
    const { user, card } = await propose(READ)
    await user.click(within(card).getByRole('button', { name: 'Abaikan' }))
    expect(screen.queryByRole('region', { name: 'Saran dari peringatan' })).toBeNull()
  })
})
