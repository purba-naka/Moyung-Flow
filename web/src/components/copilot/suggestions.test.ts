import { describe, expect, it } from 'vitest'
import type { Notice, RunReport } from '../../api'
import { normalizeNotices } from '../../runModel'
import { MAX_SUGGESTIONS, pickSuggestions, type SuggestionInput } from './suggestions'

const UNREAD = 'sources.rkap: 243 more filled row(s) lie below the table after 2 empty row(s), such as a grand total; they are not read. A larger end (until_blank_rows(N)) reads them.'
const TOTAL = "outputs.rkap_long: 70 row(s) with a total label in 'Keterangan'; add a drop_rows step with drop_regex to remove them"

const report = (over: Partial<RunReport> = {}): RunReport => ({
  status: 'ok', issues: [], warnings: [UNREAD, TOTAL], seconds: 0.19, ref: 'v1', spec_sha256: 'a', engine_version: '0.1.0', blocked: {},
  nodes: [], outputs: [], checks: [], verify: null, ...over,
})
const LOST = ['rkap.Desain Harian (81 non-zero)', 'rkap.Desain Tahunan (86 non-zero)', 'rkap.C (1 non-zero)', 'rkap.D (2 non-zero)', 'rkap.E (3 non-zero)']

const input = (over: Partial<SuggestionInput> = {}): SuggestionInput => {
  const r = report()
  return { hasSpec: true, files: 1, report: r, notices: normalizeNotices(r), lost: LOST, selectedNode: null, ...over }
}
const titles = (i: SuggestionInput) => pickSuggestions(i).map((s) => s.title)

describe('pickSuggestions: warnings in the last run', () => {
  it('leads with fixing them all, then one card per warning that has a fix, then the lost columns, and always explaining the pipeline', () => {
    expect(titles(input())).toEqual([
      'Perbaiki 2 peringatan di eksekusi terakhir',
      'Baca 243 baris di bawah tabel rkap',
      'Buang 70 baris total dari rkap_long',
      'Kenapa 5 kolom hilang?',
      'Jelaskan pipeline ini',
    ])
  })

  it('the fix-all prompt lists each warning in Indonesian and forbids running', () => {
    const [fix] = pickSuggestions(input())
    expect(fix.prompt).toContain('Perbaiki 2 peringatan di eksekusi terakhir')
    expect(fix.prompt).toContain('- 243 baris di bawah tabel tidak terbaca')
    expect(fix.prompt).toContain('- 70 baris total ikut masuk output')
    expect(fix.prompt).toContain('Jangan menjalankan pipeline')
  })

  it('a warning without a known fix only counts toward the fix-all card', () => {
    const r = report({ warnings: ['no files given'] })
    const t = titles(input({ report: r, notices: normalizeNotices(r), lost: [] }))
    expect(t).toEqual(['Perbaiki 1 peringatan di eksekusi terakhir', 'Jelaskan pipeline ini'])
  })
})

describe('pickSuggestions: lost columns', () => {
  it('asks why when columns are lost and there are no warnings; the prompt names a few of them', () => {
    const r = report({ warnings: [] })
    const cards = pickSuggestions(input({ report: r, notices: [] }))
    expect(cards.map((c) => c.title)).toEqual(['Kenapa 5 kolom hilang?', 'Jelaskan pipeline ini'])
    expect(cards[0].prompt).toContain('5 kolom angka sumber')
    expect(cards[0].prompt).toContain('rkap.Desain Harian (81 non-zero)')
  })

  it('a clean run offers nothing about warnings or lost columns', () => {
    const r = report({ warnings: [] })
    expect(titles(input({ report: r, notices: [], lost: [] }))).toEqual(['Jelaskan pipeline ini'])
  })
})

describe('pickSuggestions: an empty or unrun project', () => {
  it('no spec yet but files: build from them or explain their structure', () => {
    expect(titles(input({ hasSpec: false, report: null, notices: [], lost: [] }))).toEqual(['Buat pipeline dari file ini', 'Jelaskan struktur file'])
  })

  it('no spec and no files: asks what to prepare, offers no pipeline talk', () => {
    expect(titles(input({ hasSpec: false, files: 0, report: null, notices: [], lost: [] }))).toEqual(['Apa yang perlu saya siapkan?'])
  })

  it('a spec that never ran: explain it and check it before the first run', () => {
    expect(titles(input({ report: null, notices: [], lost: [] }))).toEqual(['Periksa spec sebelum dijalankan', 'Jelaskan struktur file', 'Jelaskan pipeline ini'])
  })

  it('warnings of a run that does not exist cannot leak in', () => {
    const r = report()
    expect(titles(input({ report: null, notices: normalizeNotices(r) }))).not.toContain('Perbaiki 2 peringatan di eksekusi terakhir')
  })
})

describe('pickSuggestions: shape of the result', () => {
  it('a selected node comes first, and the total never exceeds the cap while "explain" stays', () => {
    const cards = pickSuggestions(input({ selectedNode: { id: 'step:long', label: 'long' } }))
    expect(cards[0].title).toBe('Jelaskan node long')
    expect(cards.length).toBeLessThanOrEqual(MAX_SUGGESTIONS)
    expect(cards.at(-1)!.title).toBe('Jelaskan pipeline ini')
    expect(cards.map((c) => c.id)).toEqual(['node', 'fix-all', 'warn-0', 'warn-1', 'explain'])
  })

  it('no node card without a spec, ids are unique, and the same input gives the same cards', () => {
    expect(titles(input({ hasSpec: false, selectedNode: { id: 'x', label: 'x' }, report: null, notices: [], lost: [] }))).not.toContain('Jelaskan node x')
    const cards = pickSuggestions(input())
    expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length)
    expect(pickSuggestions(input())).toEqual(cards)
  })

  it('numbers use the id-ID formatter', () => {
    const n: Notice = { code: 'output_total_label', where: 'outputs.o', node: 'o', text: 't', params: { rows: 12345, column: 'K' } }
    const r = report({ warnings: [] })
    expect(titles(input({ report: r, notices: [n], lost: [] }))).toContain('Buang 12.345 baris total dari o')
  })
})
