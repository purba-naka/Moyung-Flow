import { KindLabel } from '@/components/FlowNode/KindMark'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Boxes, History } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { toast } from '../lib'
import {
  Callout, Empty, ErrorBoundary, ErrorBox, Field, Kpi, KpiStrip, Loading, Meta, MetaLine, Metric, Metrics, NativeSelect, PageHeader, PanelHeader, Section,
  SidePanel, Status, Tabs, Toaster,
} from '../ui'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SideBar } from '../components/SideBar'

function Boom(): never {
  throw new Error('meledak')
}

describe('ui building blocks', () => {
  it.each([
    ['ok', undefined, 'ok', 'text-success'],
    ['idle', undefined, 'belum dijalankan', 'text-t3'],
    ['blocked', undefined, 'ditahan', 'text-error'],
    ['waiting', undefined, 'menunggu', 'text-warning'],
    ['weird', undefined, 'weird', 'text-t2'],
    ['ok', 'custom', 'custom', 'text-success'],
  ])('Status %s with children %s says %s', (s, children, text, cls) => {
    render(<Status s={s}>{children}</Status>)
    expect(screen.getByText(text)).toHaveClass(cls)
  })

  it('Loading is a busy region with skeleton lines', () => {
    render(<Loading lines={4} />)
    const el = screen.getByRole('status')
    expect(el).toHaveAttribute('aria-busy', 'true')
    expect(el).toHaveTextContent('Memuat…')
    expect(el.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(4)
  })

  it('ErrorBox shows the message in an alert and retries', async () => {
    const onRetry = vi.fn()
    render(<ErrorBox error={new Error('server down')} onRetry={onRetry} />)
    expect(screen.getByRole('alert')).toHaveTextContent('Gagal memuatserver down')
    await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(onRetry).toHaveBeenCalled()
  })

  it('ErrorBox without retry has no button and stringifies non-errors', () => {
    render(<ErrorBox error="teks" />)
    expect(screen.getByRole('alert')).toHaveTextContent('teks')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('ErrorBoundary catches a render error and recovers on retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail = true
    function Maybe() { if (fail) Boom(); return <p>pulih</p> }
    render(<ErrorBoundary><Maybe /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toHaveTextContent('meledak')
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }))
    expect(screen.getByText('pulih')).toBeInTheDocument()
  })

  it('Tabs expose role tab with aria-selected and change on click', async () => {
    const onChange = vi.fn()
    render(<Tabs value="a" onChange={onChange} tabs={[['a', 'Satu'], ['b', 'Dua']]} />)
    expect(screen.getByRole('tab', { name: 'Satu' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'Dua' })).toHaveAttribute('aria-selected', 'false')
    await userEvent.click(screen.getByRole('tab', { name: 'Dua' }))
    expect(onChange).toHaveBeenCalledWith('b')
  })

  it('Toaster shows info as status and errors as a dismissable alert', async () => {
    render(<Toaster />)
    act(() => toast('tersimpan'))
    expect(screen.getByRole('status')).toHaveTextContent('tersimpan')
    act(() => toast('rusak', { error: true }))
    expect(screen.getByRole('alert')).toHaveTextContent('rusak')
    await userEvent.click(screen.getByRole('button', { name: 'Tutup pesan' }))
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('Field links its label and shows error over hint', () => {
    const { rerender } = render(<Field label="Nama" htmlFor="f" hint="petunjuk"><input id="f" /></Field>)
    expect(screen.getByLabelText('Nama')).toBeInTheDocument()
    expect(screen.getByText('petunjuk')).toBeInTheDocument()
    rerender(<Field label="Nama" htmlFor="f" hint="petunjuk" error="wajib"><input id="f" /></Field>)
    expect(screen.getByRole('alert')).toHaveTextContent('wajib')
    expect(screen.queryByText('petunjuk')).toBeNull()
  })

  it('layout pieces render their content', () => {
    render(<TooltipProvider>
      <PageHeader title="Judul" kicker="kick" description="desk" actions={<button>aksi</button>}>anak</PageHeader>
      <Section title="Bagian" actions={<button>aksi2</button>}>isi</Section>
      <Section bordered={false}>tanpa judul</Section>
      <SidePanel side="right" width="sm" aria-label="panel">p</SidePanel>
      <Empty title="Kosong" icon={Boxes} center action={<button>buat</button>}>penjelasan</Empty>
      <Empty title="Kosong2" />
      <Meta rows={[['k', 'v']]} />
      <Metrics><Metric v="1" l="m" warn /><Metric v="2" l="n" err mono /></Metrics>
      <Callout tone="info" icon={Boxes}>c</Callout>
      <Callout>c2</Callout>
      <NativeSelect aria-label="pilih"><option>a</option></NativeSelect>
      <KpiStrip><Kpi value="5" label="kpi" hint="tip" tone="warning" /><Kpi value="6" label="kpi2" /></KpiStrip>
    </TooltipProvider>)
    expect(screen.getByRole('heading', { level: 1, name: 'Judul' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Bagian' })).toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'panel' })).toHaveClass('border-l')
    expect(screen.getByText('Kosong')).toBeInTheDocument()
    expect(screen.getByRole('term')).toHaveTextContent('k')
    expect(screen.getByRole('combobox', { name: 'pilih' })).toBeInTheDocument()
    expect(screen.getByText('5')).toHaveClass('text-warning')
    expect(screen.getByText('1')).toHaveClass('text-warning')
    expect(screen.getByText('2')).toHaveClass('text-error')
  })
})

describe('side panels look and behave the same on every page', () => {
  it('PanelHeader: title, optional subtitle, count and actions in one row', () => {
    render(<PanelHeader title="File" subtitle="proyek-1" count={3} actions={<button>Unggah</button>} />)
    expect(screen.getByRole('heading', { name: 'File' })).toBeInTheDocument()
    expect(screen.getByText('proyek-1')).toBeInTheDocument()
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Unggah' })).toBeInTheDocument()
  })

  it('SideBar closes into a rail, remembers it, and starts as defaultOpen says', async () => {
    const user = userEvent.setup()
    const bar = (open = true) => (
      <TooltipProvider><SideBar id="t" label="daftar tes" title="Tes" count={2} railCount={2} icon={History} defaultOpen={open}><p>isi panel</p></SideBar></TooltipProvider>
    )
    const { unmount } = render(bar())
    expect(screen.getByText('isi panel')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Tutup daftar tes' }))
    expect(screen.queryByText('isi panel')).toBeNull()
    expect(screen.getByLabelText('daftar tes (tertutup)')).toBeInTheDocument()
    unmount()
    render(bar())
    expect(screen.queryByText('isi panel')).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Buka daftar tes' }))
    expect(screen.getByText('isi panel')).toBeInTheDocument()
  })

  it('defaultOpen={false} starts as a rail until the user opens it', () => {
    render(<TooltipProvider><SideBar id="u" label="riwayat" title="R" icon={History} defaultOpen={false}><p>isi</p></SideBar></TooltipProvider>)
    expect(screen.queryByText('isi')).toBeNull()
    expect(screen.getByRole('button', { name: 'Buka riwayat' })).toBeInTheDocument()
  })

  it.each([['left', 1], ['right', -1]] as const)('a %s SideBar is resized by dragging its edge and by the arrow keys, within limits, and resets on double click', async (side, sign) => {
    const user = userEvent.setup()
    const onLayout = vi.fn()
    render(<TooltipProvider><SideBar id={`r-${side}`} label="panel uji" side={side} title="Uji" icon={History} defaultWidth="md" onLayout={onLayout}><p>x</p></SideBar></TooltipProvider>)
    const bar = screen.getByRole('complementary')
    const sep = screen.getByRole('separator', { name: 'Ubah lebar panel uji' })
    expect(bar).toHaveStyle({ width: '340px' })
    fireEvent.pointerDown(sep, { clientX: 500 })
    const storeKey = `mf-num:side-w:r-${side}`
    fireEvent(window, new MouseEvent('pointermove', { clientX: 500 + sign * 60 }))
    expect(bar).toHaveStyle({ width: '400px' })
    expect(localStorage.getItem(storeKey)).toBeNull()
    expect(onLayout).not.toHaveBeenCalled()
    fireEvent(window, new MouseEvent('pointerup'))
    expect(bar).toHaveStyle({ width: '400px' })
    expect(localStorage.getItem(storeKey)).toBe('400')
    expect(onLayout).toHaveBeenCalledTimes(1)
    expect(sep).toHaveAttribute('aria-valuemax', String(Math.min(720, window.innerWidth - 360)))
    sep.focus()
    await user.keyboard(side === 'left' ? '{ArrowRight}' : '{ArrowLeft}')
    expect(bar).toHaveStyle({ width: '420px' })
    await user.keyboard(side === 'left' ? '{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}' : '{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}')
    expect(bar).toHaveStyle({ width: '240px' })
    await user.dblClick(sep)
    expect(bar).toHaveStyle({ width: '340px' })
  })

  it('the width survives a re-render of the page (remembered per panel)', () => {
    localStorage.setItem('mf-num:side-w:keep', '512')
    render(<TooltipProvider><SideBar id="keep" label="p" title="K" icon={History}><p>x</p></SideBar></TooltipProvider>)
    expect(screen.getByRole('complementary')).toHaveStyle({ width: '512px' })
  })

  it('without a title the content gets a close control through the render prop', async () => {
    const user = userEvent.setup()
    render(<TooltipProvider><SideBar id="bare" label="panel bebas" icon={History}>{({ close }) => <button onClick={close}>tutup sendiri</button>}</SideBar></TooltipProvider>)
    await user.click(screen.getByRole('button', { name: 'tutup sendiri' }))
    expect(screen.getByRole('button', { name: 'Buka panel bebas' })).toBeInTheDocument()
  })
})

describe('facts and category glyphs', () => {
  it('colours a fact only when it is a problem', () => {
    render(<TooltipProvider><KpiStrip label="fakta"><Kpi value="3" label="aman" /><Kpi value="1" label="masalah" tone="error" /></KpiStrip></TooltipProvider>)
    expect(screen.getByText('aman').parentElement!.querySelector('svg')).toBeNull()
    expect(screen.getByText('masalah').parentElement!.querySelector('svg')).not.toBeNull()
  })
  it('skips missing metadata', () => {
    const { container } = render(<MetaLine items={['a', '', false, undefined, 'b']} />)
    expect(container).toHaveTextContent(/^a·b$/)
  })
  it('a kind carries its canvas category', () => {
    const { container } = render(<KindLabel category="source" kind="read_csv" />)
    expect(container.querySelector('.kmark')).toHaveClass('c-source')
    expect(screen.getByText('read_csv')).toBeInTheDocument()
  })
})
