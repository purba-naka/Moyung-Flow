/*
 * Every user-facing word of the flow canvas in one place (Indonesian). Technical names that have no
 * good translation (unpivot, join, csv, parquet) stay as they are.
 */
import type { FlowNodeCategory, FlowNodeStatus } from './components/FlowNode/types'

export const STATUS_LABEL: Record<FlowNodeStatus, string> = {
  ok: 'ok',
  blocked: 'dilewati',
  waiting: 'menunggu persetujuan',
  failed: 'gagal',
  idle: 'belum dijalankan',
}

export const CATEGORY_LABEL: Record<FlowNodeCategory, string> = {
  source: 'Sumber', step: 'Transformasi', check: 'Validasi', output: 'Keluaran', load: 'Muat', ml: 'ML',
}

export const RUN_STATUS_LABEL: Record<string, string> = {
  ok: 'Berhasil',
  partial: 'Sebagian: ada output dilewati',
  failed: 'Gagal',
}

export const VERIFY_LABEL: Record<string, string> = {
  ok: 'Semua kolom angka sumber terlacak ke output',
  explained: 'Kolom yang tidak ada di output sudah dikecualikan dengan alasan',
  unexplained: 'Ada kolom angka sumber yang tidak muncul di output',
}

export const VERIFY_ACTION: Record<string, string> = {
  unexplained: 'Load ke database ditolak sampai kolom ini masuk ke output atau dikecualikan dengan alasan.',
}

/** Header label of a transformation node, by its kind. Unknown kinds show their own name. */
export const KIND_LABEL: Record<string, string> = {
  filter: 'Saring', group_by: 'Kelompok', aggregate: 'Agregat', join: 'Gabung', union: 'Union', unpivot: 'Unpivot',
  pivot: 'Pivot', select: 'Pilih kolom', rename: 'Ganti nama', sort: 'Urut', fill_down: 'Isi ke bawah', drop_rows: 'Buang baris',
}

/** Config keys as shown in node summaries (not in the editor form, which follows the node's own schema). */
export const FIELD_LABEL: Record<string, string> = {
  where: 'kondisi', keep: 'id', columns: 'kolom', by: 'kelompok', on: 'kunci', pattern: 'pola', how: 'jenis',
  name_column: 'kolom nama', value_column: 'kolom nilai', value_type: 'tipe nilai', drop_nulls: 'buang null',
}

export const TXT = {
  written: 'ditulis',
  skipped: 'dilewati',
  idColumns: 'id',
  valueColumns: (n: number) => `${n} kolom nilai`,
  result: 'hasil',
  nullsDropped: (n: string, of: string) => `${n} null dibuang (dari ${of})`,
  nullsKept: 'null dipertahankan',
  unusedColumns: (n: number) => `${n} kolom tidak dipakai`,
  rowsDropped: (n: string, pct: string) => `−${n} baris${pct ? ` (${pct})` : ''}`,
  expected: 'diharapkan',
  actual: 'aktual',
  badRows: (n: string) => `${n} baris bermasalah`,
  gate: (names: string) => `validasi ${names} gagal`,
  condition: 'kondisi',
  sheet: 'lembar',
}

export const RUN_LEVEL_LABEL = {
  ok: 'ok',
  partial: 'sebagian',
  failed: 'gagal',
  warnings: (n: number) => `${n} peringatan`,
  lost: (n: number) => `${n} kolom hilang`,
  blocked: (n: number) => `${n} output dilewati`,
}

export const NOTICE_TEXT = {
  source_rows_unread: {
    title: (p: Record<string, string | number>, fmt: (n: number) => string) => `${fmt(Number(p.unread_rows))} baris di bawah tabel tidak terbaca`,
    impact: (p: Record<string, string | number>, fmt: (n: number) => string) =>
      `Pembacaan berhenti setelah ${p.blank_gap} baris kosong; ${fmt(Number(p.unread_rows))} baris terisi di bawahnya tidak ikut diproses.`,
  },
  output_total_label: {
    title: (p: Record<string, string | number>, fmt: (n: number) => string) => `${fmt(Number(p.rows))} baris total ikut masuk output`,
    impact: (p: Record<string, string | number>) => `Kolom "${p.column}" memuat label total/jumlah; angkanya bisa terhitung dua kali.`,
  },
  excel_errors: {
    title: (p: Record<string, string | number>, fmt: (n: number) => string) => `${fmt(Number(p.cells))} sel berisi error Excel`,
    impact: () => 'Sel itu dibaca sebagai kosong. Perbaiki di workbook atau isi dengan fill_missing.',
  },
  merged_cells: {
    title: (p: Record<string, string | number>, fmt: (n: number) => string) => `${fmt(Number(p.cells))} sel gabungan melintasi beberapa baris data`,
    impact: () => 'Hanya baris pertama yang berisi nilai; sisanya terbaca kosong. Gunakan fill_down pada kolom itu.',
  },
  header_in_data: {
    title: () => 'Header menjangkau baris data',
    impact: (p: Record<string, string | number>) => `header_rows ${p.header_rows} mencapai baris ${p.row} lembar "${p.sheet}"; nilai data menjadi nama kolom.`,
  },
  nan_values: {
    title: (p: Record<string, string | number>, fmt: (n: number) => string) => `${fmt(Number(p.values))} nilai NaN di kolom "${p.column}"`,
    impact: () => 'Teks seperti "NaN" terbaca sebagai angka. Saring atau perbaiki.',
  },
} as const

export const SUGGESTION_LABEL = {
  set_region_end: (p: Record<string, string | number>) => `Tambah ${p.end}`,
  add_drop_rows: () => 'Tambah langkah drop_rows (drop_regex)',
}

export const ROW_CHANGE = {
  none: '—',
  rowsDropped: (n: string) => `−${n} baris`,
  rowsAdded: (n: string) => `+${n} baris`,
  emptyCells: (n: string) => `${n} sel kosong dibuang`,
}

export const CHECK_RESULT = { passed: 'lolos', failed: 'gagal', warned: 'peringatan' }
