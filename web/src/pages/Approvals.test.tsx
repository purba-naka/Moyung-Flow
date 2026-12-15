import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Gate, Job } from '../api'
import { ConfirmHost } from '../components/confirm'
import { mockFetch } from '../test/fetchMock'
import { ApprovalsPage } from './Approvals'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 3, pending: [], approvals: {}, policy: { checkpoints: {} }, runs: [], run_requests: [],
  running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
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

describe('ApprovalsPage', () => {
  it('empty: nothing waiting and no history', () => {
    setup(job(), [gate({ blocking: false })])
    expect(screen.getByRole('heading', { level: 1, name: 'Tidak ada yang menunggu' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByText('Tidak ada yang menunggu.')).toBeInTheDocument()
    expect(screen.getByText('Belum ada.')).toBeInTheDocument()
  })

  it('lists gates, questions and run requests as options with risk', () => {
    setup(
      job({ pending: [{ id: 'q1', kind: 'clarify', question: 'Apa arti kolom X?', options: [], ref: null }], run_requests: [{ reason: 'spec baru', by: 'agent' }] }),
      [gate(), gate({ checkpoint: 'before_load', blocks: 'load', ref: 'v3' })],
    )
    const list = screen.getByRole('listbox', { name: 'Item yang menunggu' })
    const opts = within(list).getAllByRole('option')
    expect(opts).toHaveLength(4)
    expect(opts[0]).toHaveAttribute('aria-selected', 'true')
    expect(within(opts[0]).getByText('Persetujuan spesifikasi pipeline')).toBeInTheDocument()
    expect(within(opts[0]).getByText('Sedang')).toBeInTheDocument()
    expect(within(opts[1]).getByText('Persetujuan pemuatan data')).toBeInTheDocument()
    expect(within(opts[1]).getByText('Tinggi')).toBeInTheDocument()
    expect(opts[1]).toHaveTextContent('v3 · menahan pemuatan')
    expect(within(opts[2]).getByText('Pertanyaan agent')).toBeInTheDocument()
    expect(within(opts[3]).getByText('Permintaan eksekusi')).toBeInTheDocument()
    expect(screen.getByText('Belum disetujui.')).toBeInTheDocument()
  })

  it('approving a medium-risk gate sends checkpoint and ref without confirmation', async () => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/approve', body: { text: 'approved' } }])
    const { user, reload } = setup(job(), [gate()])
    await user.click(screen.getByRole('button', { name: 'Setujui v3' }))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(calls).toEqual([{ method: 'POST', url: '/api/jobs/rkap/approve', body: { checkpoint: 'after_spec', ref: 'v3' } }])
  })

  it.each([
    ['Batal', 0],
    [/^Setujui v4/, 1],
  ])('high-risk drift gate asks for confirmation; choosing %s sends %i requests', async (choice, n) => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/approve', body: {} }])
    const g = gate({
      checkpoint: 'on_rebind_drift', ref: 'v4', reason: 'custom reason',
      drift: { rkap: { status: 'drift', diff: ['- kolom lama', '+ kolom baru'], message: 'kolom berubah' } },
      outputs: ['hasil'], excluded: { rkap: { catatan: 'teks bebas' } },
    })
    const { user } = setup(job(), [g])
    expect(screen.getByText(/- kolom lama\s+\+ kolom baru/)).toBeInTheDocument()
    expect(screen.getByText('kolom berubah')).toBeInTheDocument()
    expect(screen.getByText('rkap.catatan')).toBeInTheDocument()
    expect(screen.getAllByText('custom reason').length).toBeGreaterThan(0)
    expect(screen.getByText(/tidak langsung menjalankan pipeline/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Perubahan struktur sumber' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Setujui v4' }))
    const dlg = await screen.findByRole('alertdialog', { name: 'Setujui perubahan struktur sumber untuk v4?' })
    expect(within(dlg).getAllByRole('listitem')).toHaveLength(3)
    await user.click(within(dlg).getByRole('button', { name: choice }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    await waitFor(() => expect(calls).toHaveLength(n))
    if (n) expect(calls[0].body).toEqual({ checkpoint: 'on_rebind_drift', ref: 'v4' })
  })

  it('an unknown checkpoint falls back to its name and a generic effect', async () => {
    setup(job(), [gate({ checkpoint: 'custom_cp', ref: null })])
    expect(screen.getAllByText('custom_cp').length).toBeGreaterThan(0)
    expect(screen.getByText('Langkah yang ditahan checkpoint ini boleh lanjut.')).toBeInTheDocument()
  })

  it.each([
    ['confirm', [], 'Ya', 'yes'],
    ['confirm', [], 'Tidak', 'no'],
    ['choose', ['bulanan', 'tahunan'], 'tahunan', 'tahunan'],
  ] as const)('%s question answered with %s sends %j', async (kind, options, button, reply) => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/answer', body: {} }])
    const { user, reload } = setup(job({ pending: [{ id: 'q7', kind, question: 'Lanjut?', options: [...options], ref: 'F1' }] }))
    expect(screen.getByText('ref F1')).toBeInTheDocument()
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

  it('selecting another item shows its review', async () => {
    const { user } = setup(job({ pending: [{ id: 'q1', kind: 'confirm', question: 'Pakai F2?', options: [], ref: null }] }), [gate()])
    await user.click(screen.getByRole('option', { name: /Pertanyaan agent/ }))
    expect(screen.getByRole('option', { name: /Pertanyaan agent/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('heading', { name: 'Pertanyaan agent' })).toBeInTheDocument()
  })

  it('run request: run is replaced by a disabled waiting button while a run gate blocks', async () => {
    const { user } = setup(job({ run_requests: [{ reason: 'file baru', by: 'watch' }] }), [gate({ blocking: true })])
    await user.click(screen.getByRole('option', { name: /Permintaan eksekusi/ }))
    expect(screen.getByText('Permintaan eksekusi dari folder pantauan')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Menunggu persetujuan' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Jalankan v3/ })).toBeNull()
  })

  it('run request without blockers starts a run', async () => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } }])
    const { user, reload } = setup(job({ run_requests: [{ reason: 'spec v3 siap' }] }))
    expect(screen.getByRole('heading', { name: 'Jalankan spesifikasi v3' })).toBeInTheDocument()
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
    expect(screen.getByText('2 permintaan')).toBeInTheDocument()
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
    const items = screen.getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Persetujuan pemuatan data')
    expect(items[0]).toHaveTextContent('- · sari')
    expect(items[1]).toHaveTextContent('v2 · budi')
  })
})
