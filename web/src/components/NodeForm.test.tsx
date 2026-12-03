import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { NodeInfo } from '../api'
import { ListInput, NodeForm, type Step } from './NodeForm'

const INFO: NodeInfo = {
  name: 'filter', doc: 'Keep rows that match.\nMore text.', min_inputs: 1, max_inputs: 1,
  schema: {
    type: 'object', required: ['where', 'by'],
    properties: {
      where: { type: 'string', description: 'SQL predicate' },
      limit: { type: 'integer', default: 10 },
      ratio: { type: 'number' },
      keep: { type: 'boolean', default: true },
      how: { enum: ['inner', 'left'], default: 'inner' },
      by: { type: 'array', items: { type: 'string' } },
      ids: { type: 'array', items: { type: 'integer' } },
      opts: { type: 'object', default: { a: 1 } },
      rows: { type: 'array', items: { type: 'object' } },
      alias: { anyOf: [{ type: 'string' }, { type: 'null' }], default: null, description: 'optional alias' },
      mode: { $ref: '#/$defs/Mode' },
      level: { enum: [1, 2, 3] },
    },
    $defs: { Mode: { enum: ['replace', 'append'] } },
  },
}

const STEP: Step = { id: 'clean', node: 'filter', inputs: ['rkap'], config: { where: 'nilai > 0', by: ['unit'], opts: { a: 2 } } }

function setup(onSave = vi.fn<(s: Step, note: string) => Promise<string | null>>(async () => null), step = STEP, info = INFO) {
  const user = userEvent.setup()
  render(<NodeForm step={step} info={info} onSave={onSave} />)
  return { user, onSave, save: () => screen.getByRole('button', { name: 'Simpan versi baru' }), cancel: () => screen.getByRole('button', { name: 'Batal' }) }
}

describe('NodeForm controls', () => {
  it('shows the first doc line and the input count hint', () => {
    setup()
    expect(screen.getByText('Keep rows that match.')).toBeInTheDocument()
    expect(screen.queryByText(/More text/)).toBeNull()
    expect(screen.getByText('Tabel yang dibaca step ini (1).')).toBeInTheDocument()
  })

  it.each([
    [1, null, '(1+)'],
    [2, 3, '(2-3)'],
  ])('input hint for min=%i max=%s is %s', (min, max, txt) => {
    setup(undefined, STEP, { ...INFO, min_inputs: min, max_inputs: max })
    expect(screen.getByText(`Tabel yang dibaca step ini ${txt}.`)).toBeInTheDocument()
  })

  it.each([
    ['where *', 'textbox', 'nilai > 0'],
    ['limit', 'spinbutton', ''],
    ['ratio', 'spinbutton', ''],
    ['alias', 'textbox', ''],
  ])('%s renders a %s with value %j', (label, role, value) => {
    setup()
    const el = screen.getByRole(role, { name: label })
    expect(el).toHaveValue(role === 'spinbutton' ? null : value)
  })

  it('required fields get a star and optional ones do not', () => {
    setup()
    expect(screen.getByLabelText('where *')).toBeInTheDocument()
    expect(screen.getByLabelText('by *')).toBeInTheDocument()
    expect(screen.getByLabelText('limit')).toBeInTheDocument()
  })

  it('default values become placeholders', () => {
    setup()
    expect(screen.getByLabelText('limit')).toHaveAttribute('placeholder', 'default 10')
    expect(screen.getByLabelText('opts')).toHaveAttribute('placeholder', '{"a":1}')
    expect(screen.getByLabelText('rows')).toHaveAttribute('placeholder', 'JSON')
    expect(screen.getByRole('option', { name: '(default inner)' })).toBeInTheDocument()
  })

  it('enum and $ref enum render selects with every option', () => {
    setup()
    expect(screen.getByRole('combobox', { name: 'how' })).toHaveValue('')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(expect.arrayContaining(['inner', 'left', 'replace', 'append', '(kosong)']))
    expect(screen.getByRole('combobox', { name: 'mode' })).toBeInTheDocument()
  })

  it('boolean renders a checkbox that uses the default', () => {
    setup()
    expect(screen.getByRole('checkbox', { name: 'keep' })).toBeChecked()
    expect(screen.getByText('default true')).toBeInTheDocument()
  })

  it('list[str] renders chips; object renders JSON text', () => {
    setup()
    expect(screen.getByRole('button', { name: 'hapus unit' })).toBeInTheDocument()
    expect(screen.getByLabelText('opts')).toHaveValue('{"a":2}')
    expect(screen.getByText('SQL predicate')).toBeInTheDocument()
    expect(screen.getByText('optional alias')).toBeInTheDocument()
  })

  it('BUG-F005: the inputs list has an accessible name', () => {
    setup()
    expect(screen.getByRole('textbox', { name: 'inputs' })).toBeInTheDocument()
  })
})

describe('NodeForm saving', () => {
  it('Save and Cancel are disabled until something changes', async () => {
    const { user, save, cancel } = setup()
    expect(save()).toBeDisabled()
    expect(cancel()).toBeDisabled()
    await user.type(screen.getByLabelText('where *'), ' AND unit IS NOT NULL')
    expect(save()).toBeEnabled()
    expect(cancel()).toBeEnabled()
  })

  it('sends merged config, inputs and a default note', async () => {
    const { user, onSave, save } = setup()
    await user.clear(screen.getByLabelText('where *'))
    await user.type(screen.getByLabelText('where *'), 'x = 1')
    await user.type(screen.getByLabelText('limit'), '25')
    await user.type(screen.getByLabelText('ratio'), '0.5')
    await user.click(screen.getByRole('checkbox', { name: 'keep' }))
    await user.selectOptions(screen.getByRole('combobox', { name: 'how' }), 'left')
    await user.type(screen.getByLabelText('by *'), 'bulan{Enter}')
    await user.type(screen.getByLabelText('ids'), '3,4{Enter}')
    await user.clear(screen.getByLabelText('opts'))
    await user.click(screen.getByLabelText('opts'))
    await user.paste('{"a": 3}')
    await user.click(save())
    expect(onSave).toHaveBeenCalledWith({
      id: 'clean', node: 'filter', inputs: ['rkap'],
      config: { where: 'x = 1', by: ['unit', 'bulan'], opts: { a: 3 }, limit: 25, ratio: 0.5, keep: false, how: 'left', ids: [3, 4] },
    }, 'ubah filter clean dari inspector')
  })

  it('uses the typed version note', async () => {
    const { user, onSave, save } = setup()
    await user.type(screen.getByLabelText('limit'), '5')
    await user.type(screen.getByLabelText('Catatan versi'), '  batasi baris  ')
    await user.click(save())
    expect(onSave).toHaveBeenCalledWith(expect.anything(), 'batasi baris')
  })

  it('clearing fields removes keys; an emptied JSON field is dropped', async () => {
    const { user, onSave, save } = setup()
    await user.clear(screen.getByLabelText('opts'))
    await user.type(screen.getByLabelText('limit'), '5')
    await user.clear(screen.getByLabelText('limit'))
    await user.selectOptions(screen.getByRole('combobox', { name: 'how' }), 'left')
    await user.selectOptions(screen.getByRole('combobox', { name: 'how' }), '')
    await user.click(save())
    expect(onSave.mock.calls[0][0].config).toEqual({ where: 'nilai > 0', by: ['unit'] })
  })

  it('a required list keeps an empty array when its last chip is removed', async () => {
    const { user, onSave, save } = setup()
    await user.click(screen.getByRole('button', { name: 'hapus unit' }))
    await user.click(save())
    expect(onSave.mock.calls[0][0].config.by).toEqual([])
  })

  it('invalid JSON shows an alert and does not call onSave', async () => {
    const { user, onSave, save } = setup()
    await user.clear(screen.getByLabelText('opts'))
    await user.type(screen.getByLabelText('opts'), 'not json')
    await user.click(save())
    expect(screen.getByRole('alert')).toHaveTextContent('opts: JSON tidak valid')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows the server error returned by onSave', async () => {
    const { user, save } = setup(vi.fn(async () => 'step clean: column "x" not found'))
    await user.type(screen.getByLabelText('limit'), '5')
    await user.click(save())
    expect(await screen.findByRole('alert')).toHaveTextContent('step clean: column "x" not found')
  })

  it('shows a busy label while saving', async () => {
    let release!: (v: string | null) => void
    const { user, save } = setup(vi.fn(() => new Promise<string | null>((r) => { release = r })))
    await user.type(screen.getByLabelText('limit'), '5')
    await user.click(save())
    expect(screen.getByRole('button', { name: 'Menyimpan...' })).toBeDisabled()
    release(null)
    expect(await screen.findByRole('button', { name: 'Simpan versi baru' })).toBeInTheDocument()
  })

  it('Cancel restores the original values and clears the error', async () => {
    const { user, save, cancel } = setup()
    await user.clear(screen.getByLabelText('opts'))
    await user.type(screen.getByLabelText('opts'), '{{bad')
    await user.clear(screen.getByLabelText('where *'))
    await user.click(save())
    expect(screen.getByRole('alert')).toBeInTheDocument()
    await user.click(cancel())
    expect(screen.getByLabelText('where *')).toHaveValue('nilai > 0')
    expect(screen.getByLabelText('opts')).toHaveValue('{"a":2}')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(save()).toBeDisabled()
  })

  it('BUG-F006: choosing a numeric enum value saves a number, not a string', async () => {
    const { user, onSave, save } = setup()
    await user.selectOptions(screen.getByRole('combobox', { name: 'level' }), '2')
    await user.click(save())
    expect(onSave.mock.calls[0][0].config.level).toBe(2)
  })
})

function ListHarness({ initial = [] as string[] }) {
  const [v, setV] = useState(initial)
  return <><ListInput id="li" value={v} onChange={setV} /><label htmlFor="li">daftar</label><output>{JSON.stringify(v)}</output></>
}

describe('ListInput', () => {
  it.each([
    ['a{Enter}', ['a']],
    ['a,b,', ['a', 'b']],
    ['a{Enter}a{Enter}', ['a']],
    ['   {Enter}', []],
    ['  x  {Enter}', ['x']],
  ])('typing %j yields %j', async (keys, want) => {
    const user = userEvent.setup()
    render(<ListHarness />)
    await user.type(screen.getByLabelText('daftar'), keys)
    expect(screen.getByRole('status')).toHaveTextContent(JSON.stringify(want))
  })

  it('Backspace on an empty draft removes the last chip; blur commits the draft', async () => {
    const user = userEvent.setup()
    render(<ListHarness initial={['a', 'b']} />)
    const input = screen.getByLabelText('daftar')
    await user.type(input, '{Backspace}')
    expect(screen.getByRole('status')).toHaveTextContent('["a"]')
    await user.type(input, 'c')
    await user.tab()
    expect(screen.getByRole('status')).toHaveTextContent('["a","c"]')
  })

  it('remove buttons are named per chip and placeholder only shows when empty', async () => {
    const user = userEvent.setup()
    render(<ListHarness initial={['a']} />)
    expect(screen.getByLabelText('daftar')).toHaveAttribute('placeholder', '')
    await user.click(screen.getByRole('button', { name: 'hapus a' }))
    expect(screen.getByLabelText('daftar')).toHaveAttribute('placeholder', 'ketik lalu Enter')
  })
})

describe('NodeForm when the spec changes underneath', () => {
  const NEWER: Step = { ...STEP, config: { ...STEP.config, where: 'nilai > 5' } }
  function live(onDirtyChange = vi.fn()) {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => null)
    const view = render(<NodeForm step={STEP} info={INFO} onSave={onSave} onDirtyChange={onDirtyChange} />)
    const update = (s: Step) => view.rerender(<NodeForm step={s} info={INFO} onSave={onSave} onDirtyChange={onDirtyChange} />)
    return { user, update, onSave, onDirtyChange, where: () => screen.getByLabelText(/^where/) as HTMLInputElement }
  }

  it('an untouched form follows the new version', () => {
    const { update, where } = live()
    update(NEWER)
    expect(where()).toHaveValue('nilai > 5')
    expect(screen.queryByText(/sejak Anda mulai mengedit/)).toBeNull()
  })

  it('keeps unsaved edits, warns, and can load the newer version on request', async () => {
    const { user, update, where, onDirtyChange } = live()
    await user.clear(where()); await user.type(where(), 'nilai > 1')
    expect(onDirtyChange).toHaveBeenLastCalledWith(true)
    update(NEWER)
    expect(where()).toHaveValue('nilai > 1')
    expect(screen.getByText(/sejak Anda mulai mengedit/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Muat versi terbaru' }))
    expect(where()).toHaveValue('nilai > 5')
    expect(screen.queryByText(/sejak Anda mulai mengedit/)).toBeNull()
    expect(onDirtyChange).toHaveBeenLastCalledWith(false)
  })

  it('after a successful save the form is clean again, without a stale warning', async () => {
    const { user, update, where, onSave } = live()
    await user.clear(where()); await user.type(where(), 'nilai > 1')
    await user.click(screen.getByRole('button', { name: 'Simpan versi baru' }))
    expect(onSave).toHaveBeenCalledOnce()
    update({ ...STEP, config: { ...STEP.config, where: 'nilai > 1' } })
    expect(screen.getByRole('button', { name: 'Simpan versi baru' })).toBeDisabled()
    expect(screen.queryByText(/sejak Anda mulai mengedit/)).toBeNull()
  })
})
