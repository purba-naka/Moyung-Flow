import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { api, resetApiCache, type ChatMsg, type Gate, type Job, type Proposal, type RunReport } from '../../api'
import { clearAgentProgress, pushAgentDelta, pushAgentEvent } from '../../agentProgress'
import { mockFetch, type Route } from '../../test/fetchMock'
import { TooltipProvider } from '../ui/tooltip'
import { Copilot } from './Copilot'
import { setCopilotSelection, type SelectedNode } from '../../selection'

const UNREAD = 'sources.rkap: 243 more filled row(s) lie below the table after 2 empty row(s), such as a grand total; they are not read. A larger end (until_blank_rows(N)) reads them.'
const TOTAL = "outputs.rkap_long: 70 row(s) with a total label in 'Keterangan'; add a drop_rows step with drop_regex to remove them"
const REPORT: RunReport = {
  status: 'ok', issues: [], warnings: [UNREAD, TOTAL], seconds: 0.19, ref: 'v1', spec_sha256: 'a', engine_version: '0.1.0', blocked: {},
  nodes: [], outputs: [], checks: [], verify: { status: 'unexplained', checked: 19, lost: ['rkap.A (1 non-zero)', 'rkap.B (2 non-zero)', 'rkap.C (3 non-zero)', 'rkap.D (4 non-zero)', 'rkap.E (5 non-zero)'], excluded: [], skipped: [] },
}
const RUN = { at: '2026-12-01T03:15:00Z', ref: 'v1', status: 'ok' as const, seconds: 0.19, rows: { rkap_long: 1747 }, checks_failed: [], blocked: [], drift: '' }
const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [{ id: 'f1', filename: 'bal.xlsx', sha256: 'x' }], spec_version: 2, pending: [], approvals: {}, policy: { checkpoints: {} },
  runs: [RUN], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})
const gate = (over: Partial<Gate> = {}): Gate => ({ checkpoint: 'after_spec', mode: 'required', blocking: false, reason: '', ref: 'v3', blocks: 'run', approval: null, ...over })

const PROPOSAL: Proposal = {
  id: 'p1', status: 'pending', base_version: 2, note: 'naikkan ambang filter', before: '', after: '', validation: { ok: true, text: 'validate: ok' },
  changes: [{ section: 'steps', name: 'big', change: 'changed', node_id: 'step:big',
    before: { id: 'big', config: { where: '"Qty" > 1' } }, after: { id: 'big', config: { where: '"Qty" > 2' } } },
  { section: 'outputs', name: 'big_csv', change: 'added', node_id: 'out:big_csv', before: null, after: { input: 'big' } }],
}

function setup(over: { job?: Job; gates?: Gate[]; report?: RunReport | null; selected?: SelectedNode | null; chat?: ChatMsg[]; routes?: Route[] } = {}) {
  const m = mockFetch([
    ...(over.routes ?? []),
    { path: '/api/jobs/rkap/chat', body: over.chat ?? [] },
    { path: '/api/jobs/rkap/chat/page', body: { messages: over.chat ?? [], total: (over.chat ?? []).length, next_before: null } },
    { path: '/api/jobs/rkap/chat/conversations', body: [] },
  ])
  const reload = vi.fn()
  const onClearNode = vi.fn()
  const onSelectNode = vi.fn()
  const user = userEvent.setup()
  const j = over.job ?? job()
  setCopilotSelection(over.selected ?? null)
  const node = () => (
    <TooltipProvider>
      <Copilot ctx={{ job: j, gates: over.gates ?? [], reload }} report={over.report === undefined ? REPORT : over.report} onClearNode={onClearNode} onSelectNode={onSelectNode} />
    </TooltipProvider>
  )
  const view = render(node())
  return { user, reload, onClearNode, onSelectNode, ...m, view, rerender: (sel: SelectedNode | null) => act(() => setCopilotSelection(sel)) }
}
const posts = (calls: { method: string; url: string; body: unknown }[], url: string) => calls.filter((c) => c.method === 'POST' && c.url === url)

describe('empty state', () => {
  it('says what the co-pilot can and cannot do, and suggests prompts from the last run', async () => {
    setup()
    expect(await screen.findByRole('heading', { name: 'Co-pilot' })).toBeInTheDocument()
    const caps = screen.getByRole('list', { name: 'Kemampuan co-pilot' })
    expect(within(caps).getByText('Membaca file · Menulis spec (sebagai usulan) · Memvalidasi')).toBeInTheDocument()
    expect(within(caps).getByText('Tidak menjalankan pipeline: Anda yang menekan Jalankan')).toBeInTheDocument()
    const cards = screen.getAllByRole('button').filter((b) => b.hasAttribute('data-suggestion'))
    expect(cards.map((c) => c.textContent)).toEqual([
      'Perbaiki 2 peringatan di eksekusi terakhir',
      'Baca 243 baris di bawah tabel rkap',
      'Buang 70 baris total dari rkap_long',
      'Kenapa 5 kolom hilang?',
      'Jelaskan pipeline ini',
    ])
  })

  it('clicking a suggestion sends its prompt, with the project context', async () => {
    const { user, calls } = setup({ routes: [{ method: 'POST', path: '/api/jobs/rkap/chat', body: { reply: 'ok', stopped: 'answer', trace: [], run_request: null, tokens: 1, proposal: null } }] })
    await user.click(await screen.findByRole('button', { name: 'Kenapa 5 kolom hilang?' }))
    const [req] = posts(calls, '/api/jobs/rkap/chat')
    expect(req.body).toMatchObject({ context: { run: 'v1' } })
    expect((req.body as { message: string }).message).toContain('5 kolom angka sumber')
  })

  it('"Rencana dulu" is sent only once chosen, and remembered', async () => {
    localStorage.removeItem('mf-flag:copilot-plan-first')
    const ok = { reply: 'ok', stopped: 'answer', trace: [], run_request: null, tokens: 1, proposal: null }
    const { user, calls } = setup({ routes: [{ method: 'POST', path: '/api/jobs/rkap/chat', body: ok }] })
    const box = await screen.findByRole('checkbox', { name: 'Rencana dulu' })
    expect(box).not.toBeChecked()
    await user.type(screen.getByLabelText('Pesan untuk co-pilot'), 'satu{Enter}')
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/chat')).toHaveLength(1))
    expect(posts(calls, '/api/jobs/rkap/chat')[0].body).not.toHaveProperty('plan_first')
    await user.click(box)
    await user.type(screen.getByLabelText('Pesan untuk co-pilot'), 'dua{Enter}')
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/chat')).toHaveLength(2))
    expect(posts(calls, '/api/jobs/rkap/chat')[1].body).toMatchObject({ message: 'dua', plan_first: true })
    expect(localStorage.getItem('mf-flag:copilot-plan-first')).toBe('1')
    localStorage.removeItem('mf-flag:copilot-plan-first')
  })

  it('a project without a spec offers to build one from its files', async () => {
    setup({ job: job({ spec_version: null, runs: [] }), report: null })
    expect(await screen.findByRole('button', { name: 'Buat pipeline dari file ini' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Jelaskan struktur file' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Perbaiki/ })).toBeNull()
  })
})

describe('context chip', () => {
  it('names the project, the last run and the selected node; the cross drops the node', async () => {
    const { user, onClearNode, rerender } = setup({ selected: { id: 'step:long', label: 'long', kind: 'unpivot' } })
    const chip = await screen.findByRole('group', { name: 'Konteks percakapan' })
    expect(chip).toHaveTextContent('rkap·eksekusi v1·membahas node long')
    await user.click(within(chip).getByRole('button', { name: 'Hapus node dari konteks' }))
    expect(onClearNode).toHaveBeenCalled()
    rerender(null)
    expect(screen.getByRole('group', { name: 'Konteks percakapan' })).toHaveTextContent('rkap·eksekusi v1')
    expect(screen.getByRole('group', { name: 'Konteks percakapan' })).not.toHaveTextContent('node:')
  })

  it('the node in the chip travels with every message; without a node only the run does', async () => {
    const { user, calls, rerender } = setup({ selected: { id: 'step:long', label: 'long', kind: 'unpivot' }, routes: [{ method: 'POST', path: '/api/jobs/rkap/chat', body: { reply: 'ok', stopped: 'answer', trace: [], run_request: null, tokens: 1, proposal: null } }] })
    const box = await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' })
    await user.type(box, 'jelaskan{Enter}')
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/chat')).toHaveLength(1))
    expect(posts(calls, '/api/jobs/rkap/chat')[0].body).toEqual({ message: 'jelaskan', context: { run: 'v1', node_id: 'step:long', node_label: 'long', node_kind: 'unpivot' } })
    rerender(null)
    await user.type(await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' }), 'lagi{Enter}')
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/chat')).toHaveLength(2))
    expect(posts(calls, '/api/jobs/rkap/chat')[1].body).toEqual({ message: 'lagi', context: { run: 'v1' } })
  })
})

describe('composer', () => {
  it('has the new placeholder and hint, and a send button that is plainly off while empty', async () => {
    const { user } = setup()
    const box = await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' })
    expect(box).toHaveAttribute('placeholder', 'Tanya atau minta perubahan…')
    expect(screen.getByText('Enter kirim · Shift+Enter baris baru')).toBeInTheDocument()
    const send = screen.getByRole('button', { name: 'Kirim' })
    expect(send).toBeDisabled()
    expect(send).not.toHaveAttribute('data-variant', 'default')
    await user.type(box, 'halo')
    expect(screen.getByRole('button', { name: 'Kirim' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Kirim' })).toHaveAttribute('data-variant', 'default')
  })

  it('while waiting there is a Stop button instead of Send, and it asks the server to stop', async () => {
    let release: (v: Response) => void = () => {}
    const { user, calls, fn } = setup({ routes: [{ method: 'POST', path: '/api/jobs/rkap/chat/stop', body: { stopped: true } }] })
    const orig = fn.getMockImplementation()!
    fn.mockImplementation(async (input, init) => {
      if (String(input) === '/api/jobs/rkap/chat' && init?.method === 'POST') {
        calls.push({ method: 'POST', url: '/api/jobs/rkap/chat', body: init.body })
        return new Promise<Response>((res) => { release = res })
      }
      return orig(input, init)
    })
    await user.type(await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' }), 'kerjakan{Enter}')
    const stop = await screen.findByRole('button', { name: 'Berhenti' })
    expect(screen.queryByRole('button', { name: 'Kirim' })).toBeNull()
    await user.click(stop)
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/chat/stop')).toHaveLength(1))
    release(new Response(JSON.stringify({ reply: 'dihentikan oleh pengguna', stopped: 'cancelled', trace: [], run_request: null, tokens: 0, proposal: null })))
    expect(await screen.findByRole('button', { name: 'Kirim' })).toBeInTheDocument()
  })

  it('agent stop notices link to where the person must act', async () => {
    setup({ chat: [
      { role: 'user', content: 'cek' },
      { role: 'assistant', content: 'butuh jawaban', stopped: 'ask_human' },
      { role: 'assistant', content: 'siap run', stopped: 'request_run' },
    ] })
    expect(await screen.findByRole('link', { name: 'Agent menunggu jawaban Anda · Buka Persetujuan' })).toHaveAttribute('href', '#/rkap/approvals')
    expect(screen.getByRole('link', { name: 'Agent meminta eksekusi · Konfirmasi di Alur' })).toHaveAttribute('href', '#/rkap/flow')
  })

  it('while working, the status shows elapsed time', async () => {
    const { user, fn } = setup()
    const orig = fn.getMockImplementation()!
    fn.mockImplementation(async (input, init) => (String(input) === '/api/jobs/rkap/chat' && init?.method === 'POST' ? new Promise<Response>(() => {}) : orig(input, init)))
    await user.type(await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' }), 'kerjakan{Enter}')
    expect(await screen.findByRole('status')).toHaveTextContent(/Co-pilot bekerja… \d+d/)
  })

  it('a failed send keeps the message with resend and edit, instead of losing it', async () => {
    const { user, calls } = setup({ routes: [{ method: 'POST', path: '/api/jobs/rkap/chat', status: 500, body: { detail: 'LLM timeout' } }] })
    const box = await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' })
    await user.type(box, 'petakan kolom Qty{Enter}')
    const alert = (await screen.findByText('Gagal terkirim')).closest('[role="alert"]') as HTMLElement
    expect(alert).not.toBeNull()
    expect(screen.getByText('petakan kolom Qty')).toBeInTheDocument()
    expect(box).toHaveValue('')

    await user.click(within(alert).getByRole('button', { name: 'Kirim ulang' }))
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/chat')).toHaveLength(2))
    expect(posts(calls, '/api/jobs/rkap/chat')[1].body).toMatchObject({ message: 'petakan kolom Qty' })

    const again = await screen.findByText('Gagal terkirim')
    await user.click(within(again.closest('[role="alert"]') as HTMLElement).getByRole('button', { name: 'Edit' }))
    expect(box).toHaveValue('petakan kolom Qty')
    expect(box).toHaveFocus()
    expect(screen.queryByText('Gagal terkirim')).toBeNull()
  })
})

describe('header', () => {
  it('new conversation is off for an empty chat and archives a non-empty one', async () => {
    const chat: ChatMsg[] = [{ role: 'user', content: 'halo' }, { role: 'assistant', content: 'hai' }]
    const { user, calls } = setup({ chat, routes: [{ method: 'POST', path: '/api/jobs/rkap/chat/new', body: { archived: 'c1' } }] })
    const btn = await screen.findByRole('button', { name: 'Percakapan baru' })
    await waitFor(() => expect(btn).toBeEnabled())
    await user.click(btn)
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/chat/new')).toHaveLength(1))
  })

  it('an empty chat cannot start a "new" one', async () => {
    setup()
    expect(await screen.findByRole('button', { name: 'Percakapan baru' })).toBeDisabled()
  })

  it('history lists earlier conversations of the project and opens the chosen one', async () => {
    const { user, calls } = setup({ routes: [
      { path: '/api/jobs/rkap/chat/conversations', body: [{ id: 'c9', title: 'Kenapa kolom hilang', at: '2026-12-01T03:15:00Z', messages: 4 }] },
      { method: 'POST', path: '/api/jobs/rkap/chat/conversations/c9/open', body: { opened: 'c9' } },
    ] })
    await user.click(await screen.findByRole('button', { name: 'Riwayat percakapan' }))
    await user.click(await screen.findByRole('button', { name: /Kenapa kolom hilang/ }))
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/chat/conversations/c9/open')).toHaveLength(1))
  })

  it('with no earlier conversation the menu says so', async () => {
    const { user } = setup()
    await user.click(await screen.findByRole('button', { name: 'Riwayat percakapan' }))
    expect(await screen.findByText('Belum ada percakapan sebelumnya.')).toBeInTheDocument()
  })
})

describe('proposal card: the spec only changes when the person applies', () => {
  const withProposal = (p: Proposal = PROPOSAL): ChatMsg[] => [{ role: 'user', content: 'ubah ambang' }, { role: 'assistant', content: 'Saya usulkan Qty > 2.', proposal: p }]

  it('shows the changed nodes as a diff with the validation, and nothing is sent until a button is pressed', async () => {
    const { calls } = setup({ chat: withProposal() })
    const card = await screen.findByRole('region', { name: 'Usulan perubahan spec' })
    expect(within(card).getByText('naikkan ambang filter')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Buka node big' })).toBeInTheDocument()
    expect(within(card).getByText('diubah')).toBeInTheDocument()
    expect(within(card).getByText('baru')).toBeInTheDocument()
    const diff = within(card).getByLabelText('Perubahan big')
    expect(diff.querySelector('[data-diff="del"]')).toHaveTextContent('- "where": "\\"Qty\\" > 1"')
    expect(diff.querySelector('[data-diff="add"]')).toHaveTextContent('+ "where": "\\"Qty\\" > 2"')
    expect(within(card).getByText('✓ valid')).toBeInTheDocument()
    expect(within(card).getByText('Belum disimpan. Spec baru berubah setelah Anda menekan Terapkan.')).toBeInTheDocument()
    expect(calls.filter((c) => c.method !== 'GET')).toEqual([])
  })

  it('Terapkan posts to the apply endpoint (and only then); Tolak to reject', async () => {
    const { user, calls, reload } = setup({ chat: withProposal(), routes: [
      { method: 'POST', path: '/api/jobs/rkap/proposals/p1/apply', body: { saved: true, version: 3 } },
    ] })
    await user.click(await screen.findByRole('button', { name: 'Terapkan' }))
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/proposals/p1/apply')).toHaveLength(1))
    expect(reload).toHaveBeenCalled()
    expect(posts(calls, '/api/jobs/rkap/proposals/p1/reject')).toHaveLength(0)
  })

  it('Tolak never touches the spec', async () => {
    const { user, calls } = setup({ chat: withProposal(), routes: [{ method: 'POST', path: '/api/jobs/rkap/proposals/p1/reject', body: { status: 'rejected' } }] })
    await user.click(await screen.findByRole('button', { name: 'Tolak' }))
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/proposals/p1/reject')).toHaveLength(1))
    expect(posts(calls, '/api/jobs/rkap/proposals/p1/apply')).toHaveLength(0)
    expect(calls.some((c) => c.method === 'PUT' || c.method === 'PATCH')).toBe(false)
  })

  it('an invalid proposal cannot be applied', async () => {
    setup({ chat: withProposal({ ...PROPOSAL, validation: { ok: false, text: 'validate: 1 problem(s)\n  steps.big: boom' } }) })
    expect(await screen.findByRole('button', { name: 'Terapkan' })).toBeDisabled()
  })

  it('a refusal (the spec moved on) is shown on the card', async () => {
    const { user } = setup({ chat: withProposal(), routes: [{ method: 'POST', path: '/api/jobs/rkap/proposals/p1/apply', status: 409, body: { detail: 'the spec changed since this proposal' } }] })
    await user.click(await screen.findByRole('button', { name: 'Terapkan' }))
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toHaveTextContent('the spec changed since this proposal')
  })

  it.each([['rejected', 'ditolak'], ['stale', 'kedaluwarsa']] as const)('a %s proposal has no buttons and says so', async (status, label) => {
    setup({ chat: withProposal({ ...PROPOSAL, status }) })
    const card = await screen.findByRole('region', { name: 'Usulan perubahan spec' })
    expect(within(card).getByText(label)).toBeInTheDocument()
    expect(within(card).queryByRole('button', { name: 'Terapkan' })).toBeNull()
  })

  it('an applied proposal links to the approval it now waits for, and shows when it is given', async () => {
    const applied = { ...PROPOSAL, status: 'applied' as const, applied_version: 2 }
    const { view } = setup({ chat: withProposal(applied), gates: [gate({ blocking: true })] })
    const card = await screen.findByRole('region', { name: 'Usulan perubahan spec' })
    expect(within(card).getByText('Diterapkan sebagai spec v2.')).toBeInTheDocument()
    const link = within(card).getByRole('link')
    expect(link).toHaveAttribute('href', '#/rkap/approvals')
    expect(link).toHaveTextContent('Menunggu persetujuan · after_spec')
    view.unmount()
    setup({ chat: withProposal(applied), gates: [gate({ blocking: false, approval: { by: 'local', at: '2026-12-02T10:00:00Z', ref: 'v2' } })] })
    expect(await screen.findByText('Disetujui · after_spec')).toBeInTheDocument()
    cleanup()
    setup({ chat: withProposal(applied), gates: [gate({ blocking: false, mode: 'optional' })] })
    await screen.findByRole('region', { name: 'Usulan perubahan spec' })
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('clicking a changed node opens it on the canvas', async () => {
    const { user, onSelectNode } = setup({ chat: withProposal() })
    await user.click(await screen.findByRole('button', { name: 'Buka node big' }))
    expect(onSelectNode).toHaveBeenCalledWith('step:big')
  })
})

describe('validation card', () => {
  const msg = (ok: boolean, text: string): ChatMsg[] => [{ role: 'user', content: 'cek' }, { role: 'assistant', content: 'sudah', validation: { ok, text } }]
  it('a valid spec is one green line', async () => {
    setup({ chat: msg(true, 'validate: ok') })
    expect(await screen.findByText('✓ valid')).toBeInTheDocument()
  })
  it('errors are listed and each one opens its node', async () => {
    const text = "validate: 2 problem(s), 0 tables known\n  steps.a: expression 'x >': syntax error\n  outputs.o: reads 'zz', which is not defined\n  warning: no files given"
    const { user, onSelectNode } = setup({ chat: msg(false, text) })
    const card = await screen.findByRole('region', { name: 'Hasil validasi' })
    expect(within(card).getByText("expression 'x >': syntax error")).toBeInTheDocument()
    expect(within(card).queryByText(/no files given/)).toBeNull()
    await user.click(within(card).getByRole('button', { name: 'Buka node steps.a' }))
    expect(onSelectNode).toHaveBeenCalledWith('step:a')
    await user.click(within(card).getByRole('button', { name: 'Buka node outputs.o' }))
    expect(onSelectNode).toHaveBeenLastCalledWith('out:o')
  })
})

describe('run request card: only a person starts a run', () => {
  const req = { reason: 'uji ambang baru', at: '2026-12-02T10:00:00Z', spec_version: 3 }
  const msgs = (): ChatMsg[] => [{ role: 'user', content: 'minta run' }, { role: 'assistant', content: '', stopped: 'request_run', run_request: req }]

  it('rendering the card, and loading the chat, never posts a run', async () => {
    const { calls } = setup({ job: job({ spec_version: 3 }), chat: msgs() })
    expect(await screen.findByRole('region', { name: 'Co-pilot meminta eksekusi' })).toBeInTheDocument()
    expect(posts(calls, '/api/jobs/rkap/runs')).toHaveLength(0)
    expect(posts(calls, '/api/jobs/rkap/chat')).toHaveLength(0)
  })

  it('shows the reason, the changes it tests, and a Run button that posts once per click', async () => {
    const applied: ChatMsg = { role: 'assistant', content: 'x', proposal: { ...PROPOSAL, status: 'applied', applied_version: 3 } }
    const { user, calls, reload } = setup({ job: job({ spec_version: 3 }), chat: [applied, ...msgs()], routes: [{ method: 'POST', path: '/api/jobs/rkap/runs', body: { started: true } }] })
    const card = await screen.findByRole('region', { name: 'Co-pilot meminta eksekusi' })
    expect(within(card).getByText('uji ambang baru')).toBeInTheDocument()
    expect(within(card).getByText('big')).toBeInTheDocument()
    expect(within(card).getByText('big_csv')).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'Jalankan' }))
    await waitFor(() => expect(posts(calls, '/api/jobs/rkap/runs')).toHaveLength(1))
    expect(reload).toHaveBeenCalled()
  })

  it('a blocking approval turns Run into a way to the approvals, and starts nothing', async () => {
    const { user, calls } = setup({ job: job({ spec_version: 3 }), gates: [gate({ blocking: true, ref: 'v3' })], chat: msgs() })
    await user.click(await screen.findByRole('button', { name: 'Perlu persetujuan dulu' }))
    expect(location.hash).toBe('#/rkap/approvals')
    expect(posts(calls, '/api/jobs/rkap/runs')).toHaveLength(0)
  })

  it('while the run goes, it says so; when it is done the card shows the three-level status and a link', async () => {
    const { view } = setup({ job: job({ spec_version: 3, running: true }), chat: msgs() })
    expect(await screen.findByText('Berjalan…')).toBeInTheDocument()
    view.unmount()
    const done = { ...RUN, ref: 'v3', at: '2026-12-02T10:01:00Z', warnings: 2 }
    setup({ job: job({ spec_version: 3, runs: [RUN, done] }), chat: msgs(), report: { ...REPORT, ref: 'v3', warnings: [UNREAD, TOTAL] } })
    const card = await screen.findByRole('region', { name: 'Co-pilot meminta eksekusi' })
    expect(within(card).getByText('Berhasil · 2 peringatan')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: 'Lihat di Eksekusi' })).toHaveAttribute('href', '#/rkap/runs')
    expect(within(card).queryByRole('button', { name: 'Jalankan' })).toBeNull()
  })

  it('a run of an older spec version does not count as the result of this request', async () => {
    setup({ job: job({ spec_version: 3 }), chat: msgs() })
    const card = await screen.findByRole('region', { name: 'Co-pilot meminta eksekusi' })
    expect(within(card).queryByRole('link', { name: 'Lihat di Eksekusi' })).toBeNull()
    expect(within(card).getByRole('button', { name: 'Jalankan' })).toBeInTheDocument()
  })
})

describe('chat log scrolling and announcements', () => {
  const size = (el: HTMLElement, top: number) => {
    Object.defineProperty(el, 'scrollHeight', { configurable: true, value: 1000 })
    Object.defineProperty(el, 'clientHeight', { configurable: true, value: 200 })
    el.scrollTop = top
    el.dispatchEvent(new Event('scroll'))
  }
  const history: Route[] = [
    { path: '/api/jobs/rkap/chat/conversations', body: [{ id: 'c1', title: 'lama', at: '2026-12-01T03:15:00Z', messages: 2 }] },
    { method: 'POST', path: '/api/jobs/rkap/chat/conversations/c1/open', body: { opened: 'c1' } },
  ]
  const reopen = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole('button', { name: 'Riwayat percakapan' }))
    await user.click(await screen.findByRole('button', { name: /lama/ }))
  }

  it('does not pull the reader down when they scrolled up to read', async () => {
    const chat: ChatMsg[] = [{ role: 'user', content: 'halo' }, { role: 'assistant', content: 'hai' }]
    const { user } = setup({ chat, routes: history })
    await screen.findByText('hai')
    const log = screen.getByTestId('copilot-log')
    size(log, 100)
    chat.push({ role: 'assistant', content: 'pesan baru' })
    await reopen(user)
    await screen.findByText('pesan baru')
    expect(log.scrollTop).toBe(100)
  })

  it('follows new messages when the reader is near the bottom', async () => {
    const chat: ChatMsg[] = [{ role: 'user', content: 'halo' }, { role: 'assistant', content: 'hai' }]
    const { user } = setup({ chat, routes: history })
    await screen.findByText('hai')
    const log = screen.getByTestId('copilot-log')
    size(log, 750)
    chat.push({ role: 'assistant', content: 'pesan baru' })
    await reopen(user)
    await screen.findByText('pesan baru')
    expect(log.scrollTop).toBe(1000)
  })

  it('jumps to the end after the user sends, even when scrolled up', async () => {
    const { user } = setup({ chat: [{ role: 'assistant', content: 'hai' }], routes: [{ method: 'POST', path: '/api/jobs/rkap/chat', status: 500, body: { detail: 'x' } }] })
    await screen.findByText('hai')
    const log = screen.getByTestId('copilot-log')
    size(log, 0)
    await user.type(screen.getByRole('textbox', { name: 'Pesan untuk co-pilot' }), 'tanya{Enter}')
    await screen.findByText('Gagal terkirim')
    expect(log.scrollTop).toBe(1000)
  })

  it('the log itself is not a live region', async () => {
    setup({ chat: [{ role: 'assistant', content: 'hai' }] })
    await screen.findByText('hai')
    expect(screen.getByTestId('copilot-log')).not.toHaveAttribute('aria-live')
  })
})

describe('wave 3: progress, breaker, paging', () => {
  it('shows live step progress while busy and keeps one sr-only announcement', async () => {
    const { user, fn } = setup()
    const orig = fn.getMockImplementation()!
    fn.mockImplementation(async (input, init) => (String(input) === '/api/jobs/rkap/chat' && init?.method === 'POST' ? new Promise<Response>(() => {}) : orig(input, init)))
    await user.type(await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' }), 'kerjakan{Enter}')
    await screen.findByTestId('copilot-working')
    act(() => {
      pushAgentEvent('rkap', 'agent_step', { agent: 'sub:builder', step: 3, max_steps: 12, tool: 'edit_spec' })
      pushAgentEvent('rkap', 'agent_text', { agent: 'sub:builder', step: 3, text: 'menyusun filter' })
    })
    expect(screen.getByTestId('agent-progress')).toHaveTextContent('builder · Langkah 3/12 · memanggil edit_spec')
    expect(screen.getByTestId('agent-interim')).toHaveTextContent('menyusun filter')
    expect(screen.getByTestId('copilot-working')).toHaveAttribute('aria-live', 'off')
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1)
    act(() => clearAgentProgress())
  })

  it('streams deltas into the live bubble: append by offset, ignore duplicates, reset, no live region', async () => {
    const { user, fn } = setup()
    const orig = fn.getMockImplementation()!
    fn.mockImplementation(async (input, init) => (String(input) === '/api/jobs/rkap/chat' && init?.method === 'POST' ? new Promise<Response>(() => {}) : orig(input, init)))
    await user.type(await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' }), 'tulis{Enter}')
    await screen.findByTestId('copilot-working')
    act(() => { pushAgentEvent('rkap', 'agent_step', { agent: 'sub:builder', step: 1, max_steps: 5 }) })
    act(() => { pushAgentDelta('rkap', { agent: 'sub:builder', step: 1, text: 'Halo ', offset: 0 }); pushAgentDelta('rkap', { agent: 'sub:builder', step: 1, text: 'dunia', offset: 5 }) })
    await waitFor(() => expect(screen.getByTestId('agent-stream')).toHaveTextContent('Halo dunia'))
    act(() => { pushAgentDelta('rkap', { agent: 'sub:builder', step: 1, text: 'dunia', offset: 5 }) })
    await new Promise((r) => requestAnimationFrame(() => r(null)))
    expect(screen.getByTestId('agent-stream')).toHaveTextContent(/^Halo dunia$/)
    expect(screen.getByTestId('agent-progress')).toHaveTextContent('builder')
    expect(screen.getByTestId('copilot-working')).toHaveAttribute('aria-live', 'off')
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1)
    act(() => { pushAgentDelta('rkap', { agent: 'sub:builder', step: 1, reset: true, offset: 0 }) })
    await waitFor(() => expect(screen.queryByTestId('agent-stream')).toBeNull())
    act(() => { pushAgentDelta('rkap', { agent: 'sub:builder', step: 1, text: 'Ulang', offset: 0 }) })
    await waitFor(() => expect(screen.getByTestId('agent-stream')).toHaveTextContent(/^Ulang$/))
    act(() => clearAgentProgress())
    await waitFor(() => expect(screen.queryByTestId('agent-stream')).toBeNull())
  })

  it('disables Send while the breaker is open and says why', async () => {
    const { user } = setup({ routes: [{ path: '/api/health', body: { ok: true, user: 'u', model: 'm', llm: { state: 'open', failures: 5, threshold: 5, cooldown_s: 30 } } }] })
    await api.health()
    try {
    await user.type(await screen.findByRole('textbox', { name: 'Pesan untuk co-pilot' }), 'halo')
    expect(screen.getByRole('button', { name: 'Kirim' })).toBeDisabled()
    expect(screen.getByTestId('llm-open')).toHaveTextContent(/tidak tersedia.*30 d/)
    } finally { resetApiCache() }
  })

  it('pages older turns with Tampilkan sebelumnya', async () => {
    const newest: ChatMsg[] = [{ role: 'user', content: 'baru' }, { role: 'assistant', content: 'jawab baru' }]
    const { user, calls } = setup({ routes: [
      { path: /chat\/page\?limit=40&before=2/, body: { messages: [{ role: 'user', content: 'lama' }, { role: 'assistant', content: 'jawab lama' }], total: 4, next_before: null } },
      { path: '/api/jobs/rkap/chat/page', body: { messages: newest, total: 4, next_before: 2 } },
    ] })
    await screen.findByText('jawab baru')
    await user.click(screen.getByRole('button', { name: 'Tampilkan sebelumnya' }))
    expect(await screen.findByText('jawab lama')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Tampilkan sebelumnya' })).toBeNull()
    expect(calls.some((c) => c.url.includes('before=2'))).toBe(true)
  })
})
