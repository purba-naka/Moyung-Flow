import { describe, expect, it } from 'vitest'
import type { ScanEntry } from './api'
import { cleanPath, every, fileKinds, story } from './watchModel'

const entry = (over: Partial<ScanEntry>): ScanEntry => ({ at: '2026-12-01T00:00:00Z', file: 'a.csv', result: 'ok', detail: 'rebind: ok', ...over })
const say = (over: Partial<ScanEntry>, now = { latest: true, waits: false }) => story(entry(over), now)

describe('watched folder in words', () => {
  it('extensions become kinds of files, and an unknown one stands for itself', () => {
    expect(fileKinds(['.xlsx', '.xlsm', '.csv', '.tsv', '.orc'])).toEqual([{ label: 'Excel', ext: ['.xlsx', '.xlsm'] }, { label: 'CSV', ext: ['.csv', '.tsv'] }, { label: '.orc', ext: ['.orc'] }])
    expect(fileKinds([])).toEqual([])
  })

  it('intervals and pasted paths', () => {
    expect([60, 300, 90, 15].map(every)).toEqual(['setiap menit', 'setiap 5 menit', 'setiap 90 detik', 'setiap 15 detik'])
    expect(cleanPath('  "D:\\laporan masuk"  ')).toBe('D:\\laporan masuk')
    expect(cleanPath('D:\\a')).toBe('D:\\a')
  })

  it('a file that fits: ready to run while it waits, replaced once a newer one came', () => {
    expect(say({ run_requested: true }, { latest: true, waits: true }).text).toBe('Susunannya sama dengan file sebelumnya. Pipeline siap dijalankan dengan file ini.')
    expect(say({ run_requested: true }).text).toBe('Susunannya sama dengan file sebelumnya.')
    expect(say({ run_requested: true }, { latest: false, waits: false }).text).toContain('Sudah digantikan file yang lebih baru.')
    expect(say({ detail: 'rebind: shifted by 2 rows; replaced by a later file in this scan' }).text).toBe('Susunannya sama, hanya letak tabelnya bergeser. Sudah digantikan file yang lebih baru.')
    expect(say({ detail: 'no spec yet' }).text).toContain('Belum ada pipeline')
  })

  it('a file that differs holds the pipeline only until it was reviewed', () => {
    expect(say({ result: 'drift', detail: 'rebind: needs repair' }, { latest: true, waits: true })).toEqual({ text: 'Susunannya berbeda dari file sebelumnya. Pipeline ditahan sampai ini ditinjau.', tone: 'warn', raw: undefined })
    expect(say({ result: 'drift', detail: 'rebind: needs repair; x' })).toMatchObject({ text: 'Susunannya berbeda dari file sebelumnya.', raw: 'rebind: needs repair; x' })
  })

  it('refused by kind is nothing to worry about; unreadable shows why; unknown text is kept', () => {
    expect(say({ result: 'refused', detail: 'extension not in .csv' })).toEqual({ text: 'Dilewati, jenis file ini tidak dipantau.', tone: 'plain' })
    expect(say({ result: 'refused', detail: 'cannot open x' })).toMatchObject({ tone: 'error', raw: 'cannot open x' })
    expect(say({ detail: 'something else' })).toEqual({ text: 'Masuk ke proyek.', tone: 'ok', raw: 'something else' })
  })
})
