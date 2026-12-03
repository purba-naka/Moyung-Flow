// Flow page load under load: Edge headless (channel msedge), N cold loads of
// BASE/#/JOB/flow, waits for the first React Flow node. Prints one JSON line.
//   node browser.mjs http://127.0.0.1:PORT demo-penjualan 3
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '..', '..', 'web', 'package.json'))
const { chromium } = require('playwright')

const [base, job = 'demo-penjualan', n = '3'] = process.argv.slice(2)
const browser = await chromium.launch({ channel: 'msedge', headless: true })
const out = []
for (let i = 0; i < Number(n); i++) {
  const ctx = await browser.newContext()
  const page = await ctx.newPage()
  await page.addInitScript(() => {
    window.__lcp = 0
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime })
      .observe({ type: 'largest-contentful-paint', buffered: true })
  })
  const api = []
  page.on('requestfinished', async (r) => {
    if (!r.url().includes('/api/')) return
    const t = r.timing()
    api.push({ u: new URL(r.url()).pathname, ms: Math.round(t.responseEnd) })
  })
  const t0 = Date.now()
  let ok = true
  try {
    await page.goto(`${base}/#/${job}/flow`, { waitUntil: 'domcontentloaded', timeout: 60000 })
    await page.locator('.react-flow__node').first().waitFor({ timeout: 60000 })
  } catch { ok = false }
  const ready = Date.now() - t0
  const m = await page.evaluate(() => ({
    fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null,
    lcp: window.__lcp,
  })).catch(() => ({}))
  out.push({ ok, ready, fcp: m.fcp && Math.round(m.fcp), lcp: m.lcp && Math.round(m.lcp), api })
  await ctx.close()
}
await browser.close()
console.log(JSON.stringify(out))
