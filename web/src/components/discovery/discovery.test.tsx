import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FileRef } from '@/api'
import { parseTableMap, type TableMap } from '@/discovery'
import { setToastSink } from '@/lib'
import { mockFetch } from '@/test/fetchMock'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ACCEPT, FileItem, UploadDialog } from './Files'
import { MapMeta, MapView, SourceBlock } from './MapView'

afterEach(() => setToastSink(null))

const MAP_TEXT = [
  'F1|rkap.csv|csv|19 rows|4 columns',
  "delimiter ';' (detected)",
  '  produk VARCHAR',
  '  unit VARCHAR',
  '  bulan DATE',
  '  nilai DOUBLE',
  'first rows:',
  '  Amoniak|Produksi|2026-01-01|41.2',
  '  Urea||2026-01-01|',
  'last rows (look here for a total row):',
  '  Total||2026-01-01|144.8',
  'source: {"kind":"csv","file":"F1","delimiter":";"}',
  'catatan aneh',
].join('\n')

const wrap = (ui: React.ReactNode) => render(<TooltipProvider>{ui}</TooltipProvider>)

describe('MapMeta', () => {
  it.each([
    [',', 'Delimiter koma'],
    [';', 'Delimiter titik koma'],
    ['\t', 'Delimiter tab'],
    ['|', 'Delimiter pipa'],
    ['~', 'Delimiter ~'],
  ])('delimiter %j is named %s', (d, txt) => {
    const map: TableMap = { ...parseTableMap(MAP_TEXT)!, delimiter: d, delimiterNote: null }
    wrap(<MapMeta map={map} />)
    expect(screen.getAllByText((_, el) => el?.textContent?.startsWith(txt) === true && el.tagName !== 'DIV')[0]).toBeInTheDocument()
  })

  it('shows kind, rows and columns, and no delimiter pill when unknown', () => {
    wrap(<MapMeta map={{ ...parseTableMap(MAP_TEXT)!, delimiter: null, rows: 12345 }} />)
    expect(screen.getByText('csv')).toBeInTheDocument()
    expect(screen.getByText('12.345 baris')).toBeInTheDocument()
    expect(screen.getByText('4 kolom')).toBeInTheDocument()
    expect(screen.queryByText(/Delimiter/)).toBeNull()
  })
})

describe('MapView', () => {
  it('renders schema, preview rows with skipped count and a flagged total row', () => {
    wrap(<MapView map={parseTableMap(MAP_TEXT)!} />)
    expect(screen.getByRole('heading', { name: 'Skema kolom' })).toBeInTheDocument()
    expect(screen.getByText('4 kolom')).toBeInTheDocument()
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['#', 'produk', 'unit', 'bulan', 'nilai'])
    expect(screen.getByText('2 baris pertama dan 1 baris terakhir dari 19')).toBeInTheDocument()
    expect(screen.getByText('··· 16 baris tidak ditampilkan ···')).toBeInTheDocument()
    const totalRow = screen.getByText('Potensi baris total').closest('tr')!
    expect(within(totalRow).getByText('19')).toBeInTheDocument()
    expect(screen.getByText(/terlihat seperti baris total/)).toBeInTheDocument()
    expect(screen.getAllByText('∅').length).toBeGreaterThan(0)
    expect(screen.getByText('catatan aneh')).toBeInTheDocument()
  })

  it('without last rows shows no separator nor total hint', () => {
    const map = { ...parseTableMap(MAP_TEXT)!, last: [], source: null, extra: [] }
    wrap(<MapView map={map} />)
    expect(screen.queryByText(/baris tidak ditampilkan/)).toBeNull()
    expect(screen.queryByText(/baris total/)).toBeNull()
    expect(screen.queryByRole('button', { name: /Blok source/ })).toBeNull()
  })

  it('unknown row count shows a plain separator and no row numbers for the tail', () => {
    const map = { ...parseTableMap(MAP_TEXT)!, rows: null }
    wrap(<MapView map={map} />)
    expect(screen.getByText('···')).toBeInTheDocument()
  })
})

describe('SourceBlock', () => {
  it('expands to show pretty JSON and collapses again', async () => {
    const user = userEvent.setup()
    wrap(<SourceBlock json='{"kind":"csv","n":1,"ok":true}' />)
    const toggle = screen.getByRole('button', { name: /Blok source untuk spec/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('"kind"')).toBeInTheDocument()
    expect(screen.getByText('true')).toBeInTheDocument()
    await user.click(toggle)
    expect(screen.queryByText('"kind"')).toBeNull()
  })

  it.each([
    [true, 'JSON source disalin', undefined],
    [false, 'Gagal menyalin', true],
  ])('copy success=%s toasts %s', async (ok, text, error) => {
    const writeText = vi.fn(() => (ok ? Promise.resolve() : Promise.reject(new Error('no'))))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const sink = vi.fn()
    setToastSink(sink)
    wrap(<SourceBlock json='{"a":1}' />)
    fireEvent.click(screen.getByRole('button', { name: 'Salin JSON source' }))
    await waitFor(() => expect(sink).toHaveBeenCalledWith({ text, error }))
    expect(writeText).toHaveBeenCalledWith('{\n  "a": 1\n}')
  })
})

const FILE: FileRef = { id: 'f1', filename: 'rkap.csv', sha256: 'sha-files-test-1', kind: 'csv' }

describe('FileItem', () => {
  it('loads row and column stats for tabular files', async () => {
    const { calls } = mockFetch([{ method: 'POST', path: '/api/jobs/rkap/tools/workbook_map', body: { text: 'F1|rkap.csv|csv|1200 rows|4 columns' } }])
    const onSelect = vi.fn()
    wrap(<FileItem jobId="rkap" f={FILE} index={0} on duplicate={false} onSelect={onSelect} />)
    expect(await screen.findByText('1.200 baris')).toBeInTheDocument()
    expect(screen.getByText('4 kolom')).toBeInTheDocument()
    expect(calls[0].body).toEqual({ file: 'F1' })
    const btn = screen.getByRole('button', { name: /rkap\.csv/ })
    expect(btn).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(btn)
    expect(onSelect).toHaveBeenCalled()
  })

  it('excel files skip stats and show their ref; duplicates show the ref next to the name', () => {
    const { calls } = mockFetch([])
    wrap(<>
      <FileItem jobId="rkap" f={{ id: 'f2', filename: 'a.xlsx', sha256: 's2' }} index={1} on={false} duplicate={false} onSelect={() => {}} />
      <FileItem jobId="rkap" f={{ id: 'f3', filename: 'a.xlsx', sha256: 's3', kind: 'xlsx' }} index={2} on={false} duplicate onSelect={() => {}} />
    </>)
    expect(calls).toHaveLength(0)
    expect(screen.getByText('F2')).toBeInTheDocument()
    expect(screen.getByText('F3')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(2)
  })
})

describe('UploadDialog', () => {
  it('uploads the picked file with a role derived from the file name', async () => {
    const user = userEvent.setup()
    const { calls } = mockFetch([{ method: 'POST', path: /\/api\/jobs\/rkap\/files/, body: { text: 'added F2 Realisasi 2026.csv\nmore' } }])
    const sink = vi.fn()
    setToastSink(sink)
    const onDone = vi.fn()
    const { container } = wrap(<UploadDialog open onOpenChange={() => {}} jobId="rkap" onDone={onDone} />)
    expect(screen.getByRole('dialog', { name: 'Unggah file sumber' })).toBeInTheDocument()
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    expect(input).toHaveAttribute('accept', ACCEPT)
    await user.upload(input, new File(['a'], 'Realisasi 2026.csv', { type: 'text/csv' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(calls[0].url).toBe('/api/jobs/rkap/files?role=realisasi_2026')
    expect(sink).toHaveBeenCalledWith({ text: 'added F2 Realisasi 2026.csv', error: undefined })
    expect(container).toBeTruthy()
  })

  it('uses the typed role and shows the refusal inside the dialog, not as a toast', async () => {
    const user = userEvent.setup()
    const { calls } = mockFetch([{ method: 'POST', path: /files/, status: 422, body: { detail: 'extension not allowed' } }])
    const sink = vi.fn()
    setToastSink(sink)
    const onDone = vi.fn()
    wrap(<UploadDialog open onOpenChange={() => {}} jobId="rkap" onDone={onDone} />)
    await user.type(screen.getByLabelText('Role'), 'rkap')
    await user.upload(document.querySelector('input[type=file]') as HTMLInputElement, new File(['a'], 'x.csv'))
    expect(await screen.findByRole('alert')).toHaveTextContent('extension not allowed')
    expect(sink).not.toHaveBeenCalled()
    expect(calls[0].url).toBe('/api/jobs/rkap/files?role=rkap')
    expect(onDone).not.toHaveBeenCalled()
  })

  it('clears the refusal when the next upload starts', async () => {
    const user = userEvent.setup({ applyAccept: false })
    let n = 0
    const fn = vi.fn(async () => new Response(JSON.stringify(++n === 1 ? { detail: 'not a table file' } : { text: 'ok' }), { status: n === 1 ? 422 : 201 }))
    vi.stubGlobal('fetch', fn)
    wrap(<UploadDialog open onOpenChange={() => {}} jobId="rkap" onDone={() => {}} />)
    const input = document.querySelector('input[type=file]') as HTMLInputElement
    await user.upload(input, new File(['a'], 'notes.txt'))
    expect(await screen.findByRole('alert')).toHaveTextContent('not a table file')
    await user.upload(input, new File(['a'], 'good.csv'))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('accepts a dropped file', async () => {
    const { calls } = mockFetch([{ method: 'POST', path: /files/, body: {} }])
    const onDone = vi.fn()
    wrap(<UploadDialog open onOpenChange={() => {}} jobId="rkap" onDone={onDone} />)
    const zone = screen.getByText('Tarik file ke sini atau klik untuk memilih').closest('label')!
    const file = new File(['a'], 'drop.json')
    fireEvent.dragOver(zone)
    fireEvent.dragLeave(zone)
    fireEvent.drop(zone, { dataTransfer: { files: [file] } })
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(calls[0].url).toBe('/api/jobs/rkap/files?role=drop')
  })
})
