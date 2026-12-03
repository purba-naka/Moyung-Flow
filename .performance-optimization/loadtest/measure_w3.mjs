import { createRequire } from 'module'
const require = createRequire('C:/kodingan/moyung-flow/web/package.json')
const { chromium } = require('@playwright/test')
const BIG = 'pf-big', SMALL = 'pf-small'
const builds = { before: 5192, after: 5193 }
const RUNS = 5
const sum = (a) => a.reduce((x, y) => x + y, 0)
const NAV = 'nav[aria-label="Halaman proyek"]'
const pageOf = (page, label) => page.evaluate(([n, l]) => new Promise((res) => {
  const t0 = performance.now(); window.__sk = false
  const a = [...document.querySelectorAll(n + ' a')].find((x) => x.textContent.trim().startsWith(l)); a.click()
  const poll = () => {
    if (document.querySelector('[aria-busy="true"]')) window.__sk = true
    const cur = document.querySelector(n + ' a[aria-current="page"]')
    const busy = [...document.querySelectorAll('[aria-busy="true"]')].some((e) => e.offsetParent !== null)
    if (cur && cur.textContent.trim().startsWith(l) && !busy) requestAnimationFrame(() => requestAnimationFrame(() => res({ ms: performance.now() - t0, skel: window.__sk })))
    else requestAnimationFrame(poll)
  }
  poll()
}), [NAV, label])
async function newPage(browser, port, rate) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, baseURL: `http://localhost:${port}` })
  const page = await ctx.newPage()
  const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate })
  await page.addInitScript(() => { window.__lt = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lt.push(e.duration) }).observe({ type: 'longtask', buffered: true }) })
  return { ctx, page, cdp }
}
async function one(browser, port, rate) {
  const o = {}
  // 1. cold open Flow + requests
  { const { ctx, page } = await newPage(browser, port, rate)
    const reqs = []; page.on('request', (r) => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) reqs.push(u.pathname + (r.method() !== 'GET' ? ':' + r.method() : '')) })
    await page.goto(`/#/${BIG}/flow`, { waitUntil: 'commit' })
    o.ready = await page.evaluate(() => new Promise((res) => { const p = () => { const n = document.querySelector('.react-flow__node'); if (n && n.offsetParent !== null) requestAnimationFrame(() => requestAnimationFrame(() => res(performance.now()))); else requestAnimationFrame(p) }; p() }))
    await page.waitForTimeout(2500)
    o.nodes = await page.locator('.react-flow__node').count()
    o.gatesReq = reqs.filter((p) => p === `/api/jobs/${BIG}/gates`).length
    o.jobReq = reqs.filter((p) => p === `/api/jobs/${BIG}`).length
    o.apiReq = reqs.length
    o.openLong = sum(await page.evaluate(() => window.__lt.slice()))
    // 2. node clicks
    const ids = await page.evaluate(() => [...document.querySelectorAll('.react-flow__node')].map((n) => n.getAttribute('data-id')))
    const clicks = [], cl = []
    for (const nid of ids.slice(0, 40)) {
      if (clicks.length >= 5) break
      const box = await page.locator(`.react-flow__node[data-id="${nid}"]`).boundingBox()
      if (!box || box.y < 60 || box.y > 840 || box.x > 1000) continue
      await page.evaluate(() => { window.__lt.length = 0 })
      const dt = await page.evaluate((id) => new Promise((res) => {
        const el = document.querySelector(`.react-flow__node[data-id="${id}"]`); const t0 = performance.now()
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => res(performance.now() - t0), 0)))
      }), nid)
      await page.waitForTimeout(800)
      clicks.push(dt); cl.push(Math.max(0, ...(await page.evaluate(() => window.__lt.slice()))))
    }
    o.click = clicks.sort((a, b) => a - b)[Math.floor(clicks.length / 2)]; o.clickLong = Math.max(...cl)
    // 3. tab visits: Runs first, return to Flow
    await page.evaluate(() => { window.__lt.length = 0 })
    const t1 = await pageOf(page, 'Eksekusi'); o.tabRunsFirst = t1.ms; o.tabRunsFirstSkel = t1.skel
    await page.waitForTimeout(1500); await page.evaluate(() => { window.__lt.length = 0 })
    const t = await page.evaluate(() => new Promise((res) => {
      const t0 = performance.now(); [...document.querySelectorAll('nav[aria-label="Halaman proyek"] a')].find((x) => /^Alur/.test(x.textContent)).click()
      const p = () => { const n = document.querySelector('.react-flow__node'); if (n && n.offsetParent !== null && n.getBoundingClientRect().width > 0) requestAnimationFrame(() => requestAnimationFrame(() => res(performance.now() - t0))); else requestAnimationFrame(p) }; p()
    }))
    await page.waitForTimeout(600)
    const lt = await page.evaluate(() => window.__lt.slice())
    o.ret = t; o.retLongMax = Math.max(0, ...lt); o.retLongSum = sum(lt)
    // 4. other tabs first visit + revisit
    await page.waitForTimeout(1000)
    const d1 = await pageOf(page, 'Eksplorasi'); o.tabDiscFirst = d1.ms; o.tabDiscFirstSkel = d1.skel
    await page.waitForTimeout(1000)
    const a1 = await pageOf(page, 'Persetujuan'); o.tabApprFirst = a1.ms; o.tabApprFirstSkel = a1.skel
    await page.waitForTimeout(1000)
    const r2 = await pageOf(page, 'Eksekusi'); o.tabRunsRevisit = r2.ms; o.tabRunsRevisitSkel = r2.skel
    await page.waitForTimeout(1000)
    const d2 = await pageOf(page, 'Eksplorasi'); o.tabDiscRevisit = d2.ms; o.tabDiscRevisitSkel = d2.skel
    await page.waitForTimeout(1500)
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('HeapProfiler.collectGarbage'); await cdp.send('HeapProfiler.collectGarbage')
    const m = await cdp.send('Performance.getMetrics').catch(() => null)
    await cdp.send('Performance.enable'); const mm = (await cdp.send('Performance.getMetrics')).metrics
    o.heapMB = mm.find((x) => x.name === 'JSHeapUsedSize').value / 1048576
    o.domNodes = mm.find((x) => x.name === 'Nodes').value
    await ctx.close() }
  // 5. run click -> running
  { const { ctx, page } = await newPage(browser, port, rate)
    await page.goto(`/#/${SMALL}/flow`); await page.locator('.react-flow__node').first().waitFor(); await page.waitForTimeout(1500)
    const btn = page.getByRole('button', { name: /^Jalankan/ }).first()
    await btn.waitFor()
    o.runVisible = await page.evaluate(() => new Promise((res) => {
      const b = [...document.querySelectorAll('button')].find((x) => /^Jalankan/.test(x.textContent.trim())); const t0 = performance.now()
      const has = () => [...document.querySelectorAll('button')].some((x) => /Berjalan|Memulai/.test(x.textContent))
      const mo = new MutationObserver(() => { if (has()) { mo.disconnect(); requestAnimationFrame(() => res(performance.now() - t0)) } })
      mo.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true })
      b.click(); setTimeout(() => res(-1), 8000)
    }))
    await page.waitForTimeout(2500)
    await ctx.close() }
  // 6. Projects LCP/CLS
  { const { ctx, page } = await newPage(browser, port, rate)
    await page.addInitScript(() => { window.__lcp = 0; window.__cls = 0
      new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime }).observe({ type: 'largest-contentful-paint', buffered: true })
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value }).observe({ type: 'layout-shift', buffered: true }) })
    await page.goto('/#/'); await page.waitForTimeout(3500)
    o.lcp = await page.evaluate(() => window.__lcp); o.cls = await page.evaluate(() => window.__cls)
    o.projLong = Math.max(0, ...(await page.evaluate(() => window.__lt.slice())))
    await ctx.close() }
  return o
}
const out = {}
const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--enable-precise-memory-info'] })
for (const rate of [4, 1]) for (const b of ['before', 'after']) {
  const rows = []
  for (let i = 0; i < RUNS; i++) { try { rows.push(await one(browser, builds[b], rate)) } catch (e) { console.error('ERR', b, rate, e.message.split('\n')[0]) } }
  out[`${b}@${rate}x`] = rows; console.error('done', b, rate, rows.length)
}
await browser.close()
const fs = await import('fs'); fs.writeFileSync('C:/kodingan/moyung-flow/.performance-optimization/loadtest/w3_raw.json', JSON.stringify(out, null, 1))
