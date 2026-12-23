export const TITLE: Record<string, string> = {
  after_propose_datasets: 'Persetujuan dataset',
  after_spec: 'Persetujuan spesifikasi pipeline',
  on_rebind_drift: 'Perubahan struktur sumber',
  after_run: 'Pemeriksaan hasil eksekusi',
  before_load: 'Persetujuan pemuatan data',
  accept_exclusions: 'Persetujuan pengecualian kolom',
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

export const BLOCKS_LABEL: Record<'run' | 'load', string> = { run: 'eksekusi', load: 'pemuatan' }

export const RISK: Record<string, string> = {
  on_rebind_drift: 'Setelah eksekusi berikutnya berhasil, struktur ini menjadi baseline baru.',
  before_load: 'Output di bawah akan masuk ke warehouse.',
}

/** Shown in the confirmation of high-risk decisions. */
export const EFFECT: Record<string, string[]> = {
  on_rebind_drift: [
    'Eksekusi berikutnya boleh berjalan pada struktur file baru ini.',
    'Setelah eksekusi itu berhasil, struktur ini menjadi baseline yang baru.',
    'Spec tidak berubah. Kalau step merujuk kolom lama, validasi akan menolaknya.',
  ],
  before_load: ['plan_load boleh membuat rencana SQL untuk output ini.', 'Library tidak menjalankan SQL; host yang menjalankan lalu mencatat hasilnya.'],
}
