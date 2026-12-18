import { configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMsg, FlowGraph, Gate, Job, NodeInfo, RunReport } from '../api'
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
const SPEC = { version: 3, text: JSON.stringify({ sources: {}, steps: [{ id: 'clean', node: 'filter', inputs: ['rkap'], config: { where: 'nilai > 0' } }], outputs: {} }) }
const NODES: NodeInfo[] = [{ name: 'filter', doc: 'Keep rows.', min_inputs: 1, max_inputs: 1, schema: { type: 'object', required: ['where'], properties: { where: { type: 'string' } } } }]

function routes(over: { chat?: ChatMsg[]; graph?: FlowGraph; extra?: Route[] } = {}): Route[] {
  return [
    ...(over.extra ?? []),
    { path: '/api/jobs/rkap/flow', body: over.graph ?? GRAPH },
    { path: '/api/jobs/rkap/runs/last', body: { report: REPORT, text: '' } },
    { path: '/api/jobs/rkap/spec', body: SPEC },
    { path: '/api/nodes', body: NODES },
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

const runGate: Gate = { checkpoint: 'after_spec', mode: 'required', blocking: true, reason: '', ref: 'v3', blocks: 'run', approval: null }

describe('FlowPage canvas', () => {
  it('loads, then renders a node per table with status and rows', async () => {
    setup()
    expect(screen.getByText('Memuat…')).toBeInTheDocument()
    expect(await screen.findByLabelText('Sumber · csv, rkap, Berhasil, 19 baris')).toBeInTheDocument()
    expect(screen.getByLabelText('Transformasi · filter, clean, Berhasil, 17 baris')).toBeInTheDocument()
    expect(screen.getByLabelText('Validasi, pos, Gagal, 2 baris')).toBeInTheDocument()
    expect(screen.getByLabelText('Keluaran, hasil, Dilewati')).toBeInTheDocument()
    expect(screen.getByRole('toolbar', { name: 'Kontrol kanvas' })).toBeInTheDocument()
    expect(screen.getByText('spec v3')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Eksekusi terakhir v3: 1 output dilewati' })).toHaveAttribute('href', '#/rkap/runs')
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
    expect(screen.getByText('belum ada spec')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Validasi/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Jalankan/ })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Co-pilot/ })).toBeNull()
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

  it('a rejected last run is a toolbar chip whose popover explains it and links to approvals', async () => {
    const { user } = setup(job({ last_run_error: { at: '2026-11-30T10:00:00Z', text: 'gate after_spec belum disetujui' } }))
    await user.click(await screen.findByRole('button', { name: /Eksekusi terakhir ditolak moyung/ }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Eksekusi terakhir ditolak moyung')
    expect(alert).toHaveTextContent('gate after_spec belum disetujui')
    expect(within(alert).getByRole('link', { name: 'Buka Persetujuan' })).toHaveAttribute('href', '#/rkap/approvals')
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

  it('a blocking run gate turns Run into a link to approvals', async () => {
    const { user, calls } = setup(job(), [runGate])
    await screen.findByLabelText(/rkap/)
    await user.click(screen.getByRole('button', { name: /Jalankan v3/ }))
    expect(location.hash).toBe('#/rkap/approvals')
    fireEvent.keyDown(document.body, { key: 'r' })
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('Run is disabled while running', async () => {
    setup(job({ running: true }))
    expect(await screen.findByRole('button', { name: /Berjalan/ })).toBeDisabled()
  })

  it('run request banner: run and decline', async () => {
    const { user, calls } = setup(job({ run_requests: [{ reason: 'spec v3 siap', spec_version: 3 }] }), [], routes({ extra: [
      { method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } }, { method: 'DELETE', path: '/api/jobs/rkap/run-requests' },
    ] }))
    const banner = await screen.findByRole('region', { name: 'Permintaan eksekusi' })
    expect(within(banner).getByText('Agent meminta eksekusi v3')).toBeInTheDocument()
    await user.click(within(banner).getByRole('button', { name: 'Jalankan' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/runs'))).toBe(true))
    await user.click(within(banner).getByRole('button', { name: 'Tolak' }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Tolak' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true))
  })

  it('run request banner from the watch folder is held by gates', async () => {
    setup(job({ run_requests: [{ reason: 'a', by: 'watch' }, { reason: 'b', by: 'watch' }] }), [runGate])
    const banner = await screen.findByRole('region', { name: 'Permintaan eksekusi' })
    expect(within(banner).getByText('Folder pantauan meminta eksekusi')).toBeInTheDocument()
    expect(within(banner).getByRole('button', { name: 'Jalankan' })).toBeDisabled()
    expect(within(banner).getByRole('button', { name: 'Tolak semua (2)' })).toBeInTheDocument()
  })
})

describe('FlowPage inspector', () => {
  it('without selection shows the pipeline summary', async () => {
    setup(job(), [runGate])
    await screen.findByLabelText(/rkap/)
    expect(screen.getByRole('tab', { name: 'Detail' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText('Pilih node')).toBeInTheDocument()
    const fact = (l: string) => screen.getByText(l, { selector: 'dt' }).nextElementSibling?.textContent
    expect(fact('Node')).toBe('4')
    expect(fact('Persetujuan tertunda')).toBe('1')
    expect(fact('Gagal / dilewati')).toBe('2')
    expect(fact('Jenis')).toMatch(/1 sumber/)
    // The outcome of the last run lives in the toolbar once; the panel does not say it again.
    expect(screen.queryByText('eksekusi terakhir')).toBeNull()
    expect(await screen.findByLabelText('Hasil eksekusi')).toBeInTheDocument()
  })

  it('zero counts are not listed: no "gagal" or "persetujuan tertunda" row when there is nothing', async () => {
    setup(job(), [], routes({ extra: [{ path: '/api/jobs/rkap/runs/last', body: { report: { ...REPORT, status: 'ok', blocked: {}, checks: [{ ...REPORT.checks[0], passed: true, bad_rows: 0 }] }, text: '' } }] }))
    await screen.findByLabelText(/rkap/)
    await waitFor(() => expect(screen.getByLabelText('Ringkasan pipeline')).toBeInTheDocument())
    expect(screen.queryByText('Persetujuan tertunda')).toBeNull()
    expect(screen.queryByText('Gagal / dilewati')).toBeNull()
  })

  it('"Persetujuan tertunda" counts what the Persetujuan tab badge counts: gates, questions and run requests', async () => {
    const gate: Gate = { checkpoint: 'before_load', mode: 'required', blocking: true, reason: '', ref: 'v3', blocks: 'load', approval: null }
    setup(job({ pending: [{ id: 'q1', kind: 'confirm', question: 'Lanjut?', options: [], ref: null }] }), [gate])
    await screen.findByLabelText(/rkap/)
    expect((await screen.findByText('Persetujuan tertunda', { selector: 'dt' })).nextElementSibling?.textContent).toBe('2')
  })

  it('run history lists version, time, duration and status', async () => {
    setup()
    await screen.findByLabelText(/rkap/)
    const row = within(screen.getByRole('list', { name: 'Riwayat eksekusi terakhir' })).getAllByRole('listitem')[0]
    expect(within(row).getByText('v3')).toBeInTheDocument()
    expect(within(row).getByText(/^1,5/)).toBeInTheDocument()
    expect(within(row).getByText('Berhasil')).toBeInTheDocument()
    expect(row.textContent).toMatch(/\d{2}/)
  })

  it('clicking a step shows run stats, schema and an editable form that saves through PATCH spec', async () => {
    const { user, calls, reload } = setup(job(), [], routes({ extra: [{ method: 'PATCH', path: '/api/jobs/rkap/spec', body: { text: 'saved v4\nmore' } }] }))
    fireEvent.click(await screen.findByLabelText(/clean/))
    expect(await screen.findByText('Transformasi · filter')).toBeInTheDocument()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Detail', 'Co-pilot'])
    expect(screen.getByText('dua baris dibuang')).toBeInTheDocument()
    expect(screen.getAllByText('0,12 s').length).toBeGreaterThan(0)
    expect(screen.getByRole('cell', { name: 'nilai' })).toBeInTheDocument()
    const where = screen.getByLabelText('where *')
    await user.clear(where)
    await user.type(where, 'nilai >= 0')
    await user.click(screen.getByRole('button', { name: 'Simpan versi baru' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      patch: { steps: [{ id: 'clean', node: 'filter', inputs: ['rkap'], config: { where: 'nilai >= 0' } }] }, note: 'ubah filter clean dari inspector',
    })
  })

  it('a rejected PATCH shows the server message in the form', async () => {
    const { user } = setup(job(), [], routes({ extra: [{ method: 'PATCH', path: '/api/jobs/rkap/spec', status: 400, body: { detail: 'kolom nilai2 tidak ada' } }] }))
    fireEvent.click(await screen.findByLabelText(/clean/))
    await user.type(await screen.findByLabelText('where *'), '2')
    await user.click(screen.getByRole('button', { name: 'Simpan versi baru' }))
    expect(await screen.findByText('kolom nilai2 tidak ada')).toBeInTheDocument()
  })

  it('unsaved config edits survive a tab switch and ask before switching node', async () => {
    const { user } = setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    await user.type(await screen.findByLabelText('where *'), '9')
    await user.click(screen.getByRole('tab', { name: 'Co-pilot' }))
    await user.click(screen.getByRole('tab', { name: 'Detail' }))
    expect(screen.getByLabelText('where *')).toHaveValue('nilai > 09')

    fireEvent.click(screen.getByLabelText(/pos/))
    const dlg = await screen.findByRole('alertdialog', { name: 'Buang perubahan konfigurasi?' })
    await user.click(within(dlg).getByRole('button', { name: 'Batal' }))
    expect(screen.getByText('Transformasi · filter')).toBeInTheDocument()
    expect(screen.getByLabelText('where *')).toHaveValue('nilai > 09')

    fireEvent.click(screen.getByLabelText(/pos/))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Buang perubahan' }))
    expect(await screen.findByText('2 baris negatif')).toBeInTheDocument()
  })

  it('clicking a failed check shows its message; a blocked output shows what holds it', async () => {
    setup()
    fireEvent.click(await screen.findByLabelText(/pos/))
    expect(await screen.findByText('2 baris negatif')).toBeInTheDocument()
    expect(screen.getByText(/"kind": "range"/)).toBeInTheDocument()
    expect(await screen.findByText('gagal, 2 baris')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(/Keluaran, hasil/))
    expect(await screen.findByText('dilewati karena pos')).toBeInTheDocument()
  })
})

describe('FlowPage co-pilot', () => {
  it('shows the intro when the chat is empty', async () => {
    const { user } = setup()
    await user.click(screen.getByRole('tab', { name: 'Co-pilot' }))
    expect(await screen.findByRole('heading', { name: 'Co-pilot' })).toBeInTheDocument()
    expect(screen.getByText('Tidak menjalankan pipeline: Anda yang menekan Jalankan')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Jelaskan pipeline ini' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kirim' })).toBeDisabled()
  })

  it('sending posts the message, then shows the markdown reply, trace and stop notices', async () => {
    const r = routes({ extra: [{ method: 'POST', path: '/api/jobs/rkap/chat', body: { reply: 'ok', stopped: 'request_run', trace: [], run_request: null, tokens: 1500 } }] })
    const { user, calls, reload } = setup(job(), [], r)
    await user.click(screen.getByRole('tab', { name: 'Co-pilot' }))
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
    expect(screen.getByRole('listitem')).toHaveTextContent('langkah satu')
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
    await user.click(screen.getByRole('tab', { name: 'Co-pilot' }))
    const box = await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' })
    await user.type(box, 'halo')
    await user.click(screen.getByRole('button', { name: 'Kirim' }))
    await waitFor(() => expect(sink).toHaveBeenCalledWith({ text: 'model tidak tersedia', error: true }))
    expect(box).toBeEnabled()
  })

  it('Shift+Enter adds a newline instead of sending', async () => {
    const { user, calls } = setup()
    await user.click(screen.getByRole('tab', { name: 'Co-pilot' }))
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
    expect(within(clean).getByText('-2')).toBeInTheDocument()
    expect(within(clean).queryByText('2 kolom')).toBeNull()
    expect(within(clean).queryByText(/10,5%/)).toBeNull()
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
    fireEvent.click(screen.getByRole('button', { name: 'Batalkan pilihan node' }))
    await waitFor(() => expect(screen.getByLabelText(/Keluaran, hasil/)).not.toHaveClass('st-dim'))
  })

  it('a node staged by Eksekusi (Buka node) opens selected, with no fix offered', async () => {
    sessionStorage.setItem('mf-suggestion', JSON.stringify({ job: 'rkap', nodeId: 'step:clean' }))
    setup()
    expect(await screen.findByLabelText('Transformasi · filter, clean, Berhasil, 17 baris')).toHaveClass('sel')
    expect(screen.queryByRole('button', { name: /Terapkan/ })).toBeNull()
  })

  it('selection tags upstream and downstream nodes in words, not only colour', async () => {
    setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    await waitFor(() => expect(within(screen.getByLabelText('Sumber · csv, rkap, Berhasil, 19 baris')).getByText('hulu')).toBeInTheDocument())
    expect(within(screen.getByLabelText('Validasi, pos, Gagal, 2 baris')).getByText('hilir')).toBeInTheDocument()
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
  it('one page per node: profile derives retention and column types from the run, schema says so when the run has none', async () => {
    setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    expect(await screen.findByText('dipertahankan')).toBeInTheDocument()
    expect(screen.getByText('89.5%')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Pemeriksaan pada tabel ini' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: 'nilai' })).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Sumber · csv, rkap, Berhasil, 19 baris'))
    expect(await screen.findByText('Eksekusi terakhir tidak melaporkan skema untuk node ini.')).toBeInTheDocument()
  })

  it('what the node no longer shows is in Detail: columns, share dropped, duration', async () => {
    setup()
    fireEvent.click(await screen.findByLabelText(/Validasi, pos/))
    const list = await screen.findByLabelText('Hasil eksekusi node')
    expect(within(list).getByText('Baris bermasalah')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(/clean/))
    expect(await screen.findByText('Dibuang', { selector: 'dt' })).toBeInTheDocument()
    expect(screen.getByText(/10,5%/)).toBeInTheDocument()
  })

  it('long schemas are cut to 8 columns until asked for', async () => {
    const cols = Array.from({ length: 12 }, (_, i) => `c${i} VARCHAR`)
    const rep = { ...REPORT, nodes: REPORT.nodes.map((n) => (n.id === 'clean' ? { ...n, schema_out: cols } : n)) }
    const { user } = setup(job(), [], routes({ extra: [{ path: '/api/jobs/rkap/runs/last', body: { report: rep, text: '' } }] }))
    fireEvent.click(await screen.findByLabelText(/clean/))
    expect(await screen.findByRole('cell', { name: 'c7' })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: 'c8' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Tampilkan semua 12 kolom' }))
    expect(screen.getByRole('cell', { name: 'c11' })).toBeInTheDocument()
  })

  it('without a selection the page shows the overview and the pipeline run, not made-up numbers', async () => {
    setup()
    await screen.findByLabelText(/rkap/)
    expect(screen.getByText('Pilih node')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Eksekusi' })).toBeInTheDocument()
    expect(screen.queryByText('Konfigurasi')).toBeNull()
  })

  it('the node toolbar opens the matching section and seeds the co-pilot', async () => {
    const { user } = setup()
    fireEvent.click(await screen.findByLabelText(/clean/))
    const bar = await screen.findByRole('toolbar', { name: 'Aksi clean' })
    const run = document.querySelector('details[data-section="run"]') as HTMLDetailsElement
    expect(run.open).toBe(false)
    await user.click(within(bar).getByRole('button', { name: 'Eksekusi terakhir' }))
    expect(run.open).toBe(true)
    await user.click(within(bar).getByRole('button', { name: 'Tanya co-pilot' }))
    expect(screen.getByRole('tab', { name: 'Co-pilot' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' })).toHaveValue('Tentang node "clean": ')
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
  const stage = (notice: object, nodeId: string) => sessionStorage.setItem('mf-suggestion', JSON.stringify({ job: 'rkap', nodeId, notice }))
  const READ = { code: 'source_rows_unread', where: 'sources.rkap', node: 'rkap', text: 't', params: { unread_rows: 243, blank_gap: 2 }, suggestion: { action: 'set_region_end', params: { end: 'until_blank_rows(3)' } } }
  const TOTAL = { code: 'output_total_label', where: 'outputs.hasil', node: 'hasil', text: 't', params: { rows: 70, column: 'unit' }, suggestion: { action: 'add_drop_rows', params: { column: 'unit', drop_regex: '(?i)^total' } } }
  const withSpec = (extra: Route[] = []) => routes({ extra: [{ path: '/api/jobs/rkap/spec', body: SPEC_WITH }, ...extra] })

  afterEach(() => sessionStorage.clear())

  it('opens on the node the warning is about, with the change prefilled and nothing saved yet', async () => {
    stage(READ, 'src:rkap')
    const { calls } = setup(job(), [], withSpec())
    const card = await screen.findByRole('region', { name: 'Saran dari peringatan' })
    expect(within(card).getByText('243 baris di bawah tabel tidak terbaca')).toBeInTheDocument()
    expect(JSON.parse(within(card).getByLabelText('Perubahan yang diusulkan').textContent!)).toEqual({ sources: { rkap: { region: { end: 'until_blank_rows(3)' } } } })
    expect(within(card).getByRole('button', { name: 'Tambah until_blank_rows(3)' })).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'PATCH')).toBe(false)
    expect(sessionStorage.getItem('mf-suggestion')).toBeNull()
  })

  it('applying sends one patch that keeps the rest of the source, then reloads', async () => {
    stage(READ, 'src:rkap')
    const { user, calls, reload } = setup(job(), [], withSpec([{ method: 'PATCH', path: '/api/jobs/rkap/spec', body: { text: 'saved v4' } }]))
    await user.click(await screen.findByRole('button', { name: 'Tambah until_blank_rows(3)' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({
      patch: { sources: { rkap: { file_role: 'rkap', region: { header_rows: 1, end: 'until_blank_rows(3)' } } } },
      note: 'until_blank_rows(3) pada sumber rkap: baca baris di bawah celah kosong',
    })
  })

  it('the total-label fix adds a drop_rows step before the output and rewires only that output', async () => {
    stage(TOTAL, 'out:hasil')
    const { user, calls } = setup(job(), [], withSpec([{ method: 'PATCH', path: '/api/jobs/rkap/spec', body: { text: 'saved v4' } }]))
    await user.click(await screen.findByRole('button', { name: 'Tambah langkah drop_rows (drop_regex)' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toMatchObject({
      patch: {
        steps: [{ id: 'tanpa_total', node: 'drop_rows', inputs: ['clean'], config: { column: 'unit', drop_regex: '(?i)^total' } }],
        outputs: { hasil: { input: 'tanpa_total', format: 'csv' } },
      },
    })
  })

  it('dismissing removes the card; a fix for another job or none at all shows no card', async () => {
    stage(READ, 'src:rkap')
    const { user } = setup(job(), [], withSpec())
    await user.click(await screen.findByRole('button', { name: 'Abaikan' }))
    expect(screen.queryByRole('region', { name: 'Saran dari peringatan' })).toBeNull()
  })

  it('says so when the node is gone from the spec', async () => {
    stage({ ...READ, node: 'hilang' }, 'src:rkap')
    setup(job(), [], withSpec())
    expect(await screen.findByRole('alert')).toHaveTextContent('Sumber "hilang" tidak ada di spec sekarang.')
    expect(screen.getByRole('button', { name: 'Tambah until_blank_rows(3)' })).toBeDisabled()
  })
})
