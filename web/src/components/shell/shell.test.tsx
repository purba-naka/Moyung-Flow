import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Job, RunSummary } from '../../api'
import { Rail } from './Rail'
import { TopLine } from './TopLine'
import { TopActions, TopActionsSlot } from './slot'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'rkap', title: 'RKAP', files: [], spec_version: 3, pending: [], approvals: {}, policy: { checkpoints: {} }, runs: [], run_requests: [],
  running: false, watch: null, loads: [], planned: null, has_ml: false, editor_usage: {}, last_run_error: null, ...over,
})
const line = (j: Job) => render(<TooltipProvider><TopLine id="rkap" job={j} tab="flow" slotRef={() => {}} /></TooltipProvider>)

beforeEach(() => { localStorage.clear(); location.hash = '#/rkap/flow' })

describe('TopLine', () => {
  it('shows the version and links the last run', () => {
    line(job({ runs: [{ at: '2026-11-30T10:00:00Z', ref: 'v3', status: 'partial', seconds: 1, rows: {}, checks_failed: [], blocked: ['hasil'], drift: '' } satisfies RunSummary] }))
    expect(screen.getByText('spec v3')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Eksekusi terakhir v3: 1 output dilewati' })).toHaveAttribute('href', '#/rkap/runs')
  })

  it('says when there is no spec and no run', () => {
    line(job({ spec_version: null }))
    expect(screen.getByText('belum ada spec')).toBeInTheDocument()
    expect(screen.getByText('belum pernah dijalankan')).toBeInTheDocument()
  })

  it('a rejected last run is a chip whose popover explains it and links to approvals', async () => {
    line(job({ last_run_error: { at: '2026-11-30T10:00:00Z', text: 'gate after_spec belum disetujui' } }))
    await userEvent.click(screen.getByRole('button', { name: /Eksekusi terakhir ditolak moyung/ }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Eksekusi terakhir ditolak moyung')
    expect(alert).toHaveTextContent('gate after_spec belum disetujui')
    expect(within(alert).getByRole('link', { name: 'Buka Persetujuan' })).toHaveAttribute('href', '#/rkap/approvals')
  })
})

describe('Rail', () => {
  const rail = () => render(<TooltipProvider><Rail job="rkap" tab="flow" pending={2} user="budi" /></TooltipProvider>)

  it('groups the seven pages by stage and marks the current one', () => {
    rail()
    const nav = screen.getByRole('navigation', { name: 'Halaman proyek' })
    expect(within(nav).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Data', 'Susun', 'Jalankan', 'Kirim'])
    expect(within(nav).getAllByRole('link')).toHaveLength(7)
    expect(within(nav).getByRole('link', { name: 'Alur' })).toHaveAttribute('aria-current', 'page')
    expect(within(nav).getByRole('link', { name: 'Persetujuan' })).toHaveAccessibleDescription('Menunggu 2 persetujuan')
  })

  it('collapses, keeps every name, and remembers the choice', async () => {
    localStorage.setItem('mf-flag:rail', '1')
    const { unmount } = rail()
    await userEvent.click(screen.getByRole('button', { name: 'Ciutkan menu' }))
    expect(screen.getByRole('link', { name: 'Pengetahuan' })).toBeInTheDocument()
    unmount()
    rail()
    expect(screen.getByRole('button', { name: 'Lebarkan menu' })).toBeInTheDocument()
  })
})

describe('TopActions', () => {
  it('renders in the slot of the shell, or in place without one', () => {
    function Shell() {
      const [slot, setSlot] = useState<HTMLElement | null>(null)
      return <TopActionsSlot.Provider value={slot}><div data-testid="slot" ref={setSlot} /><TopActions><button>Aksi</button></TopActions></TopActionsSlot.Provider>
    }
    const { unmount } = render(<Shell />)
    expect(within(screen.getByTestId('slot')).getByRole('button', { name: 'Aksi' })).toBeInTheDocument()
    unmount()
    render(<TopActions><button>Aksi</button></TopActions>)
    expect(screen.getByRole('button', { name: 'Aksi' })).toBeInTheDocument()
  })
})
