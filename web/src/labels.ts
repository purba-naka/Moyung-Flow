/*
 * Every user-facing word of the flow canvas in one place (Indonesian). Technical names that have no
 * good translation (csv, parquet) stay as they are.
 */
import type { FlowNodeCategory, FlowNodeStatus } from './components/FlowNode/types'

export const STATUS_LABEL: Record<FlowNodeStatus, string> = {
  ok: 'Berhasil',
  blocked: 'Dilewati',
  waiting: 'Menunggu persetujuan',
  failed: 'Gagal',
  running: 'Berjalan',
  idle: 'Belum dijalankan',
}

export const CATEGORY_LABEL: Record<FlowNodeCategory, string> = {
  source: 'Sumber', step: 'Transformasi', check: 'Validasi', output: 'Keluaran', load: 'Muat', ml: 'ML',
}

export const RUN_STATUS_LABEL: Record<string, string> = {
  ok: 'Berhasil',
  partial: 'Berhasil sebagian',
  failed: 'Gagal',
}

export const VERIFY_LABEL: Record<string, string> = {
  ok: 'Semua kolom angka sumber terlacak ke output',
  explained: 'Kolom yang tidak ada di output sudah dikecualikan dengan alasan',
  unexplained: 'Ada kolom angka sumber yang tidak muncul di output',
}

/** Short form for the one-line verification row; the long form is for when something is wrong. */
export const VERIFY_SHORT: Record<string, string> = {
  ok: 'terlacak ke output',
  explained: 'dikecualikan dengan alasan',
}

export const VERIFY_ACTION: Record<string, string> = {
  unexplained: 'Load ke database ditolak sampai kolom ini masuk ke output atau dikecualikan dengan alasan.',
}

/** Header label of a transformation node, by its kind. Unknown kinds show their own name. */
export const KIND_LABEL: Record<string, string> = {
  filter: 'Saring', derive: 'Hitung', group_by: 'Kelompok', aggregate: 'Agregat', join: 'Gabung', union: 'Tumpuk', unpivot: 'Jadi baris',
  pivot: 'Jadi kolom', select: 'Pilih kolom', rename: 'Ganti nama', sort: 'Urut', fill_down: 'Isi ke bawah', drop_rows: 'Buang baris',
  cast: 'Ubah tipe', dedupe: 'Buang ganda', fill_missing: 'Isi kosong', split_header_token: 'Pecah kolom', window: 'Antar baris',
  unpivot_groups: 'Blok jadi baris', parse_hierarchy: 'Tingkatan',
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
  rowsUnit: 'baris',
  draftOwn: 'draf',
  draftBelow: 'ikut berubah',
  reviewNew: 'baru',
  reviewEdited: 'diubah',
  draftTodo: 'belum lengkap',
  sheet: 'lembar',
}

export const RUN_LEVEL_LABEL = {
  ok: 'Berhasil',
  partial: 'Berhasil sebagian',
  failed: 'Gagal',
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
  emptyCells: (n: string) => `${n} sel kosong dibuang`,
}

export const CHECK_RESULT = { passed: 'lolos', failed: 'gagal', warned: 'peringatan' }

/** Everything the co-pilot panel says, in one place. */
export const COPILOT_TEXT = {
  title: 'Co-pilot',
  can: ['Membaca file', 'Menulis spec (sebagai usulan)', 'Memvalidasi'],
  cannot: 'Tidak menjalankan pipeline: Anda yang menekan Jalankan',
  suggestionsHeading: 'Coba tanyakan',
  placeholder: 'Tanya atau minta perubahan…',
  hint: 'Enter kirim · Shift+Enter baris baru',
  planFirst: 'Rencana dulu',
  planFirstTip: 'Sebelum membangun pipeline, co-pilot menunjukkan rencana singkat dan menunggu Anda menjawab "Lanjut". Permintaan kecil tetap langsung dikerjakan.',
  send: 'Kirim',
  stop: 'Berhenti',
  newConversation: 'Percakapan baru',
  history: 'Riwayat percakapan',
  noHistory: 'Belum ada percakapan sebelumnya.',
  working: 'Co-pilot bekerja…',
  llmOpen: 'Model sedang tidak tersedia, pengiriman dijeda.',
  earlier: 'Tampilkan sebelumnya',
  stopped: 'Dihentikan.',
  clearNode: 'Hapus node dari konteks',
  explainPipeline: 'Jelaskan pipeline ini',
  explainPipelinePrompt: 'Jelaskan pipeline ini: sumber, langkah-langkahnya, output, dan pemeriksaan. Singkat dan dengan angka dari eksekusi terakhir bila ada.',
  explainNode: (label: string) => `Jelaskan node ${label}`,
  explainNodePrompt: (label: string) => `Jelaskan node ${label}: apa yang dilakukannya, input dan outputnya, dan hasil eksekusi terakhir.`,
  fixWarnings: (n: number) => `Perbaiki ${n} peringatan di eksekusi terakhir`,
  fixWarningsPrompt: (n: number, items: string[]) =>
    `Perbaiki ${n} peringatan di eksekusi terakhir:\n${items.map((t) => `- ${t}`).join('\n')}\nUsulkan perubahan spec yang menanganinya. Jangan menjalankan pipeline.`,
  dropTotals: (rows: string, node: string) => `Buang ${rows} baris total dari ${node}`,
  dropTotalsPrompt: (node: string, column: string, rows: string) =>
    `Buang ${rows} baris total (label di kolom "${column}") dari output ${node}. Tambahkan langkah drop_rows di depan output itu dan usulkan sebagai perubahan spec.`,
  readBelow: (rows: string, node: string) => `Baca ${rows} baris di bawah tabel ${node}`,
  readBelowPrompt: (node: string, rows: string) =>
    `Sumber ${node} berhenti membaca sebelum ${rows} baris terisi di bawah tabel. Periksa apakah baris itu bagian dari data atau total, lalu usulkan perubahan region.end bila perlu dibaca.`,
  whyLost: (n: string) => `Kenapa ${n} kolom hilang?`,
  whyLostPrompt: (n: string, names: string[]) =>
    `Eksekusi terakhir menandai ${n} kolom angka sumber yang tidak sampai ke output, antara lain: ${names.join(', ')}. Jelaskan kenapa dan apa pilihannya (masukkan ke output atau kecualikan dengan alasan).`,
  buildFromFiles: 'Buat pipeline dari file ini',
  buildFromFilesPrompt: 'Buat pipeline dari file yang sudah saya unggah: petakan file, pilih tabel yang relevan, lalu usulkan spec yang tervalidasi.',
  explainFiles: 'Jelaskan struktur file',
  explainFilesPrompt: 'Jelaskan struktur file yang sudah saya unggah: sheet, tabel, dan kolom pentingnya.',
  whatToUpload: 'Apa yang perlu saya siapkan?',
  whatToUploadPrompt: 'Proyek ini belum punya file. Apa yang perlu saya unggah dan format apa yang bisa dibaca?',
  checkBeforeRun: 'Periksa spec sebelum dijalankan',
  checkBeforeRunPrompt: 'Validasi spec yang tersimpan dan beri tahu risiko yang perlu saya periksa sebelum menekan Jalankan.',
  proposalTitle: 'Usulan perubahan spec',
  proposalStatus: { pending: 'menunggu keputusan', applied: 'diterapkan', rejected: 'ditolak', stale: 'kedaluwarsa' },
  apply: 'Terapkan',
  reject: 'Tolak',
  notSavedYet: 'Belum disimpan. Spec baru berubah setelah Anda menekan Terapkan.',
  appliedAs: (v: number) => `Diterapkan sebagai spec v${v}.`,
  staleHelp: 'Spec berubah sejak usulan ini. Minta co-pilot lagi.',
  change: { added: 'baru', changed: 'diubah', removed: 'dihapus' },
  validationOk: 'valid',
  validationTitle: 'Hasil validasi',
  runRequestTitle: 'Co-pilot meminta eksekusi',
  runWillTest: 'Yang akan diuji',
  runNow: 'Jalankan',
  runNeedsApproval: 'Perlu persetujuan dulu',
  running: 'Berjalan…',
  seeRun: 'Lihat di Eksekusi',
  approvalPending: 'Menunggu persetujuan',
  approvalDone: 'Disetujui',
  approvalLink: 'Buka Persetujuan',
} as const

/** One Indonesian word per concept on the data pages (Discovery, Automation, Knowledge, Load). */
export const TERM = {
  upload: 'Unggah',
  watchFolder: 'folder pantauan',
  knowledge: 'pengetahuan',
  scanNow: 'Pindai sekarang',
  trigger: 'Pemicu',
  keyCandidate: 'kandidat kunci',
  outlier: 'pencilan',
  distinct: 'nilai unik',
}
