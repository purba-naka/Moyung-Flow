#!/usr/bin/env node
// Bundle-size budget gate (plan 11 §3). Deterministic: same source -> same bytes.
//   node scripts/check-bundle-size.mjs [--dist dist] [--budgets ../src/moyung_flow/perf_budgets.json]
//        [--baseline ../base/web/dist] [--json out.json]
// Absolute budgets come from src/moyung_flow/perf_budgets.json "bundle". With --baseline (main built in the same
// CI job) it also fails if any group grows more than "maxGrowthPct" vs main.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
  if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? true : all[i + 1]])
  return acc
}, []))
const dist = resolve(args.dist ?? 'dist')
const budgets = JSON.parse(readFileSync(resolve(args.budgets ?? '../src/moyung_flow/perf_budgets.json'), 'utf8')).bundle

function measure(dir) {
  const assets = join(dir, 'assets')
  const files = readdirSync(assets).map((name) => {
    const buf = readFileSync(join(assets, name))
    return { name, raw: statSync(join(assets, name)).size, gz: /\.(js|css|html|svg)$/.test(name) ? gzipSync(buf, { level: 9 }).length : buf.length }
  })
  const pick = (re) => files.filter((f) => re.test(f.name))
  const sum = (fs, k) => fs.reduce((s, f) => s + f[k], 0)
  // Critical JS = every chunk index.html loads (entry + modulepreloaded vendor/shared chunks).
  const html = readFileSync(join(dir, 'index.html'), 'utf8')
  const critical = new Set([...html.matchAll(/\/assets\/([^"']+\.js)/g)].map((m) => m[1]))
  const groups = {
    mainJsGz: sum(files.filter((f) => critical.has(f.name)), 'gz'),
    flowJsGz: sum(pick(/^Flow-.*\.js$/), 'gz'),
    cssGz: sum(pick(/\.css$/), 'gz'),
    totalJsGz: sum(pick(/\.js$/), 'gz'),
    fontsBytes: sum(pick(/\.woff2?$/), 'raw'),
    fontFiles: pick(/\.woff2?$/).length,
    nonLatinFontFiles: pick(/(cyrillic|greek|vietnamese)/).length,
    largestLazyChunkGz: Math.max(0, ...files.filter((f) => /\.js$/.test(f.name) && !critical.has(f.name) && !/^Flow-/.test(f.name)).map((f) => f.gz)),
  }
  return groups
}

const cur = measure(dist)
const base = args.baseline ? measure(resolve(args.baseline)) : null
const rows = []
let failed = 0
for (const [k, v] of Object.entries(cur)) {
  const b = budgets.max[k]
  const overAbs = b !== undefined && v > b
  let overRel = false
  if (base && base[k] > 0 && budgets.maxGrowthPct !== undefined && !/Files$/.test(k)) overRel = (v - base[k]) / base[k] * 100 > budgets.maxGrowthPct
  const known = (budgets.knownOver ?? {})[k]
  const status = overAbs || overRel ? (known && !overRel ? 'KNOWN-OVER' : 'FAIL') : 'ok'
  if (status === 'FAIL') failed++
  rows.push({ metric: k, value: v, budget: b ?? '-', base: base?.[k] ?? '-', status, note: status === 'KNOWN-OVER' ? known : '' })
}
for (const k of Object.keys(budgets.knownOver ?? {})) if (cur[k] <= budgets.max[k]) console.warn(`ratchet: ${k} is now within budget; delete its knownOver entry`)
console.table(rows)
if (args.json) writeFileSync(resolve(args.json), JSON.stringify({ current: cur, baseline: base, rows }, null, 2))
if (failed) { console.error(`bundle budget: ${failed} metric(s) over budget`); process.exit(1) }
console.log('bundle budget: ok')
