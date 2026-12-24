import { NO_COLUMN } from '../../operations'

type Config = Record<string, unknown>
export type FieldKind =
  | 'text' | 'number' | 'choice' | 'flag' | 'column' | 'columns' | 'sort' | 'words'
  | 'renames' | 'types' | 'fills' | 'aggs' | 'on' | 'suffixes' | 'condition' | 'formula' | 'values'
export type FieldDef = {
  k: string; kind: FieldKind; label: string; hint?: string; placeholder?: string
  /** What the engine uses when nothing is written. */
  def?: unknown
  /** [value, words]; the first one is the default when there is no `def`. */
  options?: [string, string][]
  when?: (c: Config) => boolean
  /** Columns only: what choosing none of them means. */
  empty?: string
  /** Rarely needed: folded away under "Opsi lain". */
  more?: boolean
}

export const TYPES: [string, string][] = [
  ['DOUBLE', 'angka'], ['BIGINT', 'bilangan bulat'], ['VARCHAR', 'teks'], ['DATE', 'tanggal'], ['TIMESTAMP', 'tanggal dan jam'], ['BOOLEAN', 'ya/tidak'],
]
export const AGG_FN: [string, string, string][] = [
  ['sum', 'Jumlahkan', 'Total'], ['avg', 'Rata-rata', 'Rata-rata'], ['min', 'Terkecil', 'Terkecil'], ['max', 'Terbesar', 'Terbesar'],
  ['count_rows', 'Banyak baris', 'Banyak baris'], ['count', 'Banyak yang terisi', 'Banyak'], ['count_distinct', 'Banyak yang berbeda', 'Jenis'],
  ['first', 'Yang pertama', 'Awal'], ['last', 'Yang terakhir', 'Akhir'], ['join_text', 'Gabungkan teks', 'Daftar'],
]
const fnOf = (c: Config) => String(c.fn ?? '')

export const FIELDS: Record<string, FieldDef[]> = {
  filter: [{ k: 'where', kind: 'condition', label: 'Simpan baris kalau' }],
  sort: [{ k: 'by', kind: 'sort', label: 'Urutkan menurut', hint: 'Tekan panah untuk membalik urutannya.' }],
  dedupe: [{ k: 'keys', kind: 'columns', label: 'Bandingkan', empty: 'Semua kolom', hint: 'Dua baris dianggap ganda kalau isi kolom ini sama.' }],
  drop_rows: [
    { k: 'blank', kind: 'flag', label: 'Buang baris kosong', def: true },
    { k: 'column', kind: 'column', label: 'Periksa kolom', hint: 'Baris juga dibuang menurut isi kolom ini.' },
    { k: 'keep_type', kind: 'choice', label: 'Isinya harus', when: (c) => !!c.column, options: [['', 'apa saja'], ['date', 'tanggal'], ['timestamp', 'tanggal dan jam'], ['double', 'angka'], ['bigint', 'bilangan bulat'], ['boolean', 'ya/tidak']] },
    { k: 'drop_regex', kind: 'text', label: 'Buang yang memuat', placeholder: 'Total', hint: 'Besar kecil huruf berpengaruh. Beberapa kata dipisah dengan |, misalnya Total|Jumlah.', when: (c) => !!c.column },
  ],
  derive: [
    { k: 'name', kind: 'text', label: 'Nama kolom', placeholder: 'Total', hint: 'Nama yang sudah ada berarti kolom itu diganti.' },
    { k: 'expr', kind: 'formula', label: 'Rumus', placeholder: '"Harga" * "Qty"' },
    { k: 'type', kind: 'choice', label: 'Tipe hasil', more: true, options: [['', 'mengikuti rumus'], ...TYPES] },
  ],
  select: [{ k: 'columns', kind: 'columns', label: 'Kolom disimpan' }],
  rename: [{ k: 'mapping', kind: 'renames', label: 'Nama baru' }],
  cast: [
    { k: 'types', kind: 'types', label: 'Tipe baru' },
    { k: 'decimal', kind: 'choice', label: 'Tulisan angka', hint: 'Cara angka ditulis di kolom teks.', options: [['.', '1,234.56'], [',', '1.234,56 (Indonesia)']] },
    { k: 'strict', kind: 'flag', label: 'Hentikan kalau ada yang tidak cocok', hint: 'Kalau tidak, nilai itu menjadi kosong.', more: true, def: false },
  ],
  split_header_token: [
    { k: 'column', kind: 'column', label: 'Kolom asal' },
    { k: 'separator', kind: 'text', label: 'Pemisah', hint: 'Spasi, |, -, atau tanda lain.', when: (c) => c.pattern == null },
    { k: 'into', kind: 'words', label: 'Menjadi kolom' },
    { k: 'drop_source', kind: 'flag', label: 'Buang kolom asal', def: false },
    { k: 'pattern', kind: 'text', label: 'Pola (regex)', hint: 'Menggantikan pemisah. Satu kurung untuk tiap kolom hasil.', more: true },
  ],
  fill_missing: [{ k: 'values', kind: 'fills', label: 'Isi sel kosong dengan' }],
  fill_down: [{ k: 'columns', kind: 'columns', label: 'Kolom diisi' }],
  group_by: [
    { k: 'by', kind: 'columns', label: 'Satu baris per', empty: 'Seluruh tabel' },
    { k: 'aggs', kind: 'aggs', label: 'Yang dihitung' },
  ],
  window: [
    { k: 'fn', kind: 'choice', label: 'Hitung', options: [
      ['row_number', 'Nomor urut'], ['rank', 'Peringkat'], ['dense_rank', 'Peringkat tanpa loncat'], ['sum', 'Total berjalan'], ['share', 'Porsi dari total'],
      ['lag', 'Nilai baris sebelumnya'], ['lead', 'Nilai baris berikutnya'], ['avg', 'Rata-rata berjalan'], ['min', 'Terkecil sejauh ini'], ['max', 'Terbesar sejauh ini'],
      ['count', 'Banyaknya sejauh ini'], ['first_value', 'Nilai pertama'], ['last_value', 'Nilai terakhir'],
    ] },
    { k: 'column', kind: 'column', label: 'Dari kolom', when: (c) => !NO_COLUMN.has(fnOf(c)) },
    { k: 'order_by', kind: 'sort', label: 'Menurut urutan', hint: 'Tanpa urutan, total dan rata-rata dihitung untuk seluruh kelompok.', when: (c) => fnOf(c) !== 'share' },
    { k: 'partition_by', kind: 'columns', label: 'Mulai lagi per', empty: 'Tidak pernah', hint: 'Misalnya per cabang: hitungannya mulai dari awal di tiap cabang.' },
    { k: 'offset', kind: 'number', label: 'Jarak baris', placeholder: '1', when: (c) => ['lag', 'lead'].includes(fnOf(c)) },
    { k: 'name', kind: 'text', label: 'Nama kolom' },
  ],
  pivot: [
    { k: 'column', kind: 'column', label: 'Judul dari kolom', hint: 'Tiap isi kolom ini menjadi satu kolom baru.' },
    { k: 'values', kind: 'values', label: 'Nilai jadi kolom', hint: 'Baris dengan nilai lain tidak ikut.' },
    { k: 'value', kind: 'column', label: 'Isi dari kolom' },
    { k: 'fn', kind: 'choice', label: 'Baris ganda', hint: 'Yang dilakukan kalau ada beberapa baris untuk satu sel.', options: [['sum', 'jumlahkan'], ['avg', 'rata-ratakan'], ['min', 'ambil yang terkecil'], ['max', 'ambil yang terbesar'], ['count', 'hitung banyaknya'], ['first', 'ambil yang pertama'], ['last', 'ambil yang terakhir']] },
    { k: 'by', kind: 'columns', label: 'Satu baris per' },
    { k: 'prefix', kind: 'text', label: 'Awalan nama', more: true },
  ],
  unpivot: [
    { k: 'columns', kind: 'columns', label: 'Kolom jadi baris', when: (c) => c.pattern == null },
    { k: 'keep', kind: 'columns', label: 'Kolom tetap', hint: 'Kolom yang tidak dipilih di sini atau di atas dibuang.' },
    { k: 'name_column', kind: 'text', label: 'Kolom judul', hint: 'Nama kolom baru yang berisi judul-judul lama.', def: 'variable' },
    { k: 'value_column', kind: 'text', label: 'Kolom isi', hint: 'Nama kolom baru yang berisi nilainya.', def: 'value' },
    { k: 'drop_nulls', kind: 'flag', label: 'Lewati sel kosong', def: true },
    { k: 'value_type', kind: 'choice', label: 'Tipe isi', more: true, options: [['', 'otomatis'], ...TYPES] },
    { k: 'pattern', kind: 'text', label: 'Pola (regex)', hint: 'Menggantikan daftar kolom di atas.', more: true },
  ],
  unpivot_groups: [
    { k: 'pattern', kind: 'text', label: 'Pola nama kolom', hint: 'group adalah bloknya, measure adalah kolom di dalamnya. Pola awal cocok untuk Jan|Ton.' },
    { k: 'keep', kind: 'columns', label: 'Kolom tetap' },
    { k: 'group_column', kind: 'text', label: 'Kolom blok', def: 'group' },
    { k: 'drop_empty', kind: 'flag', label: 'Lewati blok yang kosong', more: true, def: true },
  ],
  parse_hierarchy: [
    { k: 'column', kind: 'column', label: 'Kolom kode' },
    { k: 'separator', kind: 'text', label: 'Pemisah', def: '.' },
    { k: 'level_column', kind: 'text', label: 'Kolom tingkat', def: 'level' },
    { k: 'parent_column', kind: 'text', label: 'Kolom induk', def: 'parent' },
  ],
  join: [
    { k: 'on', kind: 'on', label: 'Kolom yang harus sama' },
    { k: 'how', kind: 'choice', label: 'Baris disimpan', def: 'inner', options: [['left', 'Semua tabel pertama'], ['inner', 'Hanya yang cocok'], ['right', 'Semua tabel kedua'], ['full', 'Semua dari keduanya']] },
    { k: 'suffixes', kind: 'suffixes', label: 'Akhiran nama', hint: 'Untuk kolom yang namanya sama di kedua tabel.', more: true },
    { k: 'null_equal', kind: 'flag', label: 'Anggap kosong sama dengan kosong', more: true, def: false },
  ],
  union: [
    { k: 'by', kind: 'choice', label: 'Cocokkan menurut', options: [['name', 'namanya'], ['position', 'urutannya']] },
    { k: 'distinct', kind: 'flag', label: 'Buang baris yang sama persis', def: false },
    { k: 'source_column', kind: 'text', label: 'Kolom asal', hint: 'Tambah kolom dengan nama ini, berisi nomor tabel asal tiap baris.', more: true },
  ],
}
