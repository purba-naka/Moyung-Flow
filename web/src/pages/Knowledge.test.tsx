import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Job, Knowledge } from '../api'
import { ConfirmHost } from '../components/confirm'
import { TooltipProvider } from '../components/ui/tooltip'
import { mockFetch, type Route } from '../test/fetchMock'
import { KnowledgePage } from './Knowledge'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 3, pending: [], approvals: {}, policy: { checkpoints: {} }, runs: [], run_requests: [],
  running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})

const K: Knowledge = {
  brief: 'Data RKAP pupuk',
  glossary: { Amoniak: 'bahan baku urea', NPK: 'pupuk majemuk' },
  rules: ['baris berlabel Total selalu subtotal'],
  target_schema: null,
  examples: [{ title: 'contoh unpivot', spec: '{"steps": []}' }],
  qa_log: [{ question: 'Arti X?', answer: 'volume', ref: 'v2' }],
}

function setup(k: Knowledge = K, extra: Route[] = [], j = job()) {
  const routes: Route[] = [{ path: '/api/jobs/rkap/knowledge', body: k }, { method: 'PATCH', path: '/api/jobs/rkap/knowledge', body: k }, ...extra]
  const mock = mockFetch(routes)
  const user = userEvent.setup()
  render(<TooltipProvider><KnowledgePage job={j} gates={[]} reload={vi.fn()} /><ConfirmHost /></TooltipProvider>)
  return { user, ...mock, routes }
}

const patches = (calls: { method: string; body: unknown }[]) => calls.filter((c) => c.method === 'PATCH').map((c) => c.body)

describe('KnowledgePage', () => {
  it('loads, then shows groups with counts and the glossary editor', async () => {
    setup()
    expect(screen.getByRole('status')).toHaveTextContent('Memuat')
    const glossary = await screen.findByRole('button', { name: /Istilah bisnis/ })
    expect(glossary).toHaveAttribute('aria-current', 'true')
    expect(within(glossary).getByText('2')).toBeInTheDocument()
    expect(within(screen.getByRole('button', { name: /Schema target/ })).getByText('0')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'istilah Amoniak' })).toHaveValue('Amoniak')
    expect(screen.getByRole('textbox', { name: 'arti NPK' })).toHaveValue('pupuk majemuk')
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled()
  })

  it('error state with retry', async () => {
    mockFetch([{ path: '/api/jobs/rkap/knowledge', status: 500, body: { detail: 'knowledge rusak' } }])
    render(<TooltipProvider><KnowledgePage job={job()} gates={[]} reload={vi.fn()} /></TooltipProvider>)
    expect(await screen.findByRole('alert')).toHaveTextContent('knowledge rusak')
  })

  it('saving the glossary sends only the glossary', async () => {
    const { user, calls } = setup()
    const v = await screen.findByRole('textbox', { name: 'arti NPK' })
    await user.clear(v)
    await user.type(v, 'NPK 15-15-15')
    expect(screen.getByRole('status')).toHaveTextContent('Belum disimpan · 1 perubahan')
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(patches(calls)).toEqual([{ glossary: { Amoniak: 'bahan baku urea', NPK: 'NPK 15-15-15' } }]))
  })

  it('adding, filtering, duplicate warning, deleting and reverting glossary rows', async () => {
    const { user, calls } = setup()
    await screen.findByRole('textbox', { name: 'istilah Amoniak' })
    await user.click(screen.getByRole('button', { name: 'Tambah istilah' }))
    await user.type(screen.getByRole('textbox', { name: 'istilah' }), 'NPK')
    expect(screen.getAllByText('nama ganda; yang terakhir dipakai')).toHaveLength(2)
    await user.click(screen.getAllByRole('button', { name: 'hapus NPK' })[1])
    await user.type(screen.getByRole('textbox', { name: 'Cari' }), 'zzz')
    expect(screen.getByText('Tidak ada yang cocok dengan "zzz".')).toBeInTheDocument()
    await user.clear(screen.getByRole('textbox', { name: 'Cari' }))
    await user.click(screen.getByRole('button', { name: 'hapus Amoniak' }))
    await user.click(screen.getByRole('button', { name: 'Batalkan' }))
    expect(screen.getByRole('textbox', { name: 'istilah Amoniak' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled()
    expect(patches(calls)).toEqual([])
  })

  it('a deleted row can be restored with Urungkan', async () => {
    const { user } = setup()
    await screen.findByRole('textbox', { name: 'istilah Amoniak' })
    expect(screen.getByRole('heading', { level: 1, name: 'Istilah bisnis' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'hapus Amoniak' }))
    expect(screen.queryByRole('textbox', { name: 'istilah Amoniak' })).toBeNull()
    expect(screen.getByText(/istilah "Amoniak" dihapus/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Urungkan' }))
    expect(screen.getByRole('textbox', { name: 'istilah Amoniak' })).toHaveValue('Amoniak')
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled()
  })

  it('Ctrl+S saves a dirty editor', async () => {
    const { user, calls } = setup()
    const v = await screen.findByRole('textbox', { name: 'arti Amoniak' })
    await user.type(v, '!')
    await user.keyboard('{Control>}s{/Control}')
    await waitFor(() => expect(patches(calls)).toHaveLength(1))
  })

  it('rules: add, edit, trim empties and save only rules', async () => {
    const { user, calls } = setup()
    await user.click(await screen.findByRole('button', { name: /Aturan/ }))
    await user.click(screen.getByRole('button', { name: 'Tambah aturan' }))
    await user.type(screen.getByRole('textbox', { name: 'aturan 2' }), '  kolom unit wajib  ')
    await user.click(screen.getByRole('button', { name: 'Tambah aturan' }))
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(patches(calls)).toEqual([{ rules: ['baris berlabel Total selalu subtotal', 'kolom unit wajib'] }]))
  })

  it('rules: delete the last rule shows the empty state', async () => {
    const { user } = setup()
    await user.click(await screen.findByRole('button', { name: /Aturan/ }))
    await user.click(screen.getByRole('button', { name: 'hapus aturan 1' }))
    expect(screen.getByText('Belum ada aturan.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tambah aturan pertama' }))
    expect(screen.getByRole('textbox', { name: 'aturan 1' })).toBeInTheDocument()
  })

  it('brief: edit and save only brief', async () => {
    const { user, calls } = setup()
    await user.click(await screen.findByRole('button', { name: /Ringkasan job/ }))
    const t = screen.getByRole('textbox', { name: 'Ringkasan job' })
    await user.type(t, ' 2026')
    expect(screen.getByText('20 karakter')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(patches(calls)).toEqual([{ brief: 'Data RKAP pupuk 2026' }]))
  })

  it('target schema: first column from the empty state, and removing all saves null', async () => {
    const { user, calls } = setup({ ...K, target_schema: { unit: 'VARCHAR' } })
    await user.click(await screen.findByRole('button', { name: /Schema target/ }))
    await user.click(screen.getByRole('button', { name: 'hapus unit' }))
    expect(screen.getByText('Belum ada kolom.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(patches(calls)).toEqual([{ target_schema: null }]))
    await user.click(screen.getByRole('button', { name: 'Tambah kolom pertama' }))
    expect(screen.getByRole('textbox', { name: 'kolom' })).toBeInTheDocument()
  })

  it('switching group with unsaved changes asks first', async () => {
    const { user } = setup()
    await user.type(await screen.findByRole('textbox', { name: 'arti NPK' }), 'x')
    await user.click(screen.getByRole('button', { name: /Aturan/ }))
    const dlg = await screen.findByRole('alertdialog', { name: 'Buang perubahan yang belum disimpan?' })
    await user.click(within(dlg).getByRole('button', { name: 'Batal' }))
    expect(screen.getByRole('textbox', { name: 'arti NPK' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /Aturan/ }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Buang dan pindah' }))
    expect(await screen.findByRole('textbox', { name: 'aturan 1' })).toBeInTheDocument()
  })

  it.each([
    ['Contoh spec', 'contoh unpivot'],
    ['Jawaban Anda', 'Arti X?'],
  ])('%s is read-only and lists %s', async (group, text) => {
    const { user } = setup()
    await user.click(await screen.findByRole('button', { name: new RegExp(group) }))
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByText('Hanya dibaca. Dicatat oleh library.')).toBeInTheDocument()
  })

  it('read-only groups show their empty text', async () => {
    const { user } = setup({ ...K, examples: [], qa_log: [] })
    await user.click(await screen.findByRole('button', { name: /Jawaban Anda/ }))
    expect(screen.getByText(/Belum ada jawaban/)).toBeInTheDocument()
  })

  it('a failed save keeps the editor dirty', async () => {
    const { user, routes } = setup()
    routes[1] = { method: 'PATCH', path: '/api/jobs/rkap/knowledge', status: 400, body: { detail: 'glossary invalid' } }
    await user.type(await screen.findByRole('textbox', { name: 'arti NPK' }), 'x')
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Belum disimpan'))
  })

  it('lookup sends the query and renders grouped, highlighted results', async () => {
    const { user, calls } = setup(K, [{ method: 'POST', path: '/api/jobs/rkap/tools/lookup_knowledge', body: { text: 'glossary:\n  - Amoniak = bahan baku urea\nrules:\n  - pakai amoniak cair' } }])
    await screen.findByRole('textbox', { name: 'istilah Amoniak' })
    const cari = screen.getByRole('button', { name: 'Cari' })
    expect(cari).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: 'Kueri' }), 'amoniak')
    await user.click(cari)
    expect(await screen.findByText('2 hasil diterima agent')).toBeInTheDocument()
    expect(calls.find((c) => c.url.endsWith('lookup_knowledge'))!.body).toEqual({ query: 'amoniak' })
    expect(screen.getAllByText('glossary')).toHaveLength(3)
    expect(screen.getAllByText(/amoniak/i, { selector: 'mark' })).toHaveLength(2)
  })

  it('lookup with no match explains it; example chips run a query', async () => {
    const { user, calls } = setup(K, [{ method: 'POST', path: '/api/jobs/rkap/tools/lookup_knowledge', body: { text: '' } }])
    await screen.findByRole('textbox', { name: 'istilah Amoniak' })
    await user.click(screen.getByRole('button', { name: 'amoniak npk' }))
    expect(await screen.findByText('Tidak ada yang cocok.')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Kueri' })).toHaveValue('amoniak npk')
    await user.click(screen.getByRole('button', { name: 'baris' }))
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith('lookup_knowledge')).map((c) => c.body)).toEqual([{ query: 'amoniak npk' }, { query: 'baris' }]))
  })

  it('lookup shows a tool error text and plain lines without a section', async () => {
    const { user } = setup(K, [{ method: 'POST', path: '/api/jobs/rkap/tools/lookup_knowledge', body: { error: 'baris lepas' } }])
    await screen.findByRole('textbox', { name: 'istilah Amoniak' })
    await user.type(screen.getByRole('textbox', { name: 'Kueri' }), 'x{Enter}')
    expect(await screen.findByText('baris lepas')).toBeInTheDocument()
  })

  it('open questions link to Persetujuan', async () => {
    setup(K, [], job({ pending: [{ id: 'q1', kind: 'clarify', question: 'Arti kolom Z?', options: [], ref: null }] }))
    expect(await screen.findByText('Arti kolom Z?')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Jawab di Persetujuan' })).toHaveAttribute('href', '#/rkap/approvals')
  })
})
