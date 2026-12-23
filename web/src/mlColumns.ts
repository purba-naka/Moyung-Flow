/* moyung's `ml_candidates` text as facts for people: which columns can teach a model something, and why not. */

export type MlUse = 'input' | 'id' | 'skip' | 'change'
export type MlColumn = { name: string; type: string; empty: number; distinct: number; use: MlUse; why: string }
export type MlTarget = { classes?: [string, number][]; number?: boolean; distinct?: number; problems: string[] }
export type MlTable = { rows: number; columns: MlColumn[]; target: MlTarget | null }

/** In the order moyung checks them. The first `use` found stands, but looking like an ID wins. */
const NOTES: [RegExp, MlUse | null, (m: RegExpExecArray) => string][] = [
  [/all empty/, 'skip', () => 'Kosong semua'],
  [/constant: carries no signal/, 'skip', () => 'Isinya sama semua'],
  [/one value, empty otherwise/, 'skip', () => 'Hanya satu nilai, sisanya kosong; bisa membocorkan jawabannya'],
  [/(\d+)% empty/, 'skip', (m) => `${m[1]}% kosong`],
  [/has empty values/, null, () => 'Ada yang kosong; perlu diisi atau barisnya dibuang'],
  [/almost every value differs/, 'id', () => 'Hampir semua nilainya berbeda, seperti nomor ID'],
  [/more than (\d+) distinct values: free text/, 'skip', (m) => `Lebih dari ${m[1]} nilai berbeda; terlalu banyak untuk dipakai langsung`],
  [/date: not preprocessed/, 'change', () => 'Tanggal; ubah dulu jadi angka, atau pakai untuk membagi data menurut waktu'],
]

function readNotes(text: string): { use: MlUse; why: string } {
  const hits = NOTES.flatMap(([re, use, say]) => { const m = re.exec(text); return m ? [{ use, why: say(m) }] : [] })
  if (!hits.length) return { use: 'input', why: text }
  const uses = hits.flatMap((h) => (h.use ? [h.use] : []))
  return { use: uses.includes('id') ? 'id' : uses[0] ?? 'input', why: hits.map((h) => h.why).join('. ') }
}

function readTarget(line: string): MlTarget {
  const body = line.replace(/^target '.*?' \([^)]*(?:\([^)]*\))?[^)]*\): /, '')
  const problems: string[] = []
  const empty = /(\d+) empty value\(s\)/.exec(body)
  if (empty) problems.push(`${empty[1]} baris belum punya nilai di kolom ini. Isi atau buang dulu.`)
  if (/nothing to learn/.test(body)) problems.push('Isinya hanya satu nilai, jadi tidak ada yang bisa dipelajari.')
  const rare = /rare class\(es\) (.*) \(under 1%\)/.exec(body)
  if (rare) problems.push(`Sangat jarang, di bawah 1%: ${rare[1]}.`)
  if (/^no values/.test(body)) return { problems: ['Kolom ini kosong semua.'] }
  const many = /^(\d+) distinct values: (.*)/.exec(body)
  if (many) {
    const number = many[2].startsWith('a number to estimate')
    if (!number) problems.unshift('Nilainya terlalu banyak untuk ditebak satu per satu.')
    return { distinct: Number(many[1]), number, problems }
  }
  const classes = /^classes (.*?)(?:; \d+ empty value|; a single value|; rare class|$)/.exec(body)?.[1] ?? ''
  return { classes: [...classes.matchAll(/(.*?)=(\d+)(?:, |$)/g)].map((m) => [m[1], Number(m[2])]), problems }
}

/** null when the text is not in the known form. */
export function parseMl(text: string): MlTable | null {
  const lines = text.split('\n')
  const rows = /^(\d+) rows\|/.exec(lines[0] ?? '')
  if (!rows || !lines[1]?.startsWith('column|type|')) return null
  const columns: MlColumn[] = []
  let target: MlTarget | null = null
  for (const line of lines.slice(2)) {
    if (line.startsWith('suggested from the notes')) continue
    if (/^target '/.test(line) && !/^target '[^|]*\|/.test(line)) { target = readTarget(line); continue }
    const [name, type, empty, distinct, ...notes] = line.split('|')
    if (notes.length) columns.push({ name, type, empty: Number(empty), distinct: Number(distinct), ...readNotes(notes.join('|')) })
  }
  return { rows: Number(rows[1]), columns, target }
}

/** The request to the co-pilot, for the person to read, change and send. */
export function mlRequest(table: string, target: string, columns: MlColumn[]): string {
  const of = (use: MlUse) => columns.filter((c) => c.use === use && c.name !== target)
  const list = (label: string, cs: MlColumn[]) => (cs.length ? [`${label}: ${cs.map((c) => c.name).join(', ')}.`] : [])
  return [
    `Siapkan data untuk ML dari tabel ${table}.`,
    `Yang ingin diprediksi: ${target}.`,
    ...list('Kolom masukan', of('input')),
    ...list('Kolom ID, bukan masukan', of('id')),
    ...list('Tidak dipakai', of('skip')),
    ...list('Tanggal yang perlu diubah jadi angka atau dibuang', of('change')),
    'Bagi menjadi 80% data latih dan 20% data uji, dan tulis keduanya sebagai output.',
    'Usulkan sebagai perubahan spec. Jangan menjalankan pipeline.',
  ].join('\n')
}
