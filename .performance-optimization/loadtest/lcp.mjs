import { createRequire } from 'module'
const require = createRequire('C:/kodingan/moyung-flow/web/package.json')
const { chromium } = require('@playwright/test')
const b = await chromium.launch({ channel: 'msedge', headless: true })
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]
for (const rate of [4, 1]) for (const [name, port] of [['before', 5192], ['after', 5193]]) {
  const l = [], c = []
  for (let i = 0; i < 5; i++) {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, baseURL: `http://localhost:${port}` })
    const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate })
    await page.addInitScript(() => { window.__l = 0; window.__c = 0
      new PerformanceObserver((x) => { for (const e of x.getEntries()) window.__l = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
      new PerformanceObserver((x) => { for (const e of x.getEntries()) if (!e.hadRecentInput) window.__c += e.value }).observe({ type: 'layout-shift', buffered: true }) })
    await page.goto('/#/'); await page.waitForTimeout(3500)
    l.push(await page.evaluate(() => window.__l)); c.push(await page.evaluate(() => window.__c)); await ctx.close()
  }
  console.log(name, rate + 'x', 'LCP med', med(l).toFixed(0), 'range', Math.min(...l).toFixed(0), Math.max(...l).toFixed(0), 'CLS med', med(c).toFixed(4), 'max', Math.max(...c).toFixed(4))
}
await b.close()
