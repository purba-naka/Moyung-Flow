import { describe, expect, it } from 'vitest'
import type { Gate, Job, RunReport } from './api'
import { awaitsRecord, effect, hurdles, parsePlan, planSql, refusal, sendState, type SavedPlan } from './sendModel'

const RUN = { at: '2026-12-01T10:00:00.400Z', ref: 'v3', status: 'ok' as const, seconds: 1, rows: {}, checks_failed: [], blocked: [], drift: '' }
const job = (over: Partial<Job> = {}) => ({ id: 'j', spec_version: 3, runs: [RUN], loads: [], planned: null, ...over }) as unknown as Job
const load = (over = {}) => ({ output: 'hasil', platform: 'snowflake', table: 'T', status: 'ok' as const, rows: 5, note: '', at: '2026-12-01T10:05:00+00:00', ref: 'v3', ...over })
const PLANNED = { output: 'hasil', platform: 'snowflake', table: 'T', ref: 'v3' }
const saved = (over: Partial<SavedPlan> = {}): SavedPlan => ({ output: 'hasil', ref: 'v3', table: 'T', platform: 'snowflake', text: '', address: '', run: RUN.at, sent: 0, ...over })
const T = { table: 'T', mode: 'append' as const }

describe('where an output stands', () => {
  it('is a file, waiting to be sent, or sent', () => {
    expect(sendState(job(), 'hasil', null, null)).toEqual({ kind: 'file' })
    expect(sendState(job(), 'hasil', T, null)).toEqual({ kind: 'todo' })
    expect(sendState(job({ loads: [load()] }), 'hasil', T, null)).toMatchObject({ kind: 'done', record: { rows: 5 } })
    expect(sendState(job({ loads: [load({ status: 'failed' })] }), 'hasil', T, null)).toMatchObject({ kind: 'failed' })
    expect(sendState(job({ loads: [load()] }), 'lain', T, null)).toEqual({ kind: 'todo' })
  })

  it('what was sent before the last run is old; the same second still counts as after it', () => {
    expect(sendState(job({ loads: [load({ at: '2026-12-01T09:00:00+00:00' })] }), 'hasil', T, null)).toEqual({ kind: 'old' })
    expect(sendState(job({ loads: [load({ at: '2026-12-01T10:00:00+00:00' })] }), 'hasil', T, null)).toMatchObject({ kind: 'done' })
    expect(sendState(job({ loads: [load({ at: undefined, ref: 'v2' })] }), 'hasil', T, null)).toEqual({ kind: 'old' })
  })

  it('a plan waits for its result until one is recorded', () => {
    expect(awaitsRecord(job({ planned: PLANNED }), 'hasil', null)).toBe(true)
    expect(awaitsRecord(job({ planned: PLANNED }), 'lain', null)).toBe(false)
    expect(awaitsRecord(job({ planned: PLANNED, loads: [load()] }), 'hasil', null)).toBe(false)
    expect(awaitsRecord(job({ planned: PLANNED, spec_version: 4 }), 'hasil', null)).toBe(false)
  })

  it('a second plan after a failed try waits again, which only this browser knows', () => {
    const again = job({ planned: PLANNED, loads: [load({ status: 'failed' })] })
    expect(awaitsRecord(again, 'hasil', null)).toBe(false)
    expect(awaitsRecord(again, 'hasil', saved({ sent: 1 }))).toBe(true)
    expect(awaitsRecord(again, 'hasil', saved({ sent: 1, run: 'lama' }))).toBe(false)
  })
})

describe('what is in the way', () => {
  const gate = (over: Partial<Gate>): Gate => ({ checkpoint: 'before_load', mode: 'required', blocking: true, reason: "before_load needs a person's approval; none given yet", ref: 'v3', blocks: 'load', approval: null, ...over })
  const report = (over = {}) => ({ ref: 'v3', verify: { status: 'ok', lost: [] }, ...over }) as unknown as RunReport

  it('names each approval in words, and nothing when all is clear', () => {
    expect(hurdles(job(), [gate({ blocking: false })], report())).toEqual([])
    expect(hurdles(job(), [gate({ checkpoint: 'after_run' }), gate({})], report()).map((h) => [h.text, h.go])).toEqual([
      ['Eksekusi terakhir tidak berhasil penuh, dan hasilnya belum disetujui untuk dipakai.', 'approvals'], ['Pengiriman ke database belum disetujui.', 'approvals'],
    ])
  })

  it('a newer pipeline has to be approved and run first', () => {
    const h = hurdles(job({ spec_version: 4 }), [gate({ checkpoint: 'after_spec', blocks: 'run', reason: "after_spec was approved for 'v3', but this is 'v4'; ask again" })], report())
    expect(h.map((x) => x.key)).toEqual(['after_spec', 'run'])
    expect(h[0].text).toBe('Pipeline v4 belum disetujui. Disetujui untuk v3, sekarang v4; perlu disetujui ulang.')
    expect(h[1].text).toContain('belum dijalankan')
  })

  it('a lost column stops it too, as the engine would', () => {
    expect(hurdles(job(), [], report({ verify: { status: 'unexplained', lost: ['sales.Diskon'] } }))[0].text).toContain('sales.Diskon')
  })
})

const PLAN = `load hasil to snowflake table T (append)
  1. upload: send the parquet file to the stage
       PUT 'file://C:/x.parquet' @s
  2. create: make the table if it is not there yet
       CREATE TABLE IF NOT EXISTS "T" (
         "Unit" VARCHAR
       )
  3. copy: something new
       COPY INTO "T"
  warning: a HUGEINT above 38 digits fails the load; cast it
  warning: the table was not compared with the file: pass its DESCRIBE to check
  warning: unknown note
The host runs these steps, then calls record_load.`

describe('the SQL plan', () => {
  it('becomes steps in words with their SQL; the unknown is kept as it is', () => {
    const p = parsePlan(PLAN)!
    expect(p.steps.map((s) => s.title)).toEqual(['Kirim file ke stage', 'Buat tabelnya kalau belum ada', 'something new'])
    expect(p.steps[1].sql).toBe('CREATE TABLE IF NOT EXISTS "T" (\n  "Unit" VARCHAR\n)')
    expect(p.notes).toEqual(['Tabel tujuan belum dibandingkan dengan file. Isi kolom tabelnya di alamat tujuan kalau tabelnya sudah ada.', 'unknown note'])
    expect(planSql(p)).toBe(`PUT 'file://C:/x.parquet' @s;\n\n${p.steps[1].sql};\n\nCOPY INTO "T";`)
    expect(parsePlan('MERGE INTO x')).toBeNull()
  })

  it('a refusal says which columns do not fit', () => {
    expect(refusal("the snowflake table 'T' does not fit the file, so append would fail or lose data:\nnew column 'Qty' (NUMBER(19,0)) is not in the table\ncolumn 'Unit' is DATE in the table but VARCHAR in the file\nanything else")).toEqual([
      'Kolom tabel T tidak cocok dengan file ini:', 'Qty (NUMBER(19,0)) belum ada di tabel tujuan', 'Unit berisi DATE di tabel tujuan, tapi VARCHAR di file', 'anything else',
    ])
  })

  it('says what happens to the table', () => {
    expect(effect(T, '5')).toBe('5 baris ditambahkan ke tabel T. Isi yang lama tetap.')
    expect(effect({ ...T, mode: 'replace' }, '5')).toContain('Seluruh isi tabel T diganti')
    expect(effect({ table: 'T', mode: 'merge', keys: ['Unit', 'Item'] }, '5')).toContain('Unit dan Item yang sama diperbarui')
  })
})
