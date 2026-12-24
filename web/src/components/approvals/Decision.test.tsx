import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Decision, type DecisionProps } from './Decision'

const base = (over: Partial<DecisionProps> = {}): DecisionProps => ({ title: 'Setujui pipeline v3?', about: 'Perubahan sejak v2.', ...over })

describe('Decision', () => {
  it('question, what it is about, risk, evidence and the answer', async () => {
    const onClick = vi.fn()
    render(<Decision {...base({ risk: 'Baseline berubah.', primary: { label: 'Setujui v3', onClick } })}>bukti</Decision>)
    const card = screen.getByRole('article', { name: 'Setujui pipeline v3?' })
    expect(card).toHaveAccessibleDescription('Perubahan sejak v2.')
    expect(card).toHaveTextContent('Risiko tinggi. Baseline berubah.')
    expect(card).toHaveTextContent('bukti')
    await userEvent.click(screen.getByRole('button', { name: 'Setujui v3' }))
    expect(onClick).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Minta perbaikan' })).toBeNull()
  })

  it('answered inside the evidence: no buttons of its own', () => {
    render(<Decision {...base()}>bukti</Decision>)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('the other answer and the ways to look closer', () => {
    const no = vi.fn()
    render(<Decision {...base({ secondary: { label: 'Tolak', onClick: no }, tools: <button type="button">Rincian</button>, primary: { label: 'Setujui v3', onClick: vi.fn() } })} />)
    screen.getByRole('button', { name: 'Tolak' }).click()
    expect(no).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Rincian' })).toBeInTheDocument()
  })

  it('busy blocks every answer', () => {
    render(<Decision {...base({ busy: true, onRequestFix: vi.fn(), secondary: { label: 'Tolak', onClick: vi.fn() }, primary: { label: 'Setujui v3', onClick: vi.fn() } })} />)
    for (const name of ['Mengirim...', 'Tolak', 'Minta perbaikan']) expect(screen.getByRole('button', { name })).toBeDisabled()
  })

  it('asking for a fix: focus goes to the note, an empty note cannot be sent, Escape goes back', async () => {
    const user = userEvent.setup()
    const onRequestFix = vi.fn()
    render(<Decision {...base({ onRequestFix, primary: { label: 'Setujui v3', onClick: vi.fn() } })} />)
    await user.click(screen.getByRole('button', { name: 'Minta perbaikan' }))
    const note = screen.getByRole('textbox', { name: 'Apa yang perlu diperbaiki?' })
    expect(note).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Setujui v3' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Lanjut ke Co-pilot' })).toBeDisabled()
    await user.type(note, '  kurangi diskon ')
    await user.keyboard('{Escape}')
    expect(screen.getByRole('button', { name: 'Minta perbaikan' })).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Minta perbaikan' }))
    await user.click(screen.getByRole('button', { name: 'Lanjut ke Co-pilot' }))
    expect(onRequestFix).toHaveBeenCalledWith('kurangi diskon')
  })
})
