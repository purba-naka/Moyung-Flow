import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import type { RunReport } from '../../api'
import { RunPanel } from './RunSummary'
import { parseLost, splitWhere } from './runParse'

const report = (over: Partial<RunReport> = {}): RunReport => ({
  status: 'ok', issues: [], warnings: [], seconds: 0.19, ref: 'v1', spec_sha256: 'a', engine_version: '0.1.0', blocked: {}, verify: null,
  nodes: [], outputs: [], checks: [], ...over,
})

describe('parsers', () => {
  it('splitWhere takes the leading location off a message, and leaves plain text alone', () => {
    expect(splitWhere('sources.rkap: 243 more filled row(s) lie below')).toEqual({ where: 'sources.rkap', message: '243 more filled row(s) lie below' })
    expect(splitWhere('outputs.rkap_long: 70 row(s): add a step')).toEqual({ where: 'outputs.rkap_long', message: '70 row(s): add a step' })
    expect(splitWhere('just a sentence, no location')).toEqual({ message: 'just a sentence, no location' })
  })
  it('parseLost separates table, column (which may hold dots and spaces) and the non-zero count', () => {
    expect(parseLost('rkap.Desain Harian (81 non-zero)')).toEqual({ table: 'rkap', column: 'Desain Harian', nonZero: 81 })
    expect(parseLost('t.a.b (3 non-zero)')).toEqual({ table: 't', column: 'a.b', nonZero: 3 })
    expect(parseLost('plain')).toEqual({ column: 'plain', nonZero: undefined })
  })
})

describe('RunPanel', () => {
  it('leads with the outcome, then the facts the report holds', () => {
    render(<RunPanel report={report({ nodes: [{ id: 'a' } as never, { id: 'b' } as never], outputs: [{} as never] })} lastRun={{ at: '2026-12-01T03:15:00Z' } as never} />)
    expect(screen.getByText('Berhasil')).toBeInTheDocument()
    expect(screen.getByText('v1')).toBeInTheDocument()
    expect(screen.getByText(/0,19 s/)).toBeInTheDocument()
    const tile = (l: string) => screen.getByText(l).nextElementSibling?.textContent
    expect(tile('node diproses')).toBe('2')
    expect(tile('output')).toBe('1')
    expect(tile('mesin')).toBe('0.1.0')
    expect(screen.queryByText('Peringatan')).toBeNull()
    expect(screen.queryByText('Verifikasi angka')).toBeNull()
  })

  it.each([['partial', 'Sebagian: ada output dilewati'], ['failed', 'Gagal']] as const)('status %s reads %s', (s, text) => {
    render(<RunPanel report={report({ status: s })} />)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it('warnings and issues show their location as a chip and the message as text', () => {
    render(<RunPanel report={report({
      warnings: ['sources.rkap: 243 more filled row(s) lie below the table', 'a warning without location'],
      issues: [{ where: 'steps.long', message: 'no column to unpivot' }],
    })} />)
    const warn = screen.getByText('Peringatan').closest('section')!
    expect(within(warn).getByText('sources.rkap')).toBeInTheDocument()
    expect(within(warn).getByText('243 more filled row(s) lie below the table')).toBeInTheDocument()
    expect(within(warn).getByText('a warning without location')).toBeInTheDocument()
    const issue = screen.getByText('Masalah').closest('section')!
    expect(within(issue).getByText('steps.long')).toBeInTheDocument()
    expect(within(issue).getByText('no column to unpivot')).toBeInTheDocument()
  })

  it('verification says in words what "unexplained" means and lists the columns, 4 first', async () => {
    const lost = ['rkap.Desain Harian (81 non-zero)', 'rkap.Desain Tahunan (86 non-zero)', 'rkap.C (1 non-zero)', 'rkap.D (2 non-zero)', 'rkap.E (3 non-zero)']
    render(<RunPanel report={report({ verify: { status: 'unexplained', checked: 19, lost, excluded: [], skipped: [] } })} />)
    const box = screen.getByText('Verifikasi angka').closest('section')!
    expect(within(box).getByText('Ada kolom angka sumber yang tidak muncul di output')).toBeInTheDocument()
    expect(within(box).getByText(/19 kolom angka diperiksa/)).toBeInTheDocument()
    expect(within(box).getByText('Desain Harian')).toBeInTheDocument()
    expect(within(box).getByText('81 nilai')).toBeInTheDocument()
    expect(within(box).queryByText('E')).toBeNull()
    expect(within(box).getByText(/Load ke database ditolak/)).toBeInTheDocument()
    await userEvent.setup().click(within(box).getByRole('button', { name: 'Tampilkan 1 lagi' }))
    expect(within(box).getByText('E')).toBeInTheDocument()
  })

  it('a clean verification shows no column list and no warning about loading', () => {
    render(<RunPanel report={report({ verify: { status: 'ok', checked: 7, lost: [], excluded: [], skipped: [] } })} />)
    const box = screen.getByText('Verifikasi angka').closest('section')!
    expect(within(box).getByText('Semua kolom angka sumber terlacak ke output')).toBeInTheDocument()
    expect(within(box).queryByText(/Tidak ada di output/)).toBeNull()
    expect(within(box).queryByText(/Load ke database/)).toBeNull()
  })
})
