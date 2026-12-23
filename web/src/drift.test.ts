import { describe, expect, it } from 'vitest'
import { driftLines } from './drift'
import { requestReason } from './gates'

describe('what changed in a file, in words', () => {
  it('a column that came or went is said once, however often the engine says it', () => {
    const tail = '; decide for each: add it to the steps that need it (a group_by agg, a select), or add an expect_columns entry to accept it as it is'
    expect(driftLines([
      `columns added that no expect_columns entry covers: Cabang${tail}`, `columns removed that no expect_columns entry covers: Unit, Kota${tail}`, 'columns added: Cabang', 'columns removed: Unit, Kota',
    ])).toEqual(['Kolom baru: Cabang', 'Kolom yang hilang: Unit, Kota'])
  })

  it('types, rows, sheets and places', () => {
    expect(driftLines([
      "column 'Qty' was BIGINT, is now VARCHAR: see the values first (profile_region, sample_data). A cast that turns",
      "column 'Harga' type BIGINT -> DOUBLE (safe widening)",
      "columns whose letter case changed: 'unit' -> 'Unit', 'qty' -> 'Qty'",
      'row count fell from 4000 to 120', 'the table had 40 rows and now has none: check the file',
      'sheet(s) Jan, Feb no longer match this source, so their rows are missing from the result; check the file, or accept the change',
      "sheet 'Mar' lost column(s) Qty: its rows would be empty there; check the file",
      '3 sheets matched this source before, 2 now: the pipeline reads fewer tables; check the file', "sheet 'Data' -> 'Data 2'", 'header A1 -> B3',
    ], "required column 'Unit' not found: find the new header text")).toEqual([
      'Isi kolom Qty dulu angka, sekarang teks.', 'Tipe kolom Harga berubah dari BIGINT ke DOUBLE. Tidak ada nilai yang hilang.',
      'Huruf besar-kecil nama kolom berubah: unit jadi Unit, qty jadi Qty', 'Jumlah baris turun dari 4.000 ke 120', 'Tabelnya kosong, padahal sebelumnya berisi 40 baris',
      'Lembar Jan, Feb tidak ditemukan lagi, jadi barisnya tidak ikut', 'Lembar Mar kehilangan kolom Qty', 'Dulu 3 lembar yang terbaca, sekarang 2', 'Nama lembar berubah dari Data ke Data 2',
      'Letak tabel bergeser dari A1 ke B3', 'Kolom Unit wajib ada, tapi tidak ditemukan',
    ])
  })

  it('text we do not know is shown as it came', () => expect(driftLines(['something new'])).toEqual(['something new']))
})

it('a request from the watched folder names its file; any other reason is left alone', () => {
  expect(requestReason('new file penjualan des.csv in the watch folder')).toBe('File baru: penjualan des.csv')
  expect(requestReason('uji spec baru')).toBe('uji spec baru')
})
