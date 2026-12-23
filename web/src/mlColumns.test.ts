import { describe, expect, it } from 'vitest'
import { mlRequest, parseMl } from './mlColumns'

const HEAD = '100 rows|7 columns|columns 1-7\ncolumn|type|empty|distinct|notes\n'
const COLS = [
  'Unit|VARCHAR|0|4|',
  'Umur|BIGINT|3|40|has empty values: needs a missing rule or the row is cut',
  'Kode|VARCHAR|0|100|almost every value differs: an id? list it under ids',
  'Tetap|VARCHAR|0|1|constant: carries no signal',
  'Batal|VARCHAR|90|1|one value, empty otherwise: whether it is empty may reveal the target (a column filled in after the outcome); check before using; 90% empty',
  'Catatan|VARCHAR|0|80|more than 50 distinct values: free text or a key; exclude it, one_hot would refuse it',
  'Tgl|DATE|0|28|date: not preprocessed; derive a number, or use it as the split `by`',
].join('\n')
const read = (tail = '') => parseMl(`${HEAD}${COLS}${tail}`)!

describe('ml_candidates in words', () => {
  it('every column gets one advice and its reason', () => {
    const t = read('\nsuggested from the notes (the target and features are your call): ids: Kode; exclude: Tetap, Batal')
    expect(t.rows).toBe(100)
    expect(t.columns.map((c) => [c.name, c.use])).toEqual([['Unit', 'input'], ['Umur', 'input'], ['Kode', 'id'], ['Tetap', 'skip'], ['Batal', 'skip'], ['Catatan', 'skip'], ['Tgl', 'change']])
    expect(t.columns[1].why).toContain('Ada yang kosong')
    expect(t.columns[4].why).toBe('Hanya satu nilai, sisanya kosong; bisa membocorkan jawabannya. 90% kosong')
    expect(t.target).toBeNull()
  })

  it('the target: a choice, a number, or something that cannot be learned', () => {
    expect(read("\ntarget 'Unit' (VARCHAR): classes Kota Medan=60, Jakarta=40; 2 empty value(s): fill or drop those rows before ml; a target needs a value in every row").target).toEqual({
      classes: [['Kota Medan', 60], ['Jakarta', 40]], problems: ['2 baris belum punya nilai di kolom ini. Isi atau buang dulu.'],
    })
    expect(read("\ntarget 'Harga' (DECIMAL(10,2)): 84 distinct values: a number to estimate (regression)").target).toEqual({ distinct: 84, number: true, problems: [] })
    expect(read("\ntarget 'Kode' (VARCHAR): 100 distinct values: more than 20 distinct values, not a few classes").target!.problems[0]).toContain('terlalu banyak')
    expect(read("\ntarget 'Tetap' (VARCHAR): classes x=100; a single value: nothing to learn").target!.problems[0]).toContain('hanya satu nilai')
  })

  it('text in another form is not guessed at', () => expect(parseMl('kandidat: qty')).toBeNull())

  it('the request names every column once and leaves the target out of the inputs', () => {
    const text = mlRequest('bersih', 'Unit', read().columns)
    expect(text).toContain('Yang ingin diprediksi: Unit.')
    expect(text).toContain('Kolom masukan: Umur.')
    expect(text).toContain('Kolom ID, bukan masukan: Kode.')
    expect(text).toContain('Tidak dipakai: Tetap, Batal, Catatan.')
    expect(text).toContain('Jangan menjalankan pipeline.')
  })
})
