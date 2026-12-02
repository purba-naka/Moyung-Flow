import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { FileRef, Job, Profile } from '../api'
import { TooltipProvider } from '../components/ui/tooltip'
import { mockFetch, type Route } from '../test/fetchMock'
import { splitSummary } from '../discovery'
import { DiscoveryPage } from './Discovery'

let seq = 0
const file = (filename: string, kind?: string): FileRef => ({ id: `f${++seq}`, filename, sha256: `disc-${seq}`, kind })
const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [file('rkap.csv', 'csv'), file('lap.xlsx', 'xlsx')], spec_version: 3, pending: [], approvals: {},
  policy: { checkpoints: {} }, runs: [], run_requests: [], running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {},
  last_run_error: null, ...over,
})

const MAP = 'F1|rkap.csv|csv|19 rows|2 columns\n  unit VARCHAR\n  nilai DOUBLE\nfirst rows:\n  Amoniak|41.2'
const PROFILE: Profile = { file: 'F1', ref: 'F1', label: 'rkap.csv', sha256: 'abcdef0123456789', rows: 19, duplicate_rows: 0, key_candidates: [], columns: [{ name: 'unit', type: 'VARCHAR', null: 0, distinct: 3, unique: false }] }

const toolBody = (name: string) => (calls: { url: string; body: unknown }[]) => calls.filter((c) => c.url.endsWith(`/tools/${name}`)).map((c) => c.body)

function setup(j = job(), extra: Route[] = []) {
  const m = mockFetch([
    ...extra,
    { method: 'POST', path: '/api/jobs/rkap/tools/workbook_map', body: { text: MAP } },
    { path: '/api/jobs/rkap/profile', body: PROFILE },
    { method: 'POST', path: '/api/jobs/rkap/tools/sample_data', body: { text: 'unit|nilai\nAmoniak|41.2\nUrea|30\n\ncatatan bebas' } },
    { method: 'POST', path: '/api/jobs/rkap/tools/propose_datasets', body: { text: 'usulan: rkap_bulanan' } },
  ])
  const reload = vi.fn()
  const user = userEvent.setup()
  render(<TooltipProvider><DiscoveryPage job={j} gates={[]} reload={reload} /></TooltipProvider>)
  return { user, reload, ...m }
}

describe('DiscoveryPage', () => {
  it('without files shows the upload empty state and opens the dialog', async () => {
    const { user } = setup(job({ files: [] }))
    expect(screen.getByText('Unggah file dulu')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Unggah file' }))
    expect(await screen.findByRole('dialog', { name: 'Unggah file sumber' })).toBeInTheDocument()
  })

  it('shows the map of the first file with header pills and tabs', async () => {
    setup()
    expect(screen.getByRole('heading', { level: 1, name: 'rkap.csv' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Peta' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('heading', { name: 'Skema kolom' })).toBeInTheDocument()
    expect(screen.getAllByText('19 baris').length).toBeGreaterThan(0)
    expect(screen.queryByLabelText('Region untuk Profil dan Contoh data')).toBeNull()
  })

  it('profile tab calls the profile endpoint with the file as ref', async () => {
    const { user, calls } = setup()
    await user.click(screen.getByRole('tab', { name: 'Profil' }))
    expect(await screen.findByText('baris data')).toBeInTheDocument()
    expect(calls.some((c) => c.url === '/api/jobs/rkap/profile?file=F1&ref=F1')).toBe(true)
  })

  it('sample tab renders pipe text as a table and other text as pre', async () => {
    const { user, calls } = setup()
    await user.click(screen.getByRole('tab', { name: 'Contoh data' }))
    expect(await screen.findByRole('columnheader', { name: 'nilai' })).toBeInTheDocument()
    expect(screen.getByRole('cell', { name: '41.2' })).toHaveClass('text-right')
    expect(screen.getByText('catatan bebas')).toBeInTheDocument()
    expect(toolBody('sample_data')(calls)).toEqual([{ file: 'F1', ref: 'F1', strategy: 'head_tail', n: 20 }])
  })

  it('propose tab shows the tool text', async () => {
    const { user, calls } = setup()
    await user.click(screen.getByRole('tab', { name: 'Usulan dataset' }))
    expect(await screen.findByText('usulan: rkap_bulanan')).toBeInTheDocument()
    expect(toolBody('propose_datasets')(calls)).toEqual([{ file: 'F1' }])
  })

  it('an excel workbook needs a region for profile; typing one loads it', async () => {
    const { user, calls } = setup(job(), [{ method: 'POST', path: '/api/jobs/rkap/tools/workbook_map', body: { text: 'workbook lap.xlsx\n  sheet S1 R1 A1:D20' } }])
    await user.click(screen.getByRole('button', { name: /lap\.xlsx/ }))
    expect(await screen.findByText(/workbook lap\.xlsx/)).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Profil' }))
    expect(screen.getByText('Pilih region')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Region untuk Profil dan Contoh data'), 'F2.S1.R1')
    expect(await screen.findByText('baris data')).toBeInTheDocument()
    expect(calls.some((c) => c.url === '/api/jobs/rkap/profile?file=F2&ref=F2.S1.R1')).toBe(true)
  })

  it.each([
    ['map', 'workbook_map', 'Peta'],
    ['sample', 'sample_data', 'Contoh data'],
  ])('%s tool error is shown as an alert', async (_n, tool, tab) => {
    const { user } = setup(job(), [{ method: 'POST', path: `/api/jobs/rkap/tools/${tool}`, body: { error: `${tool} gagal` } }])
    await user.click(screen.getByRole('tab', { name: tab }))
    expect(await screen.findByRole('alert')).toHaveTextContent(`${tool} gagal`)
  })

  it.each([
    ['map', '/api/jobs/rkap/tools/workbook_map', 'POST', 'Peta'],
    ['profile', '/api/jobs/rkap/profile', 'GET', 'Profil'],
  ])('%s http error shows a retryable error box', async (_n, path, method, tab) => {
    const { user } = setup(job(), [{ method, path, status: 500, body: { detail: 'server error' } }])
    await user.click(screen.getByRole('tab', { name: tab }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('server error')
    expect(within(alert).getByRole('button', { name: 'Coba lagi' })).toBeInTheDocument()
  })

  it('duplicate file names show their refs and the upload button opens the dialog', async () => {
    const { user } = setup(job({ files: [file('a.xlsx'), file('a.xlsx')] }), [{ method: 'POST', path: '/api/jobs/rkap/tools/workbook_map', body: { text: 'x' } }])
    const items = screen.getAllByRole('button', { name: /a\.xlsx/ })
    expect(within(items[0]).getByText('F1')).toBeInTheDocument()
    expect(within(items[1]).getByText('F2')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Unggah' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('a finished upload closes the dialog and reloads', async () => {
    const { user, reload } = setup(job(), [{ method: 'POST', path: /\/files\?role=/, body: { text: 'ok' } }])
    await user.click(screen.getByRole('button', { name: 'Unggah' }))
    await user.upload(document.querySelector('input[type=file]') as HTMLInputElement, new File(['a'], 'b.csv'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})

describe('workbook map table', () => {
  it('splitSummary separates the summary sentence from the header', () => {
    expect(splitSummary('F1 72 sheets. id|name|used')).toEqual({ summary: 'F1 72 sheets.', header: 'id|name|used' })
    expect(splitSummary('F1.S39 Daftar Kapal: 11 tables, 0 headerless blocks. id|range|hdr rows')).toEqual({
      summary: 'F1.S39 Daftar Kapal: 11 tables, 0 headerless blocks.', header: 'id|range|hdr rows',
    })
    expect(splitSummary('id|name|used')).toEqual({ summary: '', header: 'id|name|used' })
  })

  it('the workbook map table has Indonesian headers, numbers right-aligned per column, and a plain summary line', async () => {
    setup(job(), [{ method: 'POST', path: '/api/jobs/rkap/tools/workbook_map', body: { text: 'F1 2 sheets. id|name|used|cells|formula%\nF1.S1|Dashboard|B2:AF43|379|51\nF1.S2|RKAP 2026|B1:AH429|6.4k|37' } }])
    expect(await screen.findByRole('columnheader', { name: 'ID' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Nama' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Area terpakai' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Rumus %' })).toBeInTheDocument()
    expect(screen.getByText('F1 · 2 lembar')).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: /sheets/i })).toBeNull()
    expect(screen.getByRole('columnheader', { name: 'Sel' })).toHaveClass('text-right')
    expect(screen.getByRole('cell', { name: '379' })).toHaveClass('text-right')
    expect(screen.getByRole('cell', { name: '6.4k' })).toHaveClass('text-right')
    expect(screen.getByRole('cell', { name: 'Dashboard' })).not.toHaveClass('text-right')
  })
})
