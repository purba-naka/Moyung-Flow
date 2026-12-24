import type { Gate } from '@/api'
import { versionOf } from '@/specChanges'

/** A gate that is answered by looking at what is in the spec version. */
export const isAboutSpec = (g: Gate) => versionOf(g.ref) != null && !g.drift && !g.excluded && g.checkpoint !== 'before_load' && g.checkpoint !== 'after_run'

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

/** Two approvals of one version need two names; a single one is about the pipeline. */
export const isOnlySpecGate = (g: Gate, gates: Gate[]) => isAboutSpec(g) && gates.filter((x) => x.blocking && isAboutSpec(x)).length === 1
/** What a decision is about, by the same name wherever it is mentioned. */
export const subjectOf = (g: Gate, gates: Gate[]) => (isOnlySpecGate(g, gates) ? SUBJECT.after_spec : SUBJECT[g.checkpoint]) ?? g.checkpoint

/** The same decision as a task, for the card that asks for it. */
export const TASK: Record<string, (ref: string) => string> = {
  after_propose_datasets: (ref) => `Setujui dataset ${ref}?`,
  after_spec: (ref) => `Setujui pipeline ${ref}?`,
  on_rebind_drift: () => 'Terima perubahan struktur sumber?',
  after_run: () => 'Pakai hasil eksekusi terakhir?',
  before_load: (ref) => `Izinkan pemuatan data ${ref}?`,
  accept_exclusions: () => 'Setujui kolom yang tidak dipakai?',
}

export const RISK: Record<string, string> = {
  on_rebind_drift: 'Setelah eksekusi berikutnya berhasil, struktur ini menjadi acuan baru.',
  before_load: 'Setelah ini, output bisa dikirim ke database dan mengubah isinya.',
}

/** Shown in the confirmation of high-risk decisions. */
export const EFFECT: Record<string, string[]> = {
  on_rebind_drift: [
    'Eksekusi berikutnya boleh berjalan pada struktur file baru ini.',
    'Setelah eksekusi itu berhasil, struktur ini menjadi acuan yang baru.',
    'Pipeline tidak berubah. Kalau ada langkah yang memakai kolom lama, eksekusinya ditolak.',
  ],
  before_load: ['Output ini boleh dikirim ke database dari halaman Hasil.', 'Belum ada yang terkirim sekarang. Pengiriman baru mulai kalau seseorang menekan Kirim sekarang, atau menjalankan sendiri SQL-nya.'],
}
