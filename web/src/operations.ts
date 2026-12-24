import type { Column, Step } from './draft'

/* What a person can do to a table, in the words they would use. The canvas, the picker and the form share it. */

type Config = Record<string, unknown>
export type Operation = {
  node: string
  label: string
  /** One sentence for someone who has never heard of the operation. */
  about: string
  /** Other words to find it by. */
  find: string
  /** Ends the name of the table it makes: `penjualan_saring`. */
  suffix: string
  start?: (columns: Column[]) => Config
  /** What still has to be filled in, or nothing. */
  todo?: (c: Config, s: Step) => string | false
}

const none = (v: unknown) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Object.keys(v as object).length)
const second = (_: Config, s: Step) => s.inputs.length < 2 && 'Pilih tabel kedua'

export const OPERATIONS: [string, Operation[]][] = [
  ['Baris', [
    { node: 'filter', label: 'Saring baris', about: 'Simpan hanya baris yang memenuhi syarat.', find: 'filter where kondisi syarat', suffix: 'saring', todo: (c) => none(c.where) && 'Isi syarat barisnya' },
    { node: 'sort', label: 'Urutkan', about: 'Dari terkecil ke terbesar, atau sebaliknya.', find: 'sort order urut', suffix: 'urut', todo: (c) => none(c.by) && 'Pilih kolom untuk mengurutkan' },
    { node: 'dedupe', label: 'Buang baris ganda', about: 'Dari baris yang sama, simpan yang pertama.', find: 'dedupe distinct duplikat unik', suffix: 'unik' },
    { node: 'drop_rows', label: 'Buang baris yang bukan data', about: 'Baris kosong, baris total, atau label di tengah data.', find: 'drop rows total subtotal kosong label', suffix: 'bersih' },
  ]],
  ['Kolom', [
    { node: 'derive', label: 'Hitung kolom baru', about: 'Kolom baru dari rumus, misalnya harga kali jumlah.', find: 'derive rumus formula hitung tambah kolom', suffix: 'hitung', todo: (c) => (none(c.name) ? 'Beri nama kolom barunya' : none(c.expr) && 'Isi rumusnya') },
    { node: 'select', label: 'Pilih kolom', about: 'Simpan sebagian kolom, buang sisanya.', find: 'select hapus kolom', suffix: 'kolom', start: (cols) => ({ columns: cols.map((c) => c.name) }), todo: (c) => none(c.columns) && 'Pilih kolom yang disimpan' },
    { node: 'rename', label: 'Ganti nama kolom', about: 'Beri nama yang lebih jelas.', find: 'rename ubah nama', suffix: 'nama', todo: (c) => none(c.mapping) && 'Pilih kolom dan isi nama barunya' },
    { node: 'cast', label: 'Ubah tipe kolom', about: 'Teks menjadi angka atau tanggal.', find: 'cast convert tipe angka tanggal', suffix: 'tipe', todo: (c) => none(c.types) && 'Pilih kolom dan tipenya' },
    { node: 'split_header_token', label: 'Pecah kolom', about: 'Satu kolom teks menjadi beberapa.', find: 'split pisah pecah', suffix: 'pecah', start: () => ({ separator: ' ' }), todo: (c) => (none(c.column) ? 'Pilih kolom yang dipecah' : (Array.isArray(c.into) ? c.into.length : 0) < 2 ? 'Beri nama minimal dua kolom hasil' : none(c.separator) && none(c.pattern) && 'Isi tanda pemisahnya') },
    { node: 'fill_missing', label: 'Isi sel kosong', about: 'Dengan nilai tetap, misalnya 0.', find: 'fill missing null default kosong', suffix: 'isi', todo: (c) => none(c.values) && 'Pilih kolom dan isi nilainya' },
    { node: 'fill_down', label: 'Isi ke bawah', about: 'Sel kosong diisi nilai di atasnya, seperti sel gabungan di Excel.', find: 'fill down merged gabungan', suffix: 'isi', todo: (c) => none(c.columns) && 'Pilih kolom yang diisi' },
  ]],
  ['Ringkas', [
    { node: 'group_by', label: 'Kelompokkan dan hitung', about: 'Total, rata-rata, atau banyaknya per kelompok.', find: 'group by agregat total jumlah sum rata-rata rekap', suffix: 'rekap', todo: (c) => (none(c.aggs) ? 'Tambah minimal satu hitungan' : (c.aggs as Config[]).some((a) => none(a.name) || (a.fn !== 'count_rows' && none(a.column))) && 'Pilih kolom untuk tiap hitungan') },
    { node: 'window', label: 'Hitung antar baris', about: 'Nomor urut, peringkat, total berjalan, atau selisih dengan baris sebelumnya.', find: 'window rank ranking lag kumulatif berjalan porsi persen', suffix: 'hitung', start: () => ({ name: 'nomor', fn: 'row_number' }), todo: (c) => (none(c.name) ? 'Beri nama kolom barunya' : !NO_COLUMN.has(String(c.fn)) && none(c.column) ? 'Pilih kolom yang dihitung' : ['rank', 'dense_rank'].includes(String(c.fn)) && none(c.order_by) && 'Pilih dasar peringkatnya') },
    { node: 'pivot', label: 'Baris menjadi kolom', about: 'Misalnya tiap bulan menjadi satu kolom.', find: 'pivot melebar wide', suffix: 'melebar', todo: (c) => (none(c.column) ? 'Pilih kolom yang isinya menjadi judul' : none(c.values) ? 'Pilih nilai yang menjadi kolom' : none(c.value) && 'Pilih kolom angkanya') },
    { node: 'unpivot', label: 'Kolom menjadi baris', about: 'Misalnya kolom Januari sampai Desember menjadi satu kolom bulan.', find: 'unpivot memanjang long melt', suffix: 'memanjang', start: () => ({ name_column: 'nama', value_column: 'nilai' }), todo: (c) => none(c.columns) && none(c.pattern) && 'Pilih kolom yang menjadi baris' },
    { node: 'unpivot_groups', label: 'Blok kolom menjadi baris', about: 'Untuk kolom berulang seperti Jan|Ton, Jan|Harga, Feb|Ton, Feb|Harga.', find: 'unpivot groups blok berulang', suffix: 'memanjang', start: () => ({ pattern: '^(?P<group>.+)[|](?P<measure>[^|]+)$', group_column: 'kelompok' }), todo: (c) => none(c.pattern) && 'Isi pola nama kolomnya' },
    { node: 'parse_hierarchy', label: 'Baca tingkatan dari kode', about: 'Kode seperti 1.2.1 dibaca tingkat dan induknya.', find: 'hierarchy level parent induk kode', suffix: 'tingkat', start: () => ({ level_column: 'tingkat', parent_column: 'induk' }), todo: (c) => none(c.column) && 'Pilih kolom kodenya' },
  ]],
  ['Gabung tabel', [
    { node: 'join', label: 'Gabungkan dengan tabel lain', about: 'Tambahkan kolom dari tabel lain yang kuncinya sama, seperti VLOOKUP.', find: 'join merge vlookup lookup cocokkan', suffix: 'gabung', start: () => ({ how: 'left', suffixes: ['', '_2'] }), todo: (c, s) => second(c, s) || (none(c.on) || (c.on as unknown[]).some((o) => typeof o === 'object' && o && (none((o as Config).left) || none((o as Config).right))) ? 'Pilih kolom yang harus sama' : false) },
    { node: 'union', label: 'Tumpuk baris tabel lain', about: 'Tambahkan baris dari tabel yang bentuknya sama.', find: 'union append tumpuk satukan', suffix: 'tumpuk', todo: second },
  ]],
]

/** Window functions that number rows and read no column. */
export const NO_COLUMN = new Set(['row_number', 'rank', 'dense_rank'])
const BY_NODE = new Map(OPERATIONS.flatMap(([, ops]) => ops.map((o) => [o.node, o] as const)))
export const operation = (node: string) => BY_NODE.get(node)

export const todoOf = (s: Step): string | undefined => operation(s.node)?.todo?.(s.config, s) || undefined

/** The engine's message in words, where it is one people meet while editing; its own text stays available. */
export function plainIssue(message: string): { text: string; detail?: string } {
  const gone = /no column '([^']+)'|column "([^"]+)" not found/i.exec(message)
  if (gone) return { text: `Kolom ${gone[1] ?? gone[2]} tidak ada di tabel yang dibaca` }
  const both = /column '([^']+)' is in both tables/i.exec(message)
  if (both) return { text: `Kolom ${both[1]} ada di kedua tabel. Isi akhiran untuk nama yang sama di Opsi lain` }
  return { text: 'Ada yang perlu diperbaiki di sini', detail: message.replace(/^\w+: /, '') }
}
