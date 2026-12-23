import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { DataQuestion, Job, Knowledge, KnowledgeNotes } from '../api'
import { mockFetch, type Route } from '../test/fetchMock'
import { KnowledgePage } from './Knowledge'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 3, pending: [], approvals: {}, policy: { checkpoints: {} }, runs: [], run_requests: [],
  running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})
const K: Knowledge = {
  brief: 'Data RKAP pupuk', glossary: { Amoniak: 'bahan baku urea', NPK: 'pupuk majemuk' }, rules: ['baris Total adalah subtotal'], target_schema: null, examples: [],
  qa_log: [{ question: 'Arti X?', answer: 'volume', ref: 'v2' }, { question: 'Pakai F2?', answer: 'yes', ref: null }],
}
const EMPTY: Knowledge = { brief: '', glossary: {}, rules: [], target_schema: null, examples: [], qa_log: [] }
const NOTES: KnowledgeNotes = { text: '[Project knowledge]\nRules:\n- baris Total adalah subtotal', used: 300, limit: 6000, left_out: {} }
const ASK: DataQuestion[] = [
  { key: 'kode:PKG', kind: 'code', term: 'PKG', column: 'Pabrik', file: 'a.csv', rows: 1200 },
  { key: 'kolom:Unit', kind: 'vague', term: 'Unit', column: 'Unit', file: 'a.csv', seen: ['Medan', 'Jakarta'] },
  { key: 'nilai:Qty:0', kind: 'sign', rule: 'Qty 0 berarti', sign: '0', column: 'Qty', file: 'a.csv' },
  { key: 'kode:PIM', kind: 'code', term: 'PIM', column: 'Pabrik', file: 'a.csv', rows: 3 },
]

function setup(k: Knowledge = K, over: { questions?: DataQuestion[]; notes?: KnowledgeNotes; job?: Job; extra?: Route[] } = {}) {
  const routes: Route[] = [
    ...(over.extra ?? []),
    { path: '/api/jobs/rkap/knowledge', body: k }, { method: 'PATCH', path: '/api/jobs/rkap/knowledge', body: k },
    { path: '/api/jobs/rkap/knowledge/notes', body: over.notes ?? NOTES }, { path: '/api/jobs/rkap/knowledge/questions', body: over.questions ?? [] },
  ]
  const mock = mockFetch(routes)
  const user = userEvent.setup()
  render(<KnowledgePage job={over.job ?? job()} gates={[]} reload={vi.fn()} />)
  return { user, routes, ...mock }
}
const patches = (calls: { method: string; body: unknown }[]) => calls.filter((c) => c.method === 'PATCH').map((c) => c.body)
const box = (name: string) => screen.getByRole('textbox', { name })

describe('Pengetahuan', () => {
  it('shows everything on one page, with answers newest first', async () => {
    setup()
    expect(await screen.findByRole('textbox', { name: 'Tentang proyek' })).toHaveValue('Data RKAP pupuk')
    expect(box('Istilah Amoniak')).toHaveValue('Amoniak')
    expect(box('Arti NPK')).toHaveValue('pupuk majemuk')
    expect(box('Aturan 1')).toHaveValue('baris Total adalah subtotal')
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull()
    const side = screen.getByRole('complementary', { name: 'Yang diketahui Co-pilot' })
    expect(within(side).getAllByRole('definition').map((d) => d.textContent)).toEqual(['Ya', 'volume'])
    expect(await within(side).findByText('Terpakai 5% dari ruang yang tersedia.')).toBeInTheDocument()
    expect(within(side).getByText(/\[Project knowledge\]/)).toBeInTheDocument()
  })

  it('error state with retry', async () => {
    setup(K, { extra: [{ path: '/api/jobs/rkap/knowledge', status: 500, body: { detail: 'knowledge rusak' } }] })
    expect(await screen.findByRole('alert')).toHaveTextContent('knowledge rusak')
  })

  it('a change saves when the field is left, only its own part, and can be undone', async () => {
    const { user, calls } = setup()
    await screen.findByRole('textbox', { name: 'Arti NPK' })
    await user.clear(box('Arti NPK'))
    await user.type(box('Arti NPK'), 'NPK 15-15-15')
    expect(patches(calls)).toEqual([])
    await user.click(box('Tentang proyek'))
    await waitFor(() => expect(patches(calls)).toEqual([{ glossary: { Amoniak: 'bahan baku urea', NPK: 'NPK 15-15-15' } }]))
    await user.click(await screen.findByRole('button', { name: 'Urungkan' }))
    await waitFor(() => expect(patches(calls).at(-1)).toEqual({ glossary: K.glossary }))
    expect(box('Arti NPK')).toHaveValue('pupuk majemuk')
  })

  it('Tab out of the text saves, although the delete button is next', async () => {
    const { user, calls } = setup()
    await user.type(await screen.findByRole('textbox', { name: 'Aturan 1' }), '!')
    await user.tab()
    expect(screen.getByRole('button', { name: /^Hapus aturan/ })).toHaveFocus()
    await waitFor(() => expect(patches(calls)).toEqual([{ rules: ['baris Total adalah subtotal!'] }]))
  })

  it('leaving a field unchanged saves nothing', async () => {
    const { user, calls } = setup()
    await user.click(await screen.findByRole('textbox', { name: 'Tentang proyek' }))
    await user.click(box('Aturan 1'))
    await user.tab()
    expect(patches(calls)).toEqual([])
  })

  it('a term without its meaning stays, says so, and is saved once complete', async () => {
    const { user, calls } = setup(EMPTY)
    await user.click(await screen.findByRole('button', { name: 'Tambah istilah' }))
    expect(box('Istilah baru')).toHaveFocus()
    await user.keyboard('omzet')
    await user.click(box('Tentang proyek'))
    expect(screen.getByRole('alert')).toHaveTextContent('Artinya belum diisi. Belum disimpan.')
    expect(patches(calls)).toEqual([])
    await user.type(box('Arti omzet'), 'Qty x Harga{Enter}')
    await waitFor(() => expect(patches(calls)).toEqual([{ glossary: { omzet: 'Qty x Harga' } }]))
    expect(box('Istilah baru')).toHaveFocus()
  })

  it('saving one row keeps another that is half written', async () => {
    const { user, calls } = setup()
    await user.click(await screen.findByRole('button', { name: 'Tambah istilah' }))
    await user.keyboard('ZA')
    await user.type(box('Arti Amoniak'), '!')
    await user.click(box('Tentang proyek'))
    await waitFor(() => expect(patches(calls)).toEqual([{ glossary: { Amoniak: 'bahan baku urea!', NPK: 'pupuk majemuk' } }]))
    expect(box('Istilah ZA')).toHaveValue('ZA')
  })

  it('a double term is refused with the reason', async () => {
    const { user, calls } = setup()
    await user.click(await screen.findByRole('button', { name: 'Tambah istilah' }))
    await user.keyboard('npk{Enter}lain')
    await user.click(box('Tentang proyek'))
    expect(screen.getByRole('alert')).toHaveTextContent('“npk” sudah ada. Belum disimpan.')
    expect(patches(calls)).toEqual([])
    await user.type(box('Arti Amoniak'), '!')
    await user.click(box('Tentang proyek'))
    await waitFor(() => expect(patches(calls)).toEqual([{ glossary: { Amoniak: 'bahan baku urea!', NPK: 'pupuk majemuk' } }]))
  })

  it('a saved term that is being changed into something incomplete keeps its saved version', async () => {
    const { user, calls } = setup()
    await user.clear(await screen.findByRole('textbox', { name: 'Arti NPK' }))
    await user.type(box('Arti Amoniak'), '!')
    await user.click(box('Tentang proyek'))
    await waitFor(() => expect(patches(calls)).toEqual([{ glossary: { Amoniak: 'bahan baku urea!', NPK: 'pupuk majemuk' } }]))
    expect(screen.getByRole('alert')).toHaveTextContent('Artinya belum diisi.')
  })

  it('removing and undoing a rule', async () => {
    const { user, calls } = setup()
    await user.click(await screen.findByRole('button', { name: 'Hapus aturan baris Total adalah subtotal' }))
    await waitFor(() => expect(patches(calls)).toEqual([{ rules: [] }]))
    expect(await screen.findByText('Aturan dihapus')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Urungkan' }))
    expect(box('Aturan 1')).toHaveValue('baris Total adalah subtotal')
  })

  it('expected columns are chosen by plain type; removing the last saves null', async () => {
    const { user, calls } = setup({ ...K, target_schema: { Unit: 'VARCHAR' } })
    await user.selectOptions(await screen.findByLabelText('Jenis isi Unit'), 'Angka')
    await user.click(box('Tentang proyek'))
    await waitFor(() => expect(patches(calls)).toEqual([{ target_schema: { Unit: 'DOUBLE' } }]))
    await user.click(screen.getByRole('button', { name: 'Hapus kolom Unit' }))
    await waitFor(() => expect(patches(calls).at(-1)).toEqual({ target_schema: null }))
  })

  it('a failed save keeps the text and can be tried again', async () => {
    const { user, routes, calls } = setup()
    const at = routes.findIndex((r) => r.method === 'PATCH')
    const good = routes[at]
    routes[at] = { ...good, status: 500, body: { detail: 'disk penuh' } }
    await user.type(await screen.findByRole('textbox', { name: 'Tentang proyek' }), ' 2026')
    await user.tab()
    expect(await screen.findByRole('alert')).toHaveTextContent('Belum tersimpan: disk penuh')
    expect(box('Tentang proyek')).toHaveValue('Data RKAP pupuk 2026')
    routes[at] = good
    await user.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(await screen.findByText('Tersimpan')).toBeInTheDocument()
    expect(patches(calls)).toEqual([{ brief: 'Data RKAP pupuk 2026' }, { brief: 'Data RKAP pupuk 2026' }])
  })
})

describe('questions from the data', () => {
  it('an answer becomes a term or a rule, and the next question moves up', async () => {
    const { user, calls } = setup(EMPTY, { questions: ASK })
    expect(await screen.findByRole('textbox', { name: 'PKG itu apa?' })).toHaveAccessibleDescription('Ada di 1.200 baris kolom Pabrik, a.csv')
    expect(screen.queryByRole('textbox', { name: 'PIM itu apa?' })).toBeNull()
    expect(screen.getByText('1 pertanyaan lagi setelah ini.')).toBeInTheDocument()
    await user.type(box('PKG itu apa?'), 'Petrokimia Gresik{Enter}')
    await waitFor(() => expect(patches(calls)).toEqual([{ glossary: { PKG: 'Petrokimia Gresik' } }]))
    expect(box('Arti PKG')).toHaveValue('Petrokimia Gresik')
    expect(box('PIM itu apa?')).toBeInTheDocument()
    await user.type(box('Apa artinya kalau Qty bernilai 0?'), 'retur')
    await user.click(screen.getByRole('button', { name: 'Simpan' }))
    await waitFor(() => expect(patches(calls).at(-1)).toEqual({ rules: ['Qty 0 berarti retur'] }))
  })

  it('a skipped question does not come back', async () => {
    const first = setup(EMPTY, { questions: ASK.slice(1, 2) })
    await first.user.click(await screen.findByRole('button', { name: 'Lewati: Kolom Unit berisi apa?' }))
    expect(screen.queryByText('Bantu Co-pilot mengerti data ini')).toBeNull()
    expect(JSON.parse(localStorage.getItem('mf-skip:rkap')!)).toEqual(['kolom:Unit'])
    expect(patches(first.calls)).toEqual([])
  })
})

it('says when it is too long for the co-pilot', async () => {
  setup(K, { notes: { ...NOTES, left_out: { glossary: 3, qa_log: 2 } } })
  expect(await screen.findByText(/Terlalu panjang: 5 isi terakhir tidak ikut dikirim/)).toBeInTheDocument()
})

it('open questions link to Persetujuan', async () => {
  setup(K, { job: job({ pending: [{ id: 'q1', kind: 'clarify', question: 'Arti kolom Z?', options: [], ref: null }] }) })
  expect(await screen.findByText('Arti kolom Z?')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Jawab di Persetujuan' })).toHaveAttribute('href', '#/rkap/approvals')
})

it('a long list of terms can be searched, reading only', async () => {
  const { user } = setup({ ...K, glossary: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`istilah${i}`, `arti${i}`])) })
  await user.type(await screen.findByRole('textbox', { name: 'Cari istilah' }), 'arti7')
  expect(screen.getByText('istilah7')).toBeInTheDocument()
  expect(screen.queryByRole('textbox', { name: 'Istilah istilah7' })).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Tampilkan semua untuk mengubah' }))
  expect(box('Istilah istilah3')).toBeInTheDocument()
})
