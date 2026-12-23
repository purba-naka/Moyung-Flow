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
  dedupe: [{ k: 'keys', kind: 'columns', label: 'Dianggap ganda kalau kolom ini sama', hint: 'Kosongkan untuk membandingkan semua kolom.' }],
  drop_rows: [
    { k: 'blank', kind: 'flag', label: 'Buang baris yang seluruhnya kosong', def: true },
    { k: 'column', kind: 'column', label: 'Lihat juga isi kolom' },
    { k: 'keep_type', kind: 'choice', label: 'Simpan hanya baris yang isinya', when: (c) => !!c.column, options: [['', 'apa saja'], ['date', 'tanggal'], ['timestamp', 'tanggal dan jam'], ['double', 'angka'], ['bigint', 'bilangan bulat'], ['boolean', 'ya/tidak']] },
    { k: 'drop_regex', kind: 'text', label: 'Buang baris yang isinya memuat', placeholder: 'Total', hint: 'Besar kecil huruf berpengaruh. Beberapa kata dipisah dengan |, misalnya Total|Jumlah.', when: (c) => !!c.column },
  ],
  derive: [
    { k: 'name', kind: 'text', label: 'Nama kolom', placeholder: 'Total', hint: 'Nama yang sudah ada berarti kolom itu diganti.' },
    { k: 'expr', kind: 'formula', label: 'Rumus', placeholder: '"Harga" * "Qty"' },
    { k: 'type', kind: 'choice', label: 'Tipe hasilnya', more: true, options: [['', 'mengikuti rumus'], ...TYPES] },
  ],
  select: [{ k: 'columns', kind: 'columns', label: 'Kolom yang disimpan' }],
  rename: [{ k: 'mapping', kind: 'renames', label: 'Nama baru' }],
  cast: [
    { k: 'types', kind: 'types', label: 'Kolom dan tipenya' },
    { k: 'decimal', kind: 'choice', label: 'Angka di teks ditulis', options: [['.', '1,234.56'], [',', '1.234,56 (cara Indonesia)']] },
    { k: 'strict', kind: 'flag', label: 'Hentikan kalau ada nilai yang tidak cocok', hint: 'Kalau tidak, nilai itu menjadi kosong.', more: true, def: false },
  ],
  split_header_token: [
    { k: 'column', kind: 'column', label: 'Kolom yang dipecah' },
    { k: 'separator', kind: 'text', label: 'Dipisah oleh', hint: 'Spasi, |, -, atau tanda lain.', when: (c) => c.pattern == null },
    { k: 'into', kind: 'words', label: 'Menjadi kolom', hint: 'Tulis tiap nama lalu Enter.' },
    { k: 'drop_source', kind: 'flag', label: 'Buang kolom asalnya', def: false },
    { k: 'pattern', kind: 'text', label: 'Pola (regex), menggantikan tanda pemisah', hint: 'Satu kurung untuk tiap kolom hasil.', more: true },
  ],
  fill_missing: [{ k: 'values', kind: 'fills', label: 'Isi sel kosong dengan' }],
  fill_down: [{ k: 'columns', kind: 'columns', label: 'Kolom yang diisi' }],
  group_by: [
    { k: 'by', kind: 'columns', label: 'Satu baris untuk tiap', hint: 'Kosongkan untuk satu baris dari seluruh tabel.' },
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
    { k: 'partition_by', kind: 'columns', label: 'Mulai lagi untuk tiap', hint: 'Misalnya tiap cabang.' },
    { k: 'offset', kind: 'number', label: 'Jarak baris', placeholder: '1', when: (c) => ['lag', 'lead'].includes(fnOf(c)) },
    { k: 'name', kind: 'text', label: 'Nama kolom baru' },
  ],
  pivot: [
    { k: 'column', kind: 'column', label: 'Isi kolom ini menjadi judul kolom' },
    { k: 'values', kind: 'values', label: 'Nilai yang menjadi kolom', hint: 'Baris dengan nilai lain tidak ikut.' },
    { k: 'value', kind: 'column', label: 'Diisi dari kolom' },
    { k: 'fn', kind: 'choice', label: 'Kalau ada beberapa baris', options: [['sum', 'jumlahkan'], ['avg', 'rata-ratakan'], ['min', 'ambil yang terkecil'], ['max', 'ambil yang terbesar'], ['count', 'hitung banyaknya'], ['first', 'ambil yang pertama'], ['last', 'ambil yang terakhir']] },
    { k: 'by', kind: 'columns', label: 'Satu baris untuk tiap' },
    { k: 'prefix', kind: 'text', label: 'Awalan nama kolom', more: true },
  ],
  unpivot: [
    { k: 'columns', kind: 'columns', label: 'Kolom yang menjadi baris', when: (c) => c.pattern == null },
    { k: 'keep', kind: 'columns', label: 'Kolom yang tetap', hint: 'Kolom lain dibuang.' },
    { k: 'name_column', kind: 'text', label: 'Nama kolom untuk judul lama', def: 'variable' },
    { k: 'value_column', kind: 'text', label: 'Nama kolom untuk isinya', def: 'value' },
    { k: 'drop_nulls', kind: 'flag', label: 'Lewati sel kosong', def: true },
    { k: 'value_type', kind: 'choice', label: 'Tipe isinya', more: true, options: [['', 'otomatis'], ...TYPES] },
    { k: 'pattern', kind: 'text', label: 'Pola nama kolom (regex), menggantikan daftar kolom', more: true },
  ],
  unpivot_groups: [
    { k: 'pattern', kind: 'text', label: 'Pola nama kolom', hint: 'group adalah bloknya, measure adalah kolom di dalamnya. Pola awal cocok untuk Jan|Ton.' },
    { k: 'keep', kind: 'columns', label: 'Kolom yang tetap' },
    { k: 'group_column', kind: 'text', label: 'Nama kolom untuk bloknya', def: 'group' },
    { k: 'drop_empty', kind: 'flag', label: 'Lewati blok yang kosong', more: true, def: true },
  ],
  parse_hierarchy: [
    { k: 'column', kind: 'column', label: 'Kolom kode' },
    { k: 'separator', kind: 'text', label: 'Pemisah tingkat', def: '.' },
    { k: 'level_column', kind: 'text', label: 'Nama kolom tingkat', def: 'level' },
    { k: 'parent_column', kind: 'text', label: 'Nama kolom induk', def: 'parent' },
  ],
  join: [
    { k: 'on', kind: 'on', label: 'Kolom yang harus sama' },
    { k: 'how', kind: 'choice', label: 'Baris yang disimpan', def: 'inner', options: [['left', 'Semua baris tabel pertama'], ['inner', 'Hanya yang cocok'], ['right', 'Semua baris tabel kedua'], ['full', 'Semua baris kedua tabel']] },
    { k: 'suffixes', kind: 'suffixes', label: 'Akhiran untuk kolom yang namanya sama', more: true },
    { k: 'null_equal', kind: 'flag', label: 'Anggap kosong sama dengan kosong', more: true, def: false },
  ],
  union: [
    { k: 'by', kind: 'choice', label: 'Kolom dicocokkan menurut', options: [['name', 'namanya'], ['position', 'urutannya']] },
    { k: 'distinct', kind: 'flag', label: 'Buang baris yang sama persis', def: false },
    { k: 'source_column', kind: 'text', label: 'Tambah kolom nomor tabel asal, dengan nama', more: true },
  ],
}
