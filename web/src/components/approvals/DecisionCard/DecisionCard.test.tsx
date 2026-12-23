import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { DecisionCard, type DecisionCardProps } from '.'

const base = (over: Partial<DecisionCardProps> = {}): DecisionCardProps => ({
  title: 'Setujui dataset v3?', summary: '2 langkah baru', open: true, onOpenChange: vi.fn(), ...over,
})

describe('DecisionCard', () => {
  it('folded: a line with title and summary, and nothing inside', () => {
    const onOpenChange = vi.fn()
    render(<DecisionCard {...base({ open: false, onOpenChange, primary: { label: 'Setujui v3', onClick: vi.fn() } })}>bukti</DecisionCard>)
    const toggle = screen.getByRole('button', { name: 'Setujui dataset v3?' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveAccessibleDescription('2 langkah baru')
    expect(screen.queryByText('bukti')).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(1)
    toggle.click()
    expect(onOpenChange).toHaveBeenCalledWith(true)
  })

  it('open: evidence, risk and the answer', async () => {
    const onClick = vi.fn()
    render(<DecisionCard {...base({ meta: 'menahan eksekusi', risk: 'Baseline berubah.', primary: { label: 'Setujui v3', onClick } })}>bukti</DecisionCard>)
    const card = screen.getByRole('article', { name: 'Setujui dataset v3?' })
    // Open, the evidence says what it is about, so that line says what waits for it instead.
    expect(card).toHaveTextContent('menahan eksekusi')
    expect(card).not.toHaveTextContent('2 langkah baru')
    expect(card).toHaveTextContent('Risiko tinggi. Baseline berubah.')
    await userEvent.click(screen.getByRole('button', { name: 'Setujui v3' }))
    expect(onClick).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Minta perbaikan' })).toBeNull()
  })

  it('without an answer or a fix there is no answer bar', () => {
    render(<DecisionCard {...base()}>bukti</DecisionCard>)
    expect(screen.queryByRole('contentinfo')).toBeNull()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('the other answer and the ways to look closer sit in the same bar', () => {
    const no = vi.fn()
    render(<DecisionCard {...base({ secondary: { label: 'Tolak', onClick: no }, tools: <button type="button">Rincian</button>, primary: { label: 'Setujui v3', onClick: vi.fn() } })} />)
    screen.getByRole('button', { name: 'Tolak' }).click()
    expect(no).toHaveBeenCalledOnce()
    expect(screen.getByRole('button', { name: 'Rincian' })).toBeInTheDocument()
  })

  it('busy blocks both answers', () => {
    render(<DecisionCard {...base({ busy: true, onRequestFix: vi.fn(), primary: { label: 'Setujui v3', onClick: vi.fn() } })} />)
    expect(screen.getByRole('button', { name: 'Mengirim...' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Minta perbaikan' })).toBeDisabled()
  })

  it('asking for a fix: focus goes to the note, an empty note cannot be sent, Escape goes back', async () => {
    const user = userEvent.setup()
    const onRequestFix = vi.fn()
    render(<DecisionCard {...base({ onRequestFix, primary: { label: 'Setujui v3', onClick: vi.fn() } })} />)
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

  it('works by keyboard, and what was typed survives folding', async () => {
    const user = userEvent.setup()
    function Host() {
      const [open, setOpen] = useState(true)
      return <DecisionCard {...base({ open, onOpenChange: setOpen })}><input aria-label="Jawaban" /></DecisionCard>
    }
    render(<Host />)
    await user.type(screen.getByRole('textbox', { name: 'Jawaban' }), 'ton')
    await user.tab({ shift: true })
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('textbox', { name: 'Jawaban' })).toBeNull()
    await user.keyboard(' ')
    expect(screen.getByRole('textbox', { name: 'Jawaban' })).toHaveValue('ton')
  })
})
