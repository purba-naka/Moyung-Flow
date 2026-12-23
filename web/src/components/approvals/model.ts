export const TITLE: Record<string, string> = {
  after_propose_datasets: 'Persetujuan dataset',
  after_spec: 'Persetujuan spesifikasi pipeline',
  on_rebind_drift: 'Perubahan struktur sumber',
  after_run: 'Pemeriksaan hasil eksekusi',
  before_load: 'Persetujuan pemuatan data',
  accept_exclusions: 'Persetujuan pengecualian kolom',
}

/** What was decided about, for a list that already says these are decisions. */
export const SUBJECT: Record<string, string> = {
  after_propose_datasets: 'Dataset', after_spec: 'Pipeline', on_rebind_drift: 'Struktur sumber',
  after_run: 'Hasil eksekusi', before_load: 'Pemuatan data', accept_exclusions: 'Kolom yang dikecualikan',
}

/** The same decision as a task, for the card that asks for it. */
export const TASK: Record<string, (ref: string) => string> = {
  after_propose_datasets: (ref) => `Setujui dataset ${ref}?`,
  after_spec: (ref) => `Setujui pipeline ${ref}?`,
  on_rebind_drift: () => 'Terima perubahan struktur sumber?',
  after_run: () => 'Pakai hasil eksekusi terakhir?',
  before_load: (ref) => `Izinkan pemuatan data ${ref}?`,
  accept_exclusions: () => 'Setujui kolom yang tidak dipakai?',
}

/** What stands still until it is answered. */
export const WAITS: Record<'run' | 'load', string> = { run: 'Eksekusi menunggu keputusan ini.', load: 'Pemuatan menunggu keputusan ini.' }

export const RISK: Record<string, string> = {
  on_rebind_drift: 'Setelah eksekusi berikutnya berhasil, struktur ini menjadi acuan baru.',
  before_load: 'Isi database berubah begitu SQL-nya dijalankan.',
}

/** Shown in the confirmation of high-risk decisions. */
export const EFFECT: Record<string, string[]> = {
  on_rebind_drift: [
    'Eksekusi berikutnya boleh berjalan pada struktur file baru ini.',
    'Setelah eksekusi itu berhasil, struktur ini menjadi acuan yang baru.',
    'Pipeline tidak berubah. Kalau ada langkah yang memakai kolom lama, eksekusinya ditolak.',
  ],
  before_load: ['SQL untuk memuat output ini bisa dibuat di Hasil.', 'Aplikasi ini tidak menjalankan SQL-nya. Anda yang menjalankan, lalu mencatat hasilnya.'],
}
