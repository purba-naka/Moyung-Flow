import type { ScanEntry } from './api'

/* The watched folder in everyday words: kinds of files instead of extensions, and what happened to each file. */

const KINDS: [string, string[]][] = [['Excel', ['.xlsx', '.xlsm']], ['CSV', ['.csv', '.tsv']], ['Parquet', ['.parquet']], ['JSON', ['.json', '.jsonl']]]
export type FileKind = { label: string; ext: string[] }

/** The kinds the server accepts; an extension without a name of its own stands for itself. */
export function fileKinds(allowed: string[]): FileKind[] {
  const known = KINDS.map(([label, ext]) => ({ label, ext: ext.filter((e) => allowed.includes(e)) })).filter((k) => k.ext.length)
  return [...known, ...allowed.filter((e) => !KINDS.some(([, ext]) => ext.includes(e))).map((e) => ({ label: e, ext: [e] }))]
}

export function every(seconds: number): string {
  if (seconds === 60) return 'setiap menit'
  return seconds % 60 === 0 ? `setiap ${seconds / 60} menit` : `setiap ${seconds} detik`
}

/** "Copy as path" in Windows puts quotes around it. */
export const cleanPath = (v: string) => v.trim().replace(/^"(.*)"$/, '$1').trim()

export type Story = { text: string; tone: 'ok' | 'warn' | 'error' | 'plain'; /** The server's own words, when ours are not the whole story. */ raw?: string }

/**
 * What happened to a file, from the scan log's short English text. The log is history: `latest` is the file
 * the project uses now, and only while something still `waits` for the person does the text say so.
 */
export function story(e: ScanEntry, { latest, waits }: { latest: boolean; waits: boolean }): Story {
  const replaced = /; replaced by a later file in this scan$/.test(e.detail)
  const detail = e.detail.replace(/; replaced by a later file in this scan$/, '')
  if (e.result === 'refused') {
    return /^extension not in /.test(detail) ? { text: 'Dilewati, jenis file ini tidak dipantau.', tone: 'plain' } : { text: 'Tidak bisa dibaca.', tone: 'error', raw: detail }
  }
  if (e.result === 'drift') return { text: `Susunannya berbeda dari file sebelumnya.${waits ? ' Pipeline ditahan sampai ini ditinjau.' : ''}`, tone: 'warn', raw: /^rebind: needs repair$/.test(detail) ? undefined : detail }
  if (detail === 'no spec yet') return { text: 'Masuk ke proyek. Belum ada pipeline yang memakainya.', tone: 'ok' }
  const fits = /^rebind: (ok|exact|shifted)\b/.exec(detail)
  if (!fits) return { text: 'Masuk ke proyek.', tone: 'ok', raw: detail }
  const same = fits[1] === 'shifted' ? 'Susunannya sama, hanya letak tabelnya bergeser.' : 'Susunannya sama dengan file sebelumnya.'
  return { text: `${same} ${replaced || !latest ? 'Sudah digantikan file yang lebih baru.' : waits ? 'Pipeline siap dijalankan dengan file ini.' : ''}`.trim(), tone: 'ok' }
}
