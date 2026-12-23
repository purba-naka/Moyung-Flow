import { describe, expect, it } from 'vitest'
import { plain, plainExpr, summarizeChanges, words } from './plainSpec'
import { compareSpecs } from './specChanges'

const step = (kind: string, raw: Record<string, unknown>) => plain({ section: 'steps', name: 'x', kind, raw })
const check = (kind: string, raw: Record<string, unknown>) => plain({ section: 'checks', name: 'x', kind, raw })

describe('plain', () => {
  it.each([
    ['derive', { name: 'Omzet', expr: '"Qty" * "Harga"' }, 'Menghitung kolom Omzet dari Qty × Harga'],
    ['filter', { where: '"Qty" >= 8 AND "Unit" IS NOT NULL' }, 'Hanya menyimpan baris dengan Qty ≥ 8 dan Unit tidak kosong'],
    ['group_by', { by: ['Unit', 'Item'], aggs: [{ name: 'Total', fn: 'sum', column: 'Qty' }, { name: 'N', fn: 'count' }] }, 'Merangkum per Unit dan Item: Total (jumlah Qty) dan N (banyaknya)'],
    ['group_by', { aggs: [{ name: 'Total', fn: 'sum', column: 'Qty' }] }, 'Merangkum semua baris: Total (jumlah Qty)'],
    ['sort', { by: ['Tanggal', '-Harga'] }, 'Mengurutkan menurut Tanggal dan Harga (terbesar dulu)'],
    ['join', { inputs: ['jual', 'kurs'], on: ['Bulan'], how: 'left' }, 'Menggabungkan jual dan kurs menurut Bulan; semua baris tabel pertama dipertahankan'],
    ['union', { inputs: ['jan', 'feb'] }, 'Menumpuk baris dari jan dan feb'],
    ['select', { columns: ['a', 'b'] }, 'Hanya menyimpan kolom a dan b'],
    ['rename', { mapping: { Qty: 'Jumlah' } }, 'Mengganti nama kolom Qty jadi Jumlah'],
    ['cast', { types: { Ton: 'DOUBLE' } }, 'Mengubah Ton menjadi angka'],
    ['cast', { types: { Ton: 'DOUBLE', Tgl: 'DATE' } }, 'Mengubah tipe kolom Ton jadi DOUBLE dan Tgl jadi DATE'],
    ['derive', { name: 'Jan', expr: `regexp_replace(trim("Jan"), '^\\((.*)\\)$', '-\\1')` }, 'Membaca angka dalam kurung di Jan sebagai minus'],
    ['derive', { name: 'P', expr: `replace(regexp_replace(trim("P"), '^\\((.*)\\)$', '-\\1'), ',', '')` }, 'Membaca angka dalam kurung di P sebagai minus'],
    ['derive', { name: 'P', expr: `replace(trim("P"), ',', '')` }, 'Membuang koma pemisah ribuan di P'],
    ['filter', { where: `NOT ("column1" IS NULL AND "column2" IS NULL) AND NOT coalesce("column0" = 'Ket, (x)' AND "column1" = 'Jan', false)` }, 'Membuang baris judul, catatan, dan baris kosong'],
    ['filter', { where: `NOT ("a" IS NULL) AND "Qty" > 5` }, 'Hanya menyimpan baris dengan NOT (a kosong) dan Qty > 5'],
    ['dedupe', {}, 'Membuang baris yang sama persis'],
    ['dedupe', { keys: ['ID'] }, 'Membuang baris ganda menurut ID'],
    ['drop_rows', { column: 'Item', drop_regex: '^Total' }, 'Membuang baris yang bukan data, dilihat dari kolom Item'],
    ['fill_down', { columns: ['Unit'] }, 'Mengisi sel kosong di Unit dengan nilai di atasnya'],
    ['fill_missing', { values: { Ton: 0 } }, 'Mengisi nilai kosong: Ton = 0'],
    ['pivot', { column: 'Bulan', value: 'Qty', values: ['Jan'] }, 'Menjadikan tiap nilai Bulan sebuah kolom, berisi jumlah Qty'],
    ['unpivot', { keep: ['Unit'] }, 'Mengubah kolom menjadi baris'],
    ['unpivot_groups', { pattern: 'x' }, 'Mengubah blok kolom yang berulang menjadi baris'],
    ['split_header_token', { column: 'v', into: ['bulan', 'satuan'] }, 'Memecah kolom v menjadi bulan dan satuan'],
    ['parse_hierarchy', { column: 'Kode' }, 'Membaca tingkatan dari kode di kolom Kode'],
    ['window', { name: 'Urut', fn: 'row_number', partition_by: ['Unit'] }, 'Menghitung kolom Urut: nomor urut per Unit'],
    ['langkah_baru', {}, 'Menjalankan langkah langkah_baru'],
  ])('step %s %j', (kind, raw, want) => { expect(step(kind, raw)).toBe(want) })

  it.each([
    ['not_null', { table: 'jual', columns: ['Qty'] }, 'Memastikan Qty di jual tidak kosong'],
    ['unique', { table: 'jual', columns: ['ID'] }, 'Memastikan ID di jual tidak ganda'],
    ['range', { table: 'jual', column: 'Qty', min: 0 }, 'Memastikan Qty di jual minimal 0'],
    ['accepted_values', { table: 'jual', column: 'Unit', values: ['A', 'B'] }, 'Memastikan Unit di jual hanya berisi A dan B'],
    ['regex', { table: 'jual', column: 'Kode', pattern: 'x' }, 'Memastikan Kode di jual mengikuti pola tertentu'],
    ['row_count', { table: 'jual', min: 1, max: 9 }, 'Memastikan jual punya antara 1 dan 9 baris'],
    ['duplicate_rows', { table: 'jual' }, 'Memastikan tidak ada baris ganda di jual'],
    ['foreign_key', { table: 'jual', column: 'Unit', ref_table: 'unit', ref_column: 'ID' }, 'Memastikan setiap Unit di jual ada di unit'],
    ['reconcile', {}, 'Mencocokkan total dua angka'],
  ])('check %s', (kind, raw, want) => { expect(check(kind, raw)).toBe(want) })

  it('outputs and sources', () => {
    expect(plain({ section: 'outputs', name: 'hasil', kind: 'csv', raw: { input: 'besar', format: 'csv' } })).toBe('Menulis besar ke file csv')
    expect(plain({ section: 'outputs', name: 'hasil', kind: '', raw: { input: 'besar', load: { table: 'T' } } })).toBe('Menulis besar ke file parquet, siap dimuat ke database')
    expect(plain({ section: 'sources', name: 'jual', kind: 'csv', raw: { file_role: 'penjualan' } })).toBe('Membaca file penjualan')
  })
})

describe('plainExpr', () => {
  it.each([
    [`"Unit" = 'KG AND TON'`, `Unit = 'KG AND TON'`],
    [`"A AND B" > 1`, 'A AND B > 1'],
    [`"Unit" NOT IN ('A', 'it''s') OR "X" <> 2`, `Unit bukan salah satu dari ('A', 'it''s') atau X ≠ 2`],
    ['COUNT(*)', 'COUNT(*)'],
  ])('%s', (sql, want) => { expect(plainExpr(sql)).toBe(want) })
})

it('words cuts a long list and says how much is left', () => {
  expect(words(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'])).toBe('a, b, c, d, e dan 3 lainnya')
  expect(words([])).toBe('')
})

describe('summarizeChanges', () => {
  const A = { steps: [{ id: 'a', node: 'filter', inputs: [], config: { where: 'x' } }], checks: { c: { kind: 'row_count', table: 'a' } }, outputs: {} }
  it('counts per kind of change', () => {
    const B = { steps: [...A.steps, { id: 'b', node: 'sort' }, { id: 'd', node: 'sort' }], checks: {}, outputs: { o: { input: 'b' } } }
    expect(summarizeChanges(compareSpecs(A, B), true)).toBe('2 langkah dan 1 output baru; 1 pemeriksaan dihapus')
    expect(summarizeChanges(compareSpecs(A, A), true)).toBe('Isinya tidak berubah')
    expect(summarizeChanges(compareSpecs(null, A), false)).toBe('Versi pertama: 1 langkah dan 1 pemeriksaan')
  })
})
