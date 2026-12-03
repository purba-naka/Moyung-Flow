import { createRequire } from 'module'
const require = createRequire('C:/kodingan/moyung-flow/web/package.json')
const { chromium } = require('@playwright/test')
const b = await chromium.launch({ channel: 'msedge', headless: true })
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
for (const [name, port] of [["before", 5192], ["after", 5193]]) for (const rate of [4, 1]) {
  const res = []; let reqs = []
  for (let i = 0; i < 5; i++) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, baseURL: `http://localhost:${port}` })
    const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate })
    reqs = []; page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) reqs.push(u.pathname.replace('pf-big', '{id}')) })
    await page.goto('/#/demo-penjualan/flow'); await page.locator('.react-flow__node').first().waitFor(); await page.waitForTimeout(1500)
    const btn = page.locator('button', { hasText: /^Jalankan/ }).first(); await btn.waitFor()
    const t = await page.evaluate(() => new Promise((r) => {
      const bt = [...document.querySelectorAll('button')].find((x) => /^Jalankan/.test(x.textContent.trim())); const t0 = performance.now()
      const p = () => { if ([...document.querySelectorAll('button')].some((x) => /Berjalan|Memulai/.test(x.textContent))) requestAnimationFrame(() => r(performance.now() - t0)); else if (performance.now() - t0 > 6000) r(-1); else requestAnimationFrame(p) }
      bt.click(); p() }))
    res.push(t); await page.waitForTimeout(2500); await ctx.close()
  }
  console.log(name, rate, 'run->running ms', med(res).toFixed(0), res.map((x) => x.toFixed(0)).join(','))
  if (rate === 1) console.log(' flow-open reqs:', JSON.stringify(reqs.slice(0, 14)))
}
await b.close()
