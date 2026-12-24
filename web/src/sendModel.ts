import type { Gate, Job, RunReport } from './api'
import { gateReason } from './gates'
import { words } from './plainSpec'

/* What stands between a written file and a database table, and the SQL plan in everyday words. */

export type Target = { table: string; mode: 'replace' | 'append' | 'merge'; keys?: string[] }
export type OutputSpec = { input: string; format?: string; load?: Target | null }
export type Platform = 'snowflake' | 'databricks' | 'bigquery'

/** Each platform has its own words for the same three parts of an address. */
export const PLATFORM: Record<Platform, { name: string; database: string; schema: string; stage: string; example: [string, string, string]; sendHint: string }> = {
  snowflake: { name: 'Snowflake', database: 'Database', schema: 'Schema', stage: 'Stage', example: ['ANALYTICS', 'SALES', '@stage_saya'], sendHint: 'Perintah PUT dijalankan dari SnowSQL di komputer yang menyimpan file ini.' },
  databricks: { name: 'Databricks', database: 'Catalog', schema: 'Schema', stage: 'Lokasi file', example: ['main', 'sales', '/Volumes/main/sales/masuk'], sendHint: 'Unduh filenya, lalu taruh di lokasi file yang Anda isi.' },
  bigquery: { name: 'BigQuery', database: 'Project', schema: 'Dataset', stage: 'Folder Cloud Storage', example: ['proyek-saya', 'sales', 'gs://bucket-saya/masuk'], sendHint: 'Unduh filenya, lalu taruh di folder Cloud Storage yang Anda isi.' },
}

/** What the target table will look like afterwards. */
export function effect(t: Target, rows: string): string {
  if (t.mode === 'replace') return `Seluruh isi tabel ${t.table} diganti dengan ${rows} baris ini.`
  if (t.mode === 'merge') return `Baris di tabel ${t.table} dengan ${words(t.keys ?? [])} yang sama diperbarui, sisanya ditambahkan. ${rows} baris dikirim.`
  return `${rows} baris ditambahkan ke tabel ${t.table}. Isi yang lama tetap.`
}

type LoadRecord = Job['loads'][number]
const seconds = (iso?: string) => Math.floor(Date.parse(iso ?? '') / 1000)

/** A file is written anew by every run, so only what was sent after the last run counts as sent. */
function isCurrent(l: LoadRecord, run: Job['runs'][number] | undefined) {
  if (!run) return false
  const sent = seconds(l.at), made = seconds(run.at)
  return Number.isNaN(sent) || Number.isNaN(made) ? l.ref === run.ref : sent >= made
}

export type SavedPlan = { output: string; ref: string; table: string; platform: Platform; text: string; address: string; /** When the run was made that the plan is about. */ run: string; /** Records of this output when the plan was made. */ sent: number }

const recordsOf = (job: Job, output: string) => job.loads.filter((l) => l.output === output)

/** The plan kept in this browser is about the file as it is now. */
export function matches(job: Job, output: string, saved: SavedPlan | null): boolean {
  const p = job.planned
  return !!saved && !!p && p.output === output && saved.output === output && saved.ref === p.ref && saved.table === p.table && saved.platform === p.platform && saved.run === job.runs.at(-1)?.at
}

/** A plan was made for this output as it is now, and nobody said yet how it went. */
export function awaitsRecord(job: Job, output: string, saved: SavedPlan | null): boolean {
  const p = job.planned
  if (!p || p.output !== output || p.ref !== job.runs.at(-1)?.ref || p.ref !== `v${job.spec_version}`) return false
  const mine = recordsOf(job, output)
  if (matches(job, output, saved)) return mine.length <= saved!.sent
  return !mine.some((l) => l.ref === p.ref && l.table === p.table)
}

/** What a send is doing, in the order it happens. */
const PHASE: Record<string, string> = {
  connect: 'Menyambung', check: 'Memeriksa tabel tujuan', upload: 'Mengunggah file', create: 'Menyiapkan tabel', copy: 'Memasukkan isi file',
  merge: 'Memperbarui baris', cleanup: 'Membereskan', count: 'Mencocokkan jumlah baris',
}
export const phaseText = (phase: string) => PHASE[phase] ?? 'Mengirim'

export type SendState = { kind: 'file' | 'todo' | 'waiting' | 'old' | 'sending' } | { kind: 'done' | 'failed'; record: LoadRecord }
export function sendState(job: Job, output: string, target: Target | null | undefined, saved: SavedPlan | null): SendState {
  if (job.sending?.output === output) return { kind: 'sending' }
  if (awaitsRecord(job, output, saved)) return { kind: 'waiting' }
  const last = recordsOf(job, output).at(-1)
  if (last && isCurrent(last, job.runs.at(-1))) return { kind: last.status === 'ok' ? 'done' : 'failed', record: last }
  if (last?.status === 'ok') return { kind: 'old' }
  return { kind: target ? 'todo' : 'file' }
}

export type Hurdle = { key: string; text: string; go: 'approvals' | 'flow' }
const GATE_TEXT: Record<string, string> = {
  before_load: 'Pengiriman ke database belum disetujui.',
  after_run: 'Eksekusi terakhir tidak berhasil penuh, dan hasilnya belum disetujui untuk dipakai.',
  accept_exclusions: 'Kolom yang sengaja tidak dipakai belum disetujui.',
}

/** Everything moyung's plan_load would refuse on, before it is asked, in the order to solve it. */
export function hurdles(job: Job, gates: Gate[], report: RunReport): Hurdle[] {
  const out: Hurdle[] = []
  const now = `v${job.spec_version}`
  const stale = job.spec_version != null && report.ref !== now
  const say = (g: Gate, text: string) => { const why = gateReason(g.reason); return why && why !== 'Belum disetujui.' ? `${text} ${why}` : text }
  if (stale) {
    for (const g of gates) if (g.blocking && g.blocks === 'run') out.push({ key: g.checkpoint, text: say(g, `Pipeline ${now} belum disetujui.`), go: 'approvals' })
    out.push({ key: 'run', text: `Pipeline ${now} belum dijalankan. Hasil di halaman ini masih dari ${report.ref ?? 'versi lama'}.`, go: 'flow' })
  }
  const lost = (report.verify?.lost ?? []).map(String)
  if (lost.length && !stale) out.push({ key: 'lost', text: `${lost.length} kolom angka sumber tidak masuk ke hasil mana pun: ${words(lost)}. Masukkan ke hasil, atau kecualikan dengan alasan.`, go: 'flow' })
  for (const g of gates) if (g.blocking && g.blocks === 'load') out.push({ key: g.checkpoint, text: say(g, GATE_TEXT[g.checkpoint] ?? `${g.checkpoint} belum disetujui.`), go: 'approvals' })
  return out
}

/* ---------------- the SQL plan ---------------- */

export type PlanStep = { kind: string; title: string; sql: string }
export type Plan = { steps: PlanStep[]; notes: string[] }

const WHY: [RegExp, string][] = [
  [/^send the parquet file to the stage/, 'Kirim file ke stage'],
  [/^put the parquet file in the Cloud Storage/, 'Taruh file di folder Cloud Storage'],
  [/^put the parquet file where/, 'Taruh file di lokasi yang bisa dibaca tabel'],
  [/^make the table if it is not there/, 'Buat tabelnya kalau belum ada'],
  [/^the table's shape changed/, 'Buat ulang tabelnya, karena kolomnya berubah'],
  [/^replace the table with an empty one/, 'Ganti tabelnya dengan yang kosong'],
  [/^a scratch table/, 'Buat tabel sementara'],
  [/^load the file into (the|a) scratch table/, 'Masukkan file ke tabel sementara'],
  [/^load the file$/, 'Masukkan isi file'],
  [/^start one transaction/, 'Mulai transaksi, supaya isi lama kembali kalau gagal'],
  [/^empty the table/, 'Kosongkan tabelnya'],
  [/^keep the new rows/, 'Simpan isi yang baru'],
  [/^add the rows \(a file loaded in the last 64 days/, 'Tambahkan barisnya. Snowflake melewati file yang sudah dimuat dalam 64 hari terakhir'],
  [/^add the rows \(COPY INTO skips/, 'Tambahkan barisnya. Databricks melewati file yang sudah pernah dimuat'],
  [/^create the table if needed, then add/, 'Buat tabelnya kalau belum ada, lalu tambahkan barisnya'],
  [/^replace the table; if the load fails/, 'Ganti isi tabel. Kalau gagal, isi lama tidak berubah'],
  [/^update rows with the same keys/, 'Perbarui baris yang kuncinya sama, tambahkan sisanya'],
  [/^remove the scratch table/, 'Hapus tabel sementara'],
]
/** Notes moyung adds to every plan of a platform; a column they are about makes the plan fail, so they say nothing new. */
const ALWAYS = /^(a HUGEINT above 38 digits|unsigned integers and HUGEINT|UBIGINT and HUGEINT)/
const NOTE: [RegExp, string][] = [
  [/^the table was not compared with the file.*/, 'Tabel tujuan belum dibandingkan dengan file. Isi kolom tabelnya di alamat tujuan kalau tabelnya sudah ada.'],
  [/^the table's shape changes: /, 'Kolom tabel tujuan berubah: '],
  [/^a column name with a space.*/, 'Ada nama kolom dengan spasi atau tanda baca; tabel dibuat dengan column mapping supaya bisa menampungnya.'],
  [/^a TIMESTAMP without a zone.*/, 'Kolom waktu tanpa zona dibuat sebagai DATETIME. Periksa kolom itu setelah pengiriman pertama.'],
]
const translate = (text: string, map: [RegExp, string][]) => { const hit = map.find(([re]) => re.test(text)); return hit ? text.replace(hit[0], hit[1]) : text }

/** moyung's plan text as steps; null when it is not in the known form, so the text itself can be shown. */
export function parsePlan(text: string): Plan | null {
  const steps: PlanStep[] = [], notes: string[] = []
  for (const line of text.split('\n').slice(1)) {
    const head = /^ {2}\d+\. (\w+): (.*)$/.exec(line)
    if (head) steps.push({ kind: head[1], title: WHY.find(([re]) => re.test(head[2]))?.[1] ?? head[2], sql: '' })
    else if (line.startsWith('  warning: ')) { const w = line.slice(11); if (!ALWAYS.test(w)) notes.push(translate(w, NOTE)) }
    else if (line.startsWith('       ') && steps.length) { const s = steps[steps.length - 1]; s.sql += (s.sql ? '\n' : '') + line.slice(7) }
  }
  return steps.length ? { steps, notes } : null
}

/** All statements, each closed, to paste at once. */
export const planSql = (p: Plan) => p.steps.filter((s) => s.sql).map((s) => `${s.sql};`).join('\n\n')

const REFUSED: [RegExp, string][] = [
  [/^the \w+ table '(.+)' does not fit the file.*/, 'Kolom tabel $1 tidak cocok dengan file ini:'],
  [/^new column '(.+)' \((.+)\) is not in the table$/, '$1 ($2) belum ada di tabel tujuan'],
  [/^column '(.+)' is (.+) in the table but (.+) in the file$/, '$1 berisi $2 di tabel tujuan, tapi $3 di file'],
  [/^table column '(.+)' is not in the file$/, '$1 ada di tabel tujuan, tapi tidak ada di file'],
  [/^stage path .* may hold only.*/, 'Stage hanya boleh berisi huruf, angka, dan tanda _ $ . / ~ % -'],
  [/^output '(.+)' changed on disk since the last run.*/, 'File $1 berubah setelah pipeline dijalankan. Jalankan ulang dulu.'],
  [/^file '(.+)' changed since the last run.*/, 'File sumber $1 berubah setelah pipeline dijalankan. Jalankan ulang dulu.'],
]
/** A note kept with a send: the server joins the lines of a refusal with a bar, because moyung keeps one line. */
export const noteLines = (note: string): string[] => refusal(note.replaceAll(' | ', '\n'))
/** Why the plan was refused, line by line; a message we do not know is shown as it came. */
export const refusal = (message: string): string[] => message.split('\n').filter((l) => l.trim()).map((l) => translate(l.trim(), REFUSED))
