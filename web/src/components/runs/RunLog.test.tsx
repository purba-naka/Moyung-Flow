import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setToastSink } from '@/lib'
import { TooltipProvider } from '@/components/ui/tooltip'
import { RunLog } from './RunLog'

afterEach(() => setToastSink(null))

const TEXT = [
  'run v3 ok 2026-11-30T10:00:00Z',
  '  wrote hasil -> out/hasil.csv 12 rows',
  '  check not_null passed',
  '  check positif failed: 3 rows',
  '  verify: partial drift excluded',
  '',
  'earlier runs:',
  '  2026-11-29T10:00:00Z v2 failed 0.5s',
  '  2026-11-28T10:00:00Z v1 ok 0.4s',
].join('\r\n')

const renderLog = (text = TEXT) => render(<TooltipProvider><RunLog text={text} filename="run-rkap-v3.txt" /></TooltipProvider>)

describe('RunLog', () => {
  it('renders sections with highlighted tokens and hides history until expanded', async () => {
    const user = userEvent.setup()
    const { container } = renderLog()
    expect(screen.getByText('run-rkap-v3.txt')).toBeInTheDocument()
    expect(screen.getByText('passed')).toHaveClass('text-success')
    expect(screen.getByText('failed')).toHaveClass('text-error')
    expect(screen.getByText('partial')).toHaveClass('text-warning')
    expect(screen.getByText('->')).toHaveClass('text-t3/60')
    expect(screen.getByText('12')).toHaveClass('text-agent')
    expect(screen.getByText('2026-11-30T10:00:00Z')).toHaveClass('text-t3/70')
    const hist = screen.getByRole('button', { name: /run sebelumnya \(2\)/ })
    expect(hist).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('v2')).toBeNull()
    await user.click(hist)
    expect(hist).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('v2')).toBeInTheDocument()
    expect(container.querySelectorAll('pre')).toHaveLength(2)
  })

  it('toggles wrap', async () => {
    const user = userEvent.setup()
    renderLog()
    const btn = screen.getByRole('button', { name: 'Wrap text' })
    expect(btn).toHaveAttribute('aria-pressed', 'true')
    await user.click(btn)
    expect(btn).toHaveAttribute('aria-pressed', 'false')
  })

  it('indented text before any title starts its own section', () => {
    renderLog('  orphan line')
    expect(screen.getByText(/orphan line/)).toHaveClass('font-semibold')
  })

  it.each([
    [true, 'Laporan disalin', undefined],
    [false, 'Gagal menyalin', true],
  ])('copy success=%s toasts %s', async (ok, text, error) => {
    const writeText = vi.fn(() => (ok ? Promise.resolve() : Promise.reject(new Error('x'))))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const sink = vi.fn()
    setToastSink(sink)
    renderLog()
    fireEvent.click(screen.getByRole('button', { name: 'Salin laporan' }))
    await waitFor(() => expect(sink).toHaveBeenCalledWith({ text, error }))
    expect(writeText).toHaveBeenCalledWith(TEXT)
  })

  it('download creates a text blob link with the file name', () => {
    const create = vi.fn(() => 'blob:x')
    const revoke = vi.fn()
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('run-rkap-v3.txt')
    })
    renderLog()
    fireEvent.click(screen.getByRole('button', { name: 'Unduh laporan' }))
    expect(create).toHaveBeenCalledWith(expect.any(Blob))
    expect(click).toHaveBeenCalled()
    expect(revoke).toHaveBeenCalledWith('blob:x')
  })
})
