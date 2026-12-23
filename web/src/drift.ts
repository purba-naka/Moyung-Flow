import { kindWord } from './columnFacts'
import { fmtNum } from './lib'

/* What changed in a file since the last good run (moyung's rebind.py), in words. */

const SHAPES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^columns added(?: that no expect_columns entry covers)?: (.+?)(?:; decide for each.*)?$/, (m) => `Kolom baru: ${m[1]}`],
  [/^columns removed(?: that no expect_columns entry covers)?: (.+?)(?:; decide for each.*)?$/, (m) => `Kolom yang hilang: ${m[1]}`],
  [/^column '(.+)' was (.+?), is now (.+?): see the values.*$/, (m) => typeChange(m[1], m[2], m[3])],
  [/^column '(.+)' type (.+) -> (.+?) \(.*\)$/, (m) => `${typeChange(m[1], m[2], m[3])} Tidak ada nilai yang hilang.`],
  [/^columns whose letter case changed: (.+)$/, (m) => `Huruf besar-kecil nama kolom berubah: ${m[1].replace(/'(.+?)' -> '(.+?)'/g, '$1 jadi $2')}`],
  [/^row count fell from (\d+) to (\d+)$/, (m) => `Jumlah baris turun dari ${fmtNum(Number(m[1]))} ke ${fmtNum(Number(m[2]))}`],
  [/^the table had (\d+) rows and now has none.*$/, (m) => `Tabelnya kosong, padahal sebelumnya berisi ${fmtNum(Number(m[1]))} baris`],
  [/^sheet\(s\) (.+) no longer match this source.*$/, (m) => `Lembar ${m[1]} tidak ditemukan lagi, jadi barisnya tidak ikut`],
  [/^sheet '(.+)' lost column\(s\) (.+?): its rows.*$/, (m) => `Lembar ${m[1]} kehilangan kolom ${m[2]}`],
  [/^(\d+) sheets matched this source before, (\d+) now.*$/, (m) => `Dulu ${m[1]} lembar yang terbaca, sekarang ${m[2]}`],
  [/^sheet '(.+)' -> '(.+)'$/, (m) => `Nama lembar berubah dari ${m[1]} ke ${m[2]}`],
  [/^header (\S+) -> (\S+)$/, (m) => `Letak tabel bergeser dari ${m[1]} ke ${m[2]}`],
  [/^required column (.+?) not found.*$/, (m) => `Kolom ${m[1].replace(/^'(.*)'$/, '$1')} wajib ada, tapi tidak ditemukan`],
]

function typeChange(column: string, was: string, now: string) {
  const a = kindWord(was).toLowerCase(), b = kindWord(now).toLowerCase()
  return a === b ? `Tipe kolom ${column} berubah dari ${was} ke ${now}.` : `Isi kolom ${column} dulu ${a}, sekarang ${b}.`
}

/** Each change once. The engine names a column twice when the pipeline does not expect it; one line is enough. */
export function driftLines(diff: string[], message = ''): string[] {
  const all = [...diff, ...(message ? [message] : [])].map((raw) => {
    for (const [re, say] of SHAPES) { const m = re.exec(raw); if (m) return say(m) }
    return raw
  })
  return [...new Set(all)]
}
