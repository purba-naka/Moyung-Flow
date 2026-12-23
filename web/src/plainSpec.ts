import type { Change, Section, SpecItem } from './specChanges'
import { fmtValue } from './specChanges'

/* What a part of the spec does, in everyday Indonesian. The exact rule is always one click away. */

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : fmtValue(x))) : typeof v === 'string' ? [v] : [])

/** "A, B dan C"; a long list is cut and says how much is left. */
export function words(list: string[], max = 6): string {
  const shown = list.length > max ? [...list.slice(0, max - 1), `${list.length - max + 1} lainnya`] : list
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} dan ${shown.at(-1)}`
}

const EXPR: [RegExp, string][] = [
  [/\s+IS\s+NOT\s+NULL\b/gi, ' tidak kosong'], [/\s+IS\s+NULL\b/gi, ' kosong'],
  [/\bNOT\s+IN\b/gi, 'bukan salah satu dari'], [/\bIN\b/gi, 'salah satu dari'],
  [/\bAND\b/gi, 'dan'], [/\bOR\b/gi, 'atau'],
  [/>=/g, '≥'], [/<=/g, '≤'], [/<>|!=/g, '≠'], [/ \* /g, ' × '],
]

/** A SQL expression without its column quotes and with words for its operators. Text and column names are left as they are. */
export function plainExpr(sql: string): string {
  return sql.split(/('(?:[^']|'')*'|"(?:[^"]|"")*")/).map((part, i) => {
    if (i % 2) return part.startsWith('"') ? part.slice(1, -1).replace(/""/g, '"') : part
    return EXPR.reduce((s, [re, to]) => s.replace(re, to), part)
  }).join('')
}

const FN: Record<string, string> = { sum: 'jumlah', avg: 'rata-rata', min: 'nilai terkecil', max: 'nilai terbesar', count: 'banyaknya', first: 'nilai pertama', last: 'nilai terakhir' }
const WINDOW: Record<string, string> = {
  ...FN, row_number: 'nomor urut', rank: 'peringkat', dense_rank: 'peringkat', lag: 'nilai baris sebelumnya', lead: 'nilai baris berikutnya',
  first_value: 'nilai pertama', last_value: 'nilai terakhir', share: 'porsi',
}
const JOIN: Record<string, string> = {
  inner: 'hanya baris yang cocok', left: 'semua baris tabel pertama dipertahankan', right: 'semua baris tabel kedua dipertahankan', full: 'semua baris kedua tabel dipertahankan',
}

/* Rules written by "Pakai perbaikan ini" (repair.py) say what they are for; as formulas nobody could check them. */
const REPAIR_ROWS = /^NOT \((?:"(?:[^"]|"")+" IS NULL(?: AND )?)+\)(?: AND NOT coalesce\((?:"(?:[^"]|"")+"|'(?:[^']|'')*'|[^"'])*, false\))+$/
const BRACKETS = /^(replace\()?regexp_replace\(trim\("(?:[^"]|"")+"\), '\^\\\(\(\.\*\)\\\)\$', '-\\1'\)(, ',', ''\))?$/
const THOUSANDS = /^replace\(trim\("(?:[^"]|"")+"\), ',', ''\)$/

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v != null && typeof v === 'object' && !Array.isArray(v)
const pairs = (v: unknown, sep: string) => words(isObj(v) ? Object.entries(v).map(([k, x]) => `${k}${sep}${fmtValue(x)}`) : [])
const agg = (a: unknown) => {
  if (!isObj(a)) return fmtValue(a)
  const what = [FN[String(a.fn)] ?? String(a.fn ?? ''), a.column].filter(Boolean).join(' ')
  return a.name ? `${a.name} (${what})` : what
}
const sorted = (k: string) => (k.startsWith('-') ? `${k.slice(1)} (terbesar dulu)` : k)

function step(kind: string, r: Obj): string {
  const inputs = words(strs(r.inputs))
  switch (kind) {
    case 'derive':
      if (BRACKETS.test(String(r.expr))) return `Membaca angka dalam kurung di ${r.name} sebagai minus`
      if (THOUSANDS.test(String(r.expr))) return `Membuang koma pemisah ribuan di ${r.name}`
      return `Menghitung kolom ${r.name} dari ${plainExpr(String(r.expr ?? ''))}`
    case 'filter':
      if (REPAIR_ROWS.test(String(r.where))) return 'Membuang baris judul, catatan, dan baris kosong'
      return `Hanya menyimpan baris dengan ${plainExpr(String(r.where ?? ''))}`
    case 'group_by': return `Merangkum ${strs(r.by).length ? `per ${words(strs(r.by))}` : 'semua baris'}: ${words((Array.isArray(r.aggs) ? r.aggs : []).map(agg))}`
    case 'sort': return `Mengurutkan menurut ${words(strs(r.by).map(sorted))}`
    case 'join': return `Menggabungkan ${inputs} menurut ${words(strs(r.on))}${JOIN[String(r.how)] ? `; ${JOIN[String(r.how)]}` : ''}`
    case 'union': return `Menumpuk baris dari ${inputs}${r.distinct === true ? ', tanpa baris ganda' : ''}`
    case 'select': return `Hanya menyimpan kolom ${words(strs(r.columns))}`
    case 'rename': return `Mengganti nama kolom ${pairs(r.mapping, ' jadi ')}`
    case 'cast': {
      const types = isObj(r.types) ? r.types : {}
      if (Object.keys(types).length && Object.values(types).every((t) => t === 'DOUBLE')) return `Mengubah ${words(Object.keys(types))} menjadi angka`
      return `Mengubah tipe kolom ${pairs(r.types, ' jadi ')}`
    }
    case 'dedupe': return strs(r.keys).length ? `Membuang baris ganda menurut ${words(strs(r.keys))}` : 'Membuang baris yang sama persis'
    case 'drop_rows': return `Membuang baris yang bukan data${typeof r.column === 'string' ? `, dilihat dari kolom ${r.column}` : ''}`
    case 'fill_down': return `Mengisi sel kosong di ${words(strs(r.columns))} dengan nilai di atasnya`
    case 'fill_missing': return `Mengisi nilai kosong: ${pairs(r.values, ' = ')}`
    case 'pivot': return `Menjadikan tiap nilai ${r.column} sebuah kolom, berisi ${FN[String(r.fn ?? 'sum')] ?? r.fn} ${r.value}`
    case 'unpivot': return 'Mengubah kolom menjadi baris'
    case 'unpivot_groups': return 'Mengubah blok kolom yang berulang menjadi baris'
    case 'split_header_token': return `Memecah kolom ${r.column} menjadi ${words(strs(r.into))}`
    case 'parse_hierarchy': return `Membaca tingkatan dari kode di kolom ${r.column}`
    case 'window': return `Menghitung kolom ${r.name}: ${[WINDOW[String(r.fn)] ?? r.fn, r.column].filter(Boolean).join(' ')}${strs(r.partition_by).length ? ` per ${words(strs(r.partition_by))}` : ''}`
    default: return `Menjalankan langkah ${kind}`
  }
}

function between(r: Obj): string {
  if (r.min != null && r.max != null) return `antara ${fmtValue(r.min)} dan ${fmtValue(r.max)}`
  return r.min != null ? `minimal ${fmtValue(r.min)}` : r.max != null ? `maksimal ${fmtValue(r.max)}` : 'sesuai batas'
}

function check(kind: string, r: Obj): string {
  const at = r.table ? ` di ${r.table}` : ''
  switch (kind) {
    case 'not_null': return `Memastikan ${words(strs(r.columns))}${at} tidak kosong`
    case 'unique': return `Memastikan ${words(strs(r.columns))}${at} tidak ganda`
    case 'range': return `Memastikan ${r.column}${at} ${between(r)}`
    case 'accepted_values': return `Memastikan ${r.column}${at} hanya berisi ${words(strs(Array.isArray(r.values) ? r.values.map(String) : []))}`
    case 'regex': return `Memastikan ${r.column}${at} mengikuti pola tertentu`
    case 'row_count': return `Memastikan ${r.table ?? 'tabel'} punya ${between(r)} baris`
    case 'duplicate_rows': return `Memastikan tidak ada baris ganda${at}`
    case 'foreign_key': return `Memastikan setiap ${r.column}${at} ada di ${r.ref_table}`
    case 'reconcile': return 'Mencocokkan total dua angka'
    default: return `Menjalankan pemeriksaan ${kind}`
  }
}

/** One plain line for a part, whatever happened to it. */
export function plain(i: Pick<SpecItem, 'section' | 'name' | 'kind' | 'raw'>): string {
  const r = i.raw
  if (i.section === 'steps') return step(i.kind, r)
  if (i.section === 'checks') return check(i.kind, r)
  if (i.section === 'outputs') return `Menulis ${r.input ?? 'hasil'} ke file ${r.format ?? 'parquet'}${r.load != null ? ', siap dimuat ke database' : ''}`
  if (i.section === 'sources') return `Membaca file ${r.file_role ?? i.name}`
  return 'Pengaturan lain'
}

const NOUN: Record<Section, string> = { sources: 'sumber', steps: 'langkah', checks: 'pemeriksaan', outputs: 'output', other: 'pengaturan' }
const ORDER: Section[] = ['sources', 'steps', 'checks', 'outputs', 'other']

/** "2 langkah dan 1 output baru; 1 pemeriksaan dihapus" */
export function summarizeChanges(items: SpecItem[], compared: boolean): string {
  const count = (c: Change) => words(ORDER.flatMap((s) => { const n = items.filter((i) => i.section === s && i.change === c).length; return n ? [`${n} ${NOUN[s]}`] : [] }))
  if (!compared) return `Versi pertama: ${count('added') || 'masih kosong'}`
  const parts = ([['added', 'baru'], ['changed', 'diubah'], ['removed', 'dihapus']] as const).flatMap(([c, w]) => { const t = count(c); return t ? [`${t} ${w}`] : [] })
  return parts.join('; ') || 'Isinya tidak berubah'
}
