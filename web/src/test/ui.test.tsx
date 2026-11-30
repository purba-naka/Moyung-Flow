import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Boxes } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { toast } from '../lib'
import {
  Callout, Empty, ErrorBoundary, ErrorBox, Field, Kpi, KpiStrip, Loading, Meta, Metric, Metrics, NativeSelect, PageHeader, Section,
  SidePanel, Status, Tabs, Toaster,
} from '../ui'
import { TooltipProvider } from '@/components/ui/tooltip'

function Boom(): never {
  throw new Error('meledak')
}

describe('ui building blocks', () => {
  it.each([
    ['ok', undefined, 'ok', 'text-success'],
    ['idle', undefined, 'belum run', 'text-t3'],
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
    const el = screen.getByLabelText('Memuat')
    expect(el).toHaveAttribute('aria-busy', 'true')
    expect(el.children).toHaveLength(4)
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
    expect(screen.queryByRole('alert')).toBeNull()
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
      <KpiStrip cols={3}><Kpi icon={Boxes} value="5" label="kpi" hint="tip" tone="warning" /><Kpi icon={Boxes} value="6" label="kpi2" /></KpiStrip>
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
