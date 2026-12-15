import { CircleHelp, Play, ShieldAlert, type LucideIcon } from 'lucide-react'
import type { Gate, Pending } from '@/api'
import { riskOf } from '@/lib'

export type Item =
  | { type: 'gate'; key: string; gate: Gate }
  | { type: 'question'; key: string; q: Pending }
  | { type: 'run'; key: string; reason: string; by?: string }

export type Risk = 'tinggi' | 'sedang' | 'info'

export const TITLE: Record<string, string> = {
  after_propose_datasets: 'Persetujuan dataset',
  after_spec: 'Persetujuan spesifikasi pipeline',
  on_rebind_drift: 'Perubahan struktur sumber',
  after_run: 'Pemeriksaan hasil eksekusi',
  before_load: 'Persetujuan pemuatan data',
  accept_exclusions: 'Persetujuan pengecualian kolom',
}

/** Why the checkpoint exists, in plain words. The backend's own reason is shown under it. */
export const WHY: Record<string, string> = {
  after_propose_datasets: 'Dataset diusulkan dari file sumber. Seseorang perlu memastikan pilihannya benar sebelum pipeline memakainya.',
  after_spec: 'Spesifikasi pipeline punya versi baru. Setiap versi perlu diperiksa manusia sebelum boleh dijalankan.',
  on_rebind_drift: 'File sumber diganti dan strukturnya berbeda dari baseline terakhir yang berhasil.',
  after_run: 'Eksekusi terakhir tidak berhasil penuh. Hasilnya perlu ditinjau sebelum dipakai atau dimuat.',
  before_load: 'Output akan dimuat ke warehouse. Rencana pemuatan butuh izin eksplisit.',
  accept_exclusions: 'Ada kolom angka sumber yang tidak masuk ke output mana pun.',
}

/** What approving does NOT do: an approval never starts work by itself. */
export const NOT_DONE: Record<'run' | 'load', string> = {
  run: 'Persetujuan ini tidak langsung menjalankan pipeline. Eksekusi tetap dimulai dari tombol Jalankan.',
  load: 'Persetujuan ini tidak menjalankan SQL dan tidak memuat data. Rencana dibuat di Muat & ML, lalu dijalankan di luar aplikasi.',
}

export const BLOCKS_LABEL: Record<'run' | 'load', string> = { run: 'eksekusi', load: 'pemuatan' }

export const EFFECT: Record<string, string[]> = {
  after_propose_datasets: ['Eksekusi boleh dimulai untuk dataset yang sudah dipilih.'],
  after_spec: ['Spec versi ini boleh dijalankan.', 'Setiap simpan spec berikutnya butuh persetujuan baru.'],
  on_rebind_drift: [
    'Eksekusi berikutnya boleh berjalan pada struktur file baru ini.',
    'Setelah eksekusi itu berhasil, struktur ini menjadi baseline yang baru.',
    'Spec tidak berubah. Kalau step merujuk kolom lama, validasi akan menolaknya.',
  ],
  after_run: ['Output yang sudah ditulis boleh dipakai dan dimuat walau eksekusi tidak berhasil penuh.'],
  before_load: ['plan_load boleh membuat rencana SQL untuk output ini.', 'Library tidak menjalankan SQL; host yang menjalankan lalu mencatat hasilnya.'],
  accept_exclusions: ['Kolom di bawah boleh tidak masuk output mana pun.'],
}

export const RISK_TEXT: Record<Risk, string> = {
  tinggi: 'Mengubah data atau baseline di luar spec. Periksa perubahan di bawah sebelum menyetujui.',
  sedang: 'Mengizinkan langkah berikutnya untuk versi ini saja.',
  info: 'Hanya informasi; tidak mengubah data.',
}
export const RISK_VARIANT = { tinggi: 'warning', sedang: 'info', info: 'neutral' } as const
export const RISK_LABEL: Record<Risk, string> = { tinggi: 'Tinggi', sedang: 'Sedang', info: 'Informasi' }

export const riskOfItem = (it: Item): Risk => (it.type === 'gate' ? (riskOf(it.gate.checkpoint) as Risk) : it.type === 'run' ? 'sedang' : 'info')

export const TYPE_META: Record<Item['type'], { icon: LucideIcon; label: string; tone: string }> = {
  gate: { icon: ShieldAlert, label: 'Persetujuan', tone: 'text-warning bg-warning/10' },
  question: { icon: CircleHelp, label: 'Pertanyaan agent', tone: 'text-agent bg-agent/10' },
  run: { icon: Play, label: 'Permintaan eksekusi', tone: 'text-agent bg-agent/10' },
}
