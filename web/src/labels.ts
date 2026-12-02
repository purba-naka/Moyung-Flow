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
