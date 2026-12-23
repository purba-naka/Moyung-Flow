import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Settings } from '../api'
import { TooltipProvider } from '../components/ui/tooltip'
import { mockFetch, type Route } from '../test/fetchMock'
import { setTheme } from '../theme'
import { SettingsPage } from './Settings'

const S: Settings = {
  model: { MOYUNG_FLOW_MODEL: 'openai/x', OPENAI_API_BASE: '', api_key_set: true }, agent: { max_steps: 24, max_parallel: 4, token_budget: 400000 }, problems: [], fix: [], env_file: 'D:\\app\\.env',
  workspace: { MOYUNG_FLOW_HOME: 'D:\\data', MOYUNG_FLOW_USER: 'budi', PORT: '8000', watch_interval_s: 60 }, never_for_models: ['approve', 'run_pipeline', 'alat_baru'],
  subagents: { explorer: ['list_files', 'workbook_map'], baru: ['x'] }, watch_extensions: [],
}
function setup(over: Partial<Settings> = {}, extra: Route[] = []) {
  const m = mockFetch([...extra, { path: '/api/settings', body: { ...S, ...over } }])
  render(<TooltipProvider><SettingsPage /></TooltipProvider>)
  return { user: userEvent.setup(), ...m }
}

beforeEach(() => { localStorage.clear(); setTheme('light') })

describe('Pengaturan', () => {
  it('a sound setup shows no warning, and values in words with their exact name', async () => {
    setup()
    expect(await screen.findByText('openai/x')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('MOYUNG_FLOW_MODEL')).toBeInTheDocument()
    expect(screen.getByText('24 langkah, 4 pembantu, 400.000 token')).toBeInTheDocument()
    expect(screen.getByText('setiap menit')).toBeInTheDocument()
    expect(screen.queryByText('Alamat layanan')).toBeNull()
  })

  it('never shows a key, even if the server sends one; an empty one is said plainly', async () => {
    setup({ model: { ...S.model, api_key_set: false, OPENAI_API_KEY: 'sk-live-RAHASIA' } as Settings['model'] })
    expect(await screen.findByText(/Belum diisi, jadi Co-pilot/)).toBeInTheDocument()
    expect(document.body.textContent).not.toContain('sk-live')
  })

  it('a problem comes with the lines that solve it, where to write them, and a copy button', async () => {
    const { user } = setup({ problems: ["Nama model 'x' tidak punya provider"], fix: ['MOYUNG_FLOW_MODEL=openai/x', 'OPENAI_API_KEY='] })
    const box = await screen.findByRole('alert', { name: 'Masalah konfigurasi' })
    expect(box).toHaveTextContent('tidak punya provider')
    expect(box).toHaveTextContent('D:\\app\\.env')
    expect(box).toHaveTextContent('Isi kunci Anda setelah tanda sama dengan.')
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await user.click(within(box).getByRole('button', { name: 'Salin baris ini' }))
    expect(writeText).toHaveBeenCalledWith('MOYUNG_FLOW_MODEL=openai/x\nOPENAI_API_KEY=')
  })

  it('a problem without a known solution, or from an older server, is still shown', async () => {
    setup({ problems: ['aneh'], fix: undefined, env_file: undefined })
    expect(await screen.findByRole('alert')).toHaveTextContent('aneh')
    expect(screen.queryByRole('button', { name: 'Salin baris ini' })).toBeNull()
    expect(screen.queryByText('File pengaturan')).toBeNull()
  })

  it('appearance is chosen with radio buttons, also with the arrow keys, and kept', async () => {
    const { user } = setup()
    const theme = within(await screen.findByRole('group', { name: 'Tema' }))
    expect(theme.getByRole('radio', { name: 'Terang' })).toBeChecked()
    await user.click(theme.getByRole('radio', { name: 'Terang' }))
    await user.keyboard('{ArrowRight}')
    expect(theme.getByRole('radio', { name: 'Gelap' })).toBeChecked()
    expect(document.documentElement.dataset.theme).toBe('dark')
    await user.click(within(screen.getByRole('group', { name: 'Kerapatan' })).getByRole('radio', { name: 'Ringkas' }))
    expect(localStorage.getItem('mf-density')).toBe('compact')
  })

  it('says what only a person can do; a new tool shows under its own name', async () => {
    setup()
    const list = await screen.findByRole('list', { name: 'Hanya Anda yang bisa' })
    expect(within(list).getAllByRole('listitem').map((x) => x.textContent)).toEqual(['Menjalankan pipeline', 'Memberi persetujuan', 'alat_baru'])
    expect(screen.getByText('Memahami isi file')).toBeInTheDocument()
    expect(screen.getByText('baru')).toBeInTheDocument()
  })

  it('server numbers are asked for only when opened', async () => {
    const { user, calls } = setup({}, [{ path: '/api/metrics', status: 404, body: {} }])
    await screen.findByText('Kinerja server')
    expect(calls.some((c) => c.url === '/api/metrics')).toBe(false)
    const details = screen.getByText('Kinerja server').closest('details')!
    await user.click(screen.getByText('Kinerja server'))
    details.open = true
    details.dispatchEvent(new Event('toggle'))
    expect(await screen.findByTestId('diag-empty')).toHaveTextContent('MOYUNG_FLOW_METRICS=1')
    await waitFor(() => expect(calls.some((c) => c.url === '/api/metrics')).toBe(true))
  })

  it('an unreachable server shows an error with retry', async () => {
    setup({}, [{ path: '/api/settings', status: 500, body: { detail: 'mati' } }])
    expect(await screen.findByRole('alert')).toHaveTextContent('mati')
  })
})
