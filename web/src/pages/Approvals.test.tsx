import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Gate, Job } from '../api'
import { ConfirmHost } from '../components/confirm'
import { takeFixRequest } from '../fixRequest'
import { mockFetch } from '../test/fetchMock'
import { ApprovalsPage } from './Approvals'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 3, pending: [], approvals: {}, policy: { checkpoints: {} }, runs: [], run_requests: [],
  running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})
const STEP = { id: 'besar', node: 'filter', inputs: ['jual'], config: { where: '"Qty" > 1' } }
const SPEC = (version: number, over: object = {}) => ({
  path: new RegExp(`/jobs/rkap/spec\\?version=${version}$`),
  body: { version, text: JSON.stringify({ sources: { jual: { kind: 'csv' } }, steps: [STEP], outputs: { hasil: { input: 'besar' } }, ...over }) },
})
const gate = (over: Partial<Gate> = {}): Gate => ({
  checkpoint: 'after_spec', mode: 'required', blocking: true, reason: "after_spec needs a person's approval; none given yet", ref: 'v3',
  blocks: 'run', approval: null, ...over,
})

function setup(j: Job, gates: Gate[] = []) {
  const reload = vi.fn()
  const user = userEvent.setup()
  render(<><ApprovalsPage job={j} gates={gates} reload={reload} /><ConfirmHost /></>)
  return { user, reload }
}

afterEach(() => localStorage.removeItem('mf-flag:approval-detail'))

describe('ApprovalsPage', () => {
  it('empty: nothing waiting and no history', () => {
    setup(job(), [gate({ blocking: false })])
    expect(screen.getByRole('heading', { name: 'Tidak ada yang menunggu' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.queryByRole('article')).toBeNull()
    expect(screen.queryByText('Sudah disetujui')).toBeNull()
  })

  it('one decision is open, the others are folded, in working order', async () => {
    mockFetch([SPEC(3)])
    const { user } = setup(
      job({ pending: [{ id: 'q1', kind: 'clarify', question: 'Apa arti kolom X?', options: [], ref: null }], run_requests: [{ reason: 'spec baru', by: 'agent' }] }),
      [gate({ checkpoint: 'before_load', blocks: 'load' }), gate()],
    )
    const titles = ['Setujui pipeline v3?', 'Apa arti kolom X?', 'Jalankan v3?', 'Izinkan pemuatan data v3?']
    expect(screen.getAllByRole('article').map((a) => within(a).getByRole('heading', { level: 2 }).querySelector('[id$="-title"]')?.textContent)).toEqual(titles)
    expect(screen.getByText('4 keputusan menunggu Anda')).toBeInTheDocument()
    const openOnes = () => titles.filter((t) => screen.getByRole('button', { name: t }).getAttribute('aria-expanded') === 'true')
    expect(openOnes()).toEqual([titles[0]])
    expect(screen.getAllByRole('button', { name: /^(Setujui|Jalankan) v3$/ })).toHaveLength(1)
    await user.click(screen.getByRole('button', { name: titles[3] }))
    expect(openOnes()).toEqual([titles[3]])
    expect(screen.getByRole('article', { name: titles[3] })).toHaveTextContent('Risiko tinggi.')
    await user.click(screen.getByRole('button', { name: titles[3] }))
    expect(openOnes()).toEqual([])
  })

  it('answering opens the next decision and moves the focus there', async () => {
    const ctx = { reload: vi.fn(), gates: [] as Gate[] }
    const q = (id: string) => ({ id, kind: 'confirm' as const, question: `Tanya ${id}`, options: [], ref: null })
    mockFetch([{ method: 'POST', path: '/api/jobs/rkap/answer', body: {} }])
    const { rerender } = render(<ApprovalsPage {...ctx} job={job({ pending: [q('a'), q('b')] })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Ya' }))
    await waitFor(() => expect(ctx.reload).toHaveBeenCalled())
    rerender(<ApprovalsPage {...ctx} job={job({ pending: [q('b')] })} />)
    const next = screen.getByRole('button', { name: 'Tanya b' })
    expect(next).toHaveAttribute('aria-expanded', 'true')
    expect(next).toHaveFocus()
  })

  it('says in plain words what changed, with the exact rule one click away', async () => {
    mockFetch([SPEC(2), SPEC(3, { steps: [{ ...STEP, config: { where: '"Qty" > 2' } }, { id: 'urut', node: 'sort', inputs: ['besar'], config: { by: ['Qty'] } }] })])
    const { user } = setup(job(), [gate({ approval: { by: 'budi', at: '2026-11-01T10:00:00Z', ref: 'v2' }, reason: "after_spec was approved for 'v2', but this is 'v3'; ask again" })])
    const ev = await screen.findByRole('region', { name: 'Yang berubah sejak v2' })
    const list = await within(ev).findByRole('list', { name: 'Perubahan' })
    const [changed, added] = within(list).getAllByRole('listitem')
    expect(changed).toHaveTextContent('diubah: Hanya menyimpan baris dengan Qty > 2sebelumnya: Qty > 1')
    expect(added).toHaveTextContent('baru: Mengurutkan menurut Qty')
    expect(changed).not.toHaveTextContent('"Qty" > 2')
    expect(screen.getByRole('button', { name: 'Setujui pipeline v3?' })).toHaveAccessibleDescription('Perubahan sejak v2. Eksekusi menunggu keputusan ini.')
    expect(screen.getByRole('article')).not.toHaveTextContent('v2 disetujui budi')
    await user.click(screen.getByRole('button', { name: 'Rincian' }))
    expect(changed).toHaveTextContent('"Qty" > 2')
    expect(changed).toHaveTextContent('langkahbesar')
    const flow = await within(ev).findByRole('group', { name: 'Letak perubahan di alur' })
    expect(within(flow).getByTitle('urut')).toHaveTextContent('baru')
    expect(screen.getByRole('article')).toHaveTextContent('v2 disetujui budi')
    await user.click(screen.getByRole('button', { name: 'Setujui pipeline v3?' }))
    expect(screen.getByRole('button', { name: 'Setujui pipeline v3?' })).toHaveAccessibleDescription('1 langkah baru; 1 langkah diubah')
  })

  it('shows a few rows of what the version would make, only when asked, without any run', async () => {
    const { calls } = mockFetch([SPEC(2), SPEC(3, { steps: [STEP, { id: 'urut', node: 'sort', inputs: ['besar'], config: { by: ['Qty'] } }] }),
      { method: 'POST', path: '/api/jobs/rkap/draft/tables/urut', body: { table: 'urut', profile: [], nodes: [], columns: [{ name: 'Item', type: 'VARCHAR' }, { name: 'Qty', type: 'BIGINT' }], rows: [['pen', 2], [null, 5]], total: 342 } }])
    const { user } = setup(job(), [gate({ approval: { by: 'budi', at: '2026-11-01T10:00:00Z', ref: 'v2' } })])
    const more = await screen.findByRole('button', { name: 'Lihat hasilnya' })
    expect(calls.some((c) => c.url.includes('/draft/'))).toBe(false)
    await user.click(more)
    const table = await screen.findByRole('table', { name: 'Contoh hasil urut' })
    expect(within(table).getAllByRole('row').map((r) => r.textContent)).toEqual(['ItemQty', 'pen2', 'kosong5'])
    expect(screen.getByText(/2 dari 342 baris\. Dihitung untuk dilihat saja/)).toBeInTheDocument()
    // The very version that waits is computed, not the last run.
    expect(JSON.parse((calls.find((c) => c.url.includes('/draft/'))!.body as { spec_json: string }).spec_json).steps).toHaveLength(2)
  })

  it('asking for a fix approves nothing and carries the note to the co-pilot', async () => {
    const { calls } = mockFetch([SPEC(3)])
    const { user } = setup(job(), [gate()])
    await user.click(screen.getByRole('button', { name: 'Minta perbaikan' }))
    await user.keyboard('kurangi diskon')
    await user.click(screen.getByRole('button', { name: 'Lanjut ke Co-pilot' }))
    expect(location.hash).toBe('#/rkap/flow')
    expect(takeFixRequest('lain')).toBeNull()
    expect(takeFixRequest('rkap')).toContain('Versi v3 belum saya setujui. Yang perlu diperbaiki: kurangi diskon')
    expect(takeFixRequest('rkap')).toBeNull()
    expect(calls.every((c) => c.method === 'GET')).toBe(true)
  })

  it('a first approval lists the whole version, without calling it new', async () => {
    mockFetch([SPEC(3)])
    setup(job(), [gate()])
    const ev = await screen.findByRole('region', { name: 'Isi v3' })
    expect(await within(ev).findByRole('list', { name: 'Perubahan' })).toHaveTextContent('Menulis besar ke file parquet')
    expect(ev).not.toHaveTextContent('baru:')
  })

  it('two gates on the same version show the changes once', async () => {
    const { calls } = mockFetch([SPEC(3)])
    setup(job(), [gate({ checkpoint: 'after_propose_datasets' }), gate()])
    expect(screen.getByRole('article', { name: 'Setujui pipeline v3?' })).toHaveTextContent('Perubahannya sama dengan “Setujui dataset v3”')
    await screen.findByRole('list', { name: 'Perubahan' })
    expect(calls).toHaveLength(1)
  })

  it('says so when the versions cannot be read, and approving still works', async () => {
    mockFetch([{ path: '/api/jobs/rkap/spec', status: 404, body: { detail: 'no version 3' } }])
    setup(job(), [gate()])
    expect(await screen.findByText(/no version 3/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Setujui v3' })).toBeEnabled()
  })

  it('a load shows its target from the spec and the rows this version wrote', async () => {
    mockFetch([SPEC(3, { outputs: { hasil: { input: 'besar', load: { table: 'T_HASIL', mode: 'replace' } } } })])
    setup(job({ runs: [{ at: '2026-11-01T10:00:00Z', ref: 'v3', status: 'ok', seconds: 1, rows: { hasil: 1200 }, checks_failed: [], blocked: [], drift: '' }] }),
      [gate({ checkpoint: 'before_load', blocks: 'load', outputs: ['hasil'] })])
    expect(await screen.findByText('Seluruh isi tabel T_HASIL diganti dengan 1.200 baris ini.')).toBeInTheDocument()
  })

  it('approving a medium-risk gate sends checkpoint and ref without confirmation', async () => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/approve', body: { text: 'approved' } }, SPEC(3)])
    const { user, reload } = setup(job(), [gate()])
    await user.click(screen.getByRole('button', { name: 'Setujui v3' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls.filter((c) => c.method === 'POST')).toEqual([{ method: 'POST', url: '/api/jobs/rkap/approve', body: { checkpoint: 'after_spec', ref: 'v3' } }])
  })

  it.each([
    ['Batal', 0],
    [/^Terima perubahan/, 1],
  ])('high-risk drift gate asks for confirmation; choosing %s sends %i requests', async (choice, n) => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/approve', body: {} }])
    const g = gate({
      checkpoint: 'on_rebind_drift', ref: 'v4', reason: 'custom reason',
      drift: { rkap: { status: 'drift', diff: ['columns added: Cabang', '+ lain'], message: 'kolom berubah' } },
      outputs: ['hasil'], excluded: { rkap: { catatan: 'teks bebas' } },
    })
    const { user } = setup(job(), [g])
    expect(within(screen.getByRole('list', { name: 'Perubahan rkap' })).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Kolom baru: Cabang', '+ lain', 'kolom berubah'])
    expect(screen.getByText('rkap.catatan')).toBeInTheDocument()
    expect(screen.getByRole('article')).toHaveTextContent('custom reason')
    expect(screen.getByRole('heading', { level: 2, name: 'Terima perubahan struktur sumber?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Terima perubahan' }))
    const dlg = await screen.findByRole('alertdialog', { name: 'Terima perubahan struktur sumber ini?' })
    expect(within(dlg).getAllByRole('listitem')).toHaveLength(3)
    await user.click(within(dlg).getByRole('button', { name: choice }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(calls).toHaveLength(n))
    if (n) expect(calls[0].body).toEqual({ checkpoint: 'on_rebind_drift', ref: 'v4' })
  })

  it('an unknown checkpoint falls back to its name and still shows the reason', async () => {
    setup(job(), [gate({ checkpoint: 'custom_cp', ref: null })])
    expect(screen.getAllByText('custom_cp').length).toBeGreaterThan(0)
    expect(screen.getByRole('article')).toHaveTextContent('Belum disetujui.')
    expect(screen.getByRole('button', { name: 'Setujui' })).toBeEnabled()
  })

  it.each([
    ['confirm', [], 'Ya', 'yes'],
    ['confirm', [], 'Tidak', 'no'],
    ['choose', ['bulanan', 'tahunan'], 'tahunan', 'tahunan'],
  ] as const)('%s question answered with %s sends %j', async (kind, options, button, reply) => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/answer', body: {} }])
    const { user, reload } = setup(job({ pending: [{ id: 'q7', kind, question: 'Lanjut?', options: [...options], ref: 'F1' }] }))
    expect(screen.getByRole('article', { name: 'Lanjut?' })).toHaveTextContent('F1')
    await user.click(screen.getByRole('button', { name: button }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls[0]).toEqual({ method: 'POST', url: '/api/jobs/rkap/answer', body: { question_id: 'q7', reply } })
  })

  it('clarify question needs text; submit and Ctrl+Enter send it', async () => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/answer', body: {} }])
    const { user, reload } = setup(job({ pending: [{ id: 'q2', kind: 'clarify', question: 'Arti X?', options: [], ref: null }] }))
    const send = screen.getByRole('button', { name: 'Kirim jawaban' })
    expect(send).toBeDisabled()
    await user.type(screen.getByRole('textbox', { name: 'Jawaban' }), 'X = volume')
    await user.click(send)
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(calls[0].body).toEqual({ question_id: 'q2', reply: 'X = volume' })
    expect(screen.getByRole('textbox', { name: 'Jawaban' })).toHaveValue('')
    await user.type(screen.getByRole('textbox', { name: 'Jawaban' }), 'lagi{Control>}{Enter}{/Control}')
    await waitFor(() => expect(calls).toHaveLength(2))
  })

  it('run request: run stays disabled and says what is missing while a run gate blocks', async () => {
    mockFetch([SPEC(3)])
    const { user } = setup(job({ run_requests: [{ reason: 'file baru', by: 'watch' }] }), [gate({ blocking: true })])
    await user.click(screen.getByRole('button', { name: 'Jalankan v3?' }))
    const run = screen.getByRole('article', { name: 'Jalankan v3?' })
    expect(run).toHaveTextContent('file baru dari folder pantauan')
    expect(run).toHaveTextContent('Setujui dulu: pipeline')
    expect(screen.getByRole('button', { name: 'Jalankan v3' })).toBeDisabled()
  })

  it('run request without blockers starts a run', async () => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } }])
    const { user, reload } = setup(job({ run_requests: [{ reason: 'spec v3 siap' }] }))
    expect(screen.getByRole('heading', { name: 'Jalankan v3?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Jalankan v3' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls[0]).toMatchObject({ method: 'POST', url: '/api/jobs/rkap/runs' })
  })

  it('run button is disabled while a run is in progress', () => {
    setup(job({ running: true, run_requests: [{ reason: 'x' }] }))
    expect(screen.getByRole('button', { name: 'Jalankan v3' })).toBeDisabled()
  })

  it('declining several run requests confirms then sends DELETE', async () => {
    const { calls } = mockFetch([{ method: 'DELETE', path: '/api/jobs/rkap/run-requests' }])
    const { user, reload } = setup(job({ run_requests: [{ reason: 'a' }, { reason: 'b' }] }))
    expect(screen.getAllByRole('article')).toHaveLength(1)
    expect(screen.getByRole('article')).toHaveTextContent('2 permintaan eksekusi')
    await user.click(screen.getByRole('button', { name: 'Tolak semua (2)' }))
    const dlg = await screen.findByRole('alertdialog', { name: 'Tolak semua 2 permintaan eksekusi?' })
    await user.click(within(dlg).getByRole('button', { name: 'Tolak 2' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls[0]).toMatchObject({ method: 'DELETE', url: '/api/jobs/rkap/run-requests' })
  })

  it('cancelling the decline dialog sends nothing', async () => {
    const { calls } = mockFetch([])
    const { user } = setup(job({ run_requests: [{ reason: 'a' }] }))
    await user.click(screen.getByRole('button', { name: 'Tolak' }))
    const dlg = await screen.findByRole('alertdialog', { name: 'Tolak permintaan eksekusi ini?' })
    await user.click(within(dlg).getByRole('button', { name: 'Batal' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(calls).toHaveLength(0)
  })

  it('history lists approvals newest first', () => {
    setup(job({ approvals: {
      after_spec: { by: 'budi', at: '2026-11-01T10:00:00Z', ref: 'v2' },
      before_load: { by: 'sari', at: '2026-11-20T10:00:00Z', ref: null },
    } }))
    const rows = within(screen.getByRole('list', { name: 'Sudah disetujui' })).getAllByRole('listitem')
    expect(rows.map((r) => r.textContent!.replace(/, .*/, ''))).toEqual(['Pemuatan datasari', 'Pipeline v2budi'])
  })
})
