import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReactFlowProvider } from '@xyflow/react'
import { describe, expect, it, vi } from 'vitest'
import type { Profile } from '../api'
import { confirm } from '../confirm'
import { FlowNode, type FlowNodeData, type FlowNodeProps } from './FlowNode'
import { Markdown } from './Markdown'
import { ProfileTable } from './ProfileTable'
import { ConfirmHost } from './confirm'
import { Tip } from './tip'
import { TooltipProvider } from './ui/tooltip'

function renderNode(data: FlowNodeData, selected = false) {
  const props = { id: 'n1', data, selected, type: 'flow', dragging: false, zIndex: 0, isConnectable: false, positionAbsoluteX: 0, positionAbsoluteY: 0 } as unknown as FlowNodeProps
  return render(<TooltipProvider><ReactFlowProvider><FlowNode {...props} /></ReactFlowProvider></TooltipProvider>)
}

describe('FlowNode', () => {
  it.each([
    [{ kind: 'source csv', category: 'source', subkind: 'csv', label: 'rkap', status: 'ok', rows: 1234 }, 'Sumber · csv, rkap, Berhasil, 1.234 baris'],
    [{ kind: 'step', category: 'step', subkind: 'filter', label: 'clean', status: 'failed' }, 'Transformasi · filter, clean, Gagal'],
    [{ kind: 'check', category: 'check', subkind: 'check', label: 'nn', status: 'blocked' }, 'Validasi, nn, Dilewati'],
    [{ kind: 'output', category: 'output', subkind: 'output', label: 'hasil', status: 'waiting' }, 'Keluaran, hasil, Menunggu persetujuan'],
    [{ kind: 'load', category: 'load', subkind: 'load', label: 'DW.T' }, 'Muat, DW.T, Belum dijalankan'],
    [{ kind: 'x', label: 'plain' }, 'Transformasi, plain, Belum dijalankan'],
    [{ kind: 'ml', category: 'ml', subkind: 'ml', label: 'ml', rows: 0 }, 'ML, ml, Belum dijalankan, 0 baris'],
  ] as [FlowNodeData, string][])('aria-label for %j is %j', (data, label) => {
    renderNode(data)
    expect(screen.getByRole('group', { name: label })).toBeInTheDocument()
  })

  it.each([
    [0, 1, 0, 1],
    [1, 1, 1, 1],
    [2, 1, 2, 1],
    [1, 0, 1, 0],
  ] as const)('inputs=%i outputs=%i renders %i target and %i source handles', (inputs, outputs, t, s) => {
    const { container } = renderNode({ kind: 'k', label: 'x', inputs, outputs })
    expect(container.querySelectorAll('.react-flow__handle.target')).toHaveLength(t)
    expect(container.querySelectorAll('.react-flow__handle.source')).toHaveLength(s)
    const ids = [...container.querySelectorAll('.react-flow__handle.target')].map((h) => h.getAttribute('data-handleid'))
    expect(ids).toEqual(Array.from({ length: t }, (_, i) => `in-${i}`))
  })

  it.each([
    [true, 'failed', ['sel', 'st-failed', 'detailed']],
    [false, 'blocked', ['st-blocked', 'detailed']],
  ] as const)('selected=%s status=%s has classes %j', (selected, status, classes) => {
    renderNode({ kind: 'check', category: 'check', label: 'nn', status }, selected)
    const el = screen.getByRole('group')
    for (const c of classes) expect(el).toHaveClass(c)
    expect(el).toHaveAttribute('data-category', 'check')
    if (!selected) expect(el).not.toHaveClass('sel')
  })

  it('data and operations are drawn differently: sheet, stamp + sheet, check, tag', () => {
    for (const [category, shape] of [['source', 'k-sheet'], ['step', 'k-step'], ['check', 'k-check'], ['output', 'k-tag'], ['load', 'k-tag'], ['ml', 'k-sheet']] as const) {
      const { unmount } = renderNode({ kind: category, category, label: category })
      const el = screen.getByRole('group')
      expect([...el.classList].sort()).toEqual(['detailed', 'fnode', shape, 'st-idle'].sort())
      expect(!!el.querySelector('.op-mark')).toBe(category === 'step')
      unmount()
    }
  })

  it('a step shows its operation, rule and row change beside a sheet with its first columns', () => {
    renderNode({
      kind: 'step', category: 'step', subkind: 'filter', label: 'ada', detail: 'kondisi: Qty > 0', rows: 56, status: 'ok', density: 'detailed',
      lines: [{ text: 'kondisi: Qty > 0' }], delta: { from: 60, to: 56, dropped: '−4 baris (6,7%)' }, metrics: { seconds: 0.01, columns: 4 },
      columns: [['Item', 'VARCHAR'], ['Qty', 'BIGINT'], ['Tanggal', 'TIMESTAMP']],
    })
    const el = screen.getByRole('group')
    expect(within(el).getByText('ada')).toBeInTheDocument()
    expect(within(el).getByText('Saring')).toBeInTheDocument()
    expect(within(el).getByText('Qty > 0')).toHaveAttribute('title', 'Qty > 0')
    expect(within(el).getByText('−4 baris')).toBeInTheDocument()
    expect([...el.querySelectorAll('.ncol')].map((c) => c.textContent)).toEqual(['Itemabc', 'Qty123', 'Tanggaltgl'])
    expect(within(el).getByText('56 baris')).toBeInTheDocument()
    expect(within(el).getByText('4 kolom')).toBeInTheDocument()
  })

  it('a join shows no row change: its rows in are the sum of two tables', () => {
    renderNode({ kind: 'step', category: 'step', subkind: 'join', label: 'j', inputs: 2, rows: 4, status: 'ok', delta: { from: 7, to: 4 } })
    expect(screen.getByRole('group').querySelector('.op-diff')).toBeNull()
  })

  it('a successful table says nothing about its state; other states say it in words', () => {
    const { unmount } = renderNode({ kind: 'step', category: 'step', label: 'a', status: 'ok', rows: 3 })
    expect(screen.queryByText('Berhasil')).toBeNull()
    unmount()
    for (const [status, text] of [['failed', 'Gagal'], ['running', 'Berjalan'], ['blocked', 'Dilewati'], ['idle', 'Belum dijalankan']] as const) {
      const r = renderNode({ kind: 'step', category: 'step', label: 'a', status })
      expect(screen.getByText(text, { selector: '.nstate' })).toBeInTheDocument()
      r.unmount()
    }
  })

  it('a failed check says why, right under its name', () => {
    renderNode({ kind: 'check', category: 'check', label: 'few', status: 'failed', rows: 8, lines: [{ text: 'row_count ≥ 10' }, { text: 'diharapkan ≥ 10 · aktual 2', tone: 'error' }] })
    expect(screen.getByText('diharapkan ≥ 10 · aktual 2')).toHaveClass('stamp-why')
    expect(screen.getByRole('group', { name: 'Validasi, few, Gagal, 8 baris bermasalah' })).toBeInTheDocument()
  })

  it('handles sit at a fixed distance from the top whatever the density', () => {
    for (const density of ['compact', 'detailed'] as const) {
      const { container, unmount } = renderNode({ kind: 'k', label: 'x', inputs: 2, density })
      const tops = [...container.querySelectorAll<HTMLElement>('.react-flow__handle')].map((h) => h.style.top)
      expect(tops).toEqual(['9px', '21px', '15px'])
      unmount()
    }
  })

  it('compact shows the first line only', () => {
    renderNode({ kind: 'step', category: 'step', label: 'a', status: 'ok', density: 'compact', lines: [{ text: 'x' }] })
    expect(screen.getByRole('group').querySelector('.more')).toBeNull()
  })

  it('title is just the label without detail', () => {
    renderNode({ kind: 'k', label: 'only' })
    expect(screen.getByRole('group')).toHaveAttribute('title', 'only')
  })
})

describe('Markdown', () => {
  it('renders bold and code inline', () => {
    const { container } = render(<Markdown text={'Pakai **filter** pada `unit` ya'} />)
    expect(container.querySelector('strong')).toHaveTextContent('filter')
    expect(container.querySelector('code')).toHaveTextContent('unit')
    expect(container.querySelector('p')).toHaveTextContent('Pakai filter pada unit ya')
  })

  it('renders "- " and "* " items as one list', () => {
    render(<Markdown text={'Langkah:\n- satu\n* **dua**\n- `tiga`'} />)
    const items = screen.getAllByRole('listitem')
    expect(items.map((i) => i.textContent)).toEqual(['satu', 'dua', 'tiga'])
    expect(screen.getAllByRole('list')).toHaveLength(1)
    expect(screen.getByText('Langkah:').closest('p')).toBeInTheDocument()
  })

  it('splits paragraphs on blank lines and keeps line breaks inside a paragraph', () => {
    const { container } = render(<Markdown text={'baris satu\nbaris dua\n\nparagraf dua'} />)
    const ps = container.querySelectorAll('p')
    expect(ps).toHaveLength(2)
    expect(ps[0].querySelectorAll('br')).toHaveLength(1)
    expect(ps[1]).toHaveTextContent('paragraf dua')
  })

  it('a paragraph after a list starts a new block', () => {
    const { container } = render(<Markdown text={'- a\n- b\nselesai'} />)
    expect(container.firstElementChild?.tagName).toBe('UL')
    expect(container.lastElementChild?.tagName).toBe('P')
  })

  it.each([
    ['<img src=x onerror="alert(1)">'],
    ['<script>alert(1)</script>'],
    ['**<b>tebal</b>**'],
    ['`<a href="javascript:alert(1)">x</a>`'],
  ])('never injects HTML: %s is rendered as text', (text) => {
    const { container } = render(<Markdown text={text} />)
    expect(container.querySelector('img, script, b, a')).toBeNull()
    expect(container.textContent).toContain('<')
  })

  it('unmatched markers stay literal and empty text renders nothing', () => {
    const { container, rerender } = render(<Markdown text={'**belum ditutup dan `kode'} />)
    expect(container.textContent).toBe('**belum ditutup dan `kode')
    rerender(<Markdown text="" />)
    expect(container.textContent).toBe('')
  })
})

const PROFILE: Profile = {
  file: 'F1', ref: 'F1', label: 'rkap.csv', sha256: 'abcdef0123456789abcdef', rows: 1000, duplicate_rows: 3,
  key_candidates: [['unit', 'bulan'], ['id'], ['x']],
  columns: [
    { name: 'nilai', type: 'DOUBLE', null: 100, distinct: 900, unique: false, min: 1, max: 99, mean: 12.345678, median: 10, q25: 5, q75: 20, outliers: 4, non_finite: 2 },
    { name: 'unit', type: 'VARCHAR', null: 600, distinct: 5, unique: false, top: [['Amoniak', 400], ['Urea', 300], ['NPK', 200], ['ZA', 100]], len_min: 2, len_max: 7, distinct_folded: 3 },
    { name: 'kosong', type: 'VARCHAR', null: 1000, distinct: 0, unique: false },
    { name: 'id', type: 'BIGINT', null: 0, distinct: 1000, unique: true, min: 1, max: 1000, q25: 250, q75: 750, median: 500, mean: 500 },
    { name: 'tanggal', type: 'DATE', null: 0, distinct: 1, unique: false, min: '2026-01-01', max: '2026-01-01' },
    { name: 'skor', type: 'DOUBLE', null: 0, distinct: 10, unique: false, min: Number.NaN, max: 5, q25: 1, q75: 2, median: 1.5 },
  ],
}

describe('ProfileTable', () => {
  const rowOf = (name: string) => screen.getByRole('cell', { name }).closest('tr')!

  it('shows summary metrics', () => {
    render(<ProfileTable p={PROFILE} />)
    const metric = (l: string) => screen.getAllByText(l).map((e) => e.previousElementSibling?.textContent).find(Boolean)
    expect(metric('baris data')).toBe('1.000')
    expect(metric('kolom')).toBe('6')
    expect(metric('baris duplikat')).toBe('3')
    expect(screen.getByText('unit+bulan, id')).toBeInTheDocument()
    expect(screen.getByText(/sha abcdef012345\b/)).toBeInTheDocument()
  })

  it('says "tidak ada" when no key candidate exists', () => {
    render(<ProfileTable p={{ ...PROFILE, key_candidates: [], rows: 0, columns: [] }} />)
    expect(screen.getByText('tidak ada')).toBeInTheDocument()
  })

  it.each([
    ['nilai', '10%'], ['unit', '60%'], ['kosong', '100%'], ['id', '0%'],
  ])('null percentage of %s is %s', (name, pct) => {
    render(<ProfileTable p={PROFILE} />)
    expect(within(rowOf(name)).getByText(pct)).toBeInTheDocument()
  })

  it('draws a boxplot only for numeric columns with full quartiles', () => {
    render(<ProfileTable p={PROFILE} />)
    const plots = screen.getAllByRole('img')
    expect(plots.map((p) => p.getAttribute('aria-label'))).toEqual([
      'min 1, kuartil 5 sampai 20, median 10, max 99',
      'min 1, kuartil 250 sampai 750, median 500, max 1000',
    ])
    expect(within(rowOf('nilai')).getByText('1 .. 99')).toBeInTheDocument()
    expect(within(rowOf('nilai')).getByText('mean 12.3457')).toBeInTheDocument()
  })

  it('shows the top three values for text columns', () => {
    render(<ProfileTable p={PROFILE} />)
    const r = within(rowOf('unit'))
    expect(r.getByText('Amoniak')).toBeInTheDocument()
    expect(r.getByText('NPK')).toBeInTheDocument()
    expect(r.queryByText('ZA')).toBeNull()
    expect(r.getByText('len 2..7')).toBeInTheDocument()
  })

  it('shows a min..max range for non-numeric columns with min', () => {
    render(<ProfileTable p={PROFILE} />)
    expect(within(rowOf('tanggal')).getByText('2026-01-01 .. 2026-01-01')).toBeInTheDocument()
  })

  it.each([
    ['nilai', ['pencilan 4 (IQR 1.5)', 'nan/inf 2']],
    ['unit', ['sebagian besar kosong', '2 beda hanya karena spasi/huruf']],
    ['kosong', ['semua kosong']],
    ['id', ['kandidat kunci']],
    ['tanggal', ['satu nilai']],
  ])('notes for %s are %j', (name, notes) => {
    render(<ProfileTable p={PROFILE} />)
    const r = within(rowOf(name))
    for (const n of notes) expect(r.getByText(n)).toBeInTheDocument()
  })
})

describe('ConfirmHost', () => {
  it.each([
    ['Lanjutkan', true],
    ['Batal', false],
  ])('clicking %s resolves %s', async (button, want) => {
    const user = userEvent.setup()
    render(<ConfirmHost />)
    const p = confirm({ title: 'Setujui after_spec?', description: 'Risiko sedang', details: ['efek satu', 'efek dua'] })
    const dlg = await screen.findByRole('alertdialog', { name: 'Setujui after_spec?' })
    expect(within(dlg).getByText('Risiko sedang')).toBeInTheDocument()
    expect(within(dlg).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['efek satu', 'efek dua'])
    await user.click(within(dlg).getByRole('button', { name: button }))
    await expect(p).resolves.toBe(want)
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('uses custom labels, Escape cancels, and a new confirm cancels the old one', async () => {
    const user = userEvent.setup()
    render(<ConfirmHost />)
    const first = confirm({ title: 'Pertama' })
    await screen.findByRole('alertdialog', { name: 'Pertama' })
    const second = confirm({ title: 'Kedua', confirmLabel: 'Hapus', cancelLabel: 'Jangan', tone: 'danger' })
    await expect(first).resolves.toBe(false)
    const dlg = await screen.findByRole('alertdialog', { name: 'Kedua' })
    expect(within(dlg).getByRole('button', { name: 'Hapus' })).toBeInTheDocument()
    expect(within(dlg).getByRole('button', { name: 'Jangan' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await expect(second).resolves.toBe(false)
  })

  it('warning tone renders', async () => {
    render(<ConfirmHost />)
    const p = confirm({ title: 'Peringatan', tone: 'warning' })
    expect(await screen.findByRole('alertdialog', { name: 'Peringatan' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Lanjutkan' }))
    await expect(p).resolves.toBe(true)
  })
})

describe('Tip', () => {
  it('without content renders only the child', () => {
    render(<Tip content={null}><button>aksi</button></Tip>)
    expect(screen.getByRole('button', { name: 'aksi' })).toBeInTheDocument()
  })

  it('shows the tooltip on hover', async () => {
    const user = userEvent.setup()
    render(<TooltipProvider delayDuration={0}><Tip content="penjelasan"><button>aksi</button></Tip></TooltipProvider>)
    await user.hover(screen.getByRole('button', { name: 'aksi' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('penjelasan')
  })

  it('renders nothing extra when unhovered', () => {
    const spy = vi.fn()
    render(<TooltipProvider><Tip content="x"><button onClick={spy}>b</button></Tip></TooltipProvider>)
    expect(screen.queryByRole('tooltip')).toBeNull()
  })
})
