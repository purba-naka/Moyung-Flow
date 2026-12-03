import { CircleHelp, Play, ShieldAlert, type LucideIcon } from 'lucide-react'
import type { Gate, Pending } from '@/api'
import { riskOf } from '@/lib'

export type Item =
  | { type: 'gate'; key: string; gate: Gate }
  | { type: 'question'; key: string; q: Pending }
  | { type: 'run'; key: string; reason: string; by?: string }

export type Risk = 'tinggi' | 'sedang' | 'info'

export const TITLE: Record<string, string> = {
  after_propose_datasets: 'Dataset usulan perlu disetujui',
  after_spec: 'Spec perlu disetujui',
  on_rebind_drift: 'Sumber berubah bentuk',
  after_run: 'Run terakhir tidak ok',
  before_load: 'Muat ke warehouse perlu disetujui',
  accept_exclusions: 'Kolom yang sengaja dibuang perlu disetujui',
}

export const EFFECT: Record<string, string[]> = {
  after_propose_datasets: ['Run boleh jalan untuk dataset yang sudah dipilih.'],
  after_spec: ['Spec versi ini boleh dijalankan.', 'Setiap simpan spec berikutnya butuh persetujuan baru.'],
  on_rebind_drift: [
    'Run berikutnya boleh jalan pada bentuk file baru ini.',
    'Setelah run itu berhasil, bentuk ini menjadi baseline yang baru.',
    'Spec tidak berubah. Kalau step merujuk kolom lama, validasi akan menolaknya.',
  ],
  after_run: ['Output yang sudah ditulis boleh dipakai dan dimuat walau run tidak ok.'],
  before_load: ['plan_load boleh membuat rencana SQL untuk output ini.', 'Library tidak menjalankan SQL; host yang menjalankan lalu mencatat hasilnya.'],
  accept_exclusions: ['Kolom di bawah boleh tidak masuk output mana pun.'],
}

export const RISK_TEXT: Record<Risk, string> = {
  tinggi: 'Mengubah data atau baseline di luar spec. Periksa perubahan di bawah sebelum menyetujui.',
  sedang: 'Mengizinkan langkah berikutnya untuk versi ini saja.',
  info: 'Hanya informasi; tidak mengubah data.',
}
export const RISK_VARIANT = { tinggi: 'warning', sedang: 'info', info: 'neutral' } as const

export const riskOfItem = (it: Item): Risk => (it.type === 'gate' ? (riskOf(it.gate.checkpoint) as Risk) : it.type === 'run' ? 'sedang' : 'info')

export const TYPE_META: Record<Item['type'], { icon: LucideIcon; label: string; tone: string }> = {
  gate: { icon: ShieldAlert, label: 'Gate', tone: 'text-warning bg-warning/10' },
  question: { icon: CircleHelp, label: 'Pertanyaan agent', tone: 'text-agent bg-agent/10' },
  run: { icon: Play, label: 'Permintaan run', tone: 'text-agent bg-agent/10' },
}
