import { expect, test, type Browser, type Page } from '@playwright/test'
import budgets from '../../src/moyung_flow/perf_budgets.json' with { type: 'json' }
import { perfId, seededProject } from './perf-helpers'

const web = budgets.timing.web

/** Timing budgets (@timing, nightly). Median of N cold loads; generous absolute ceilings
 * (~2-3x the 01 baselines) because CI runners are noisy. Lighthouse CI is the optional extra. */
const N = Number(process.env.MF_PERF_SAMPLES ?? 3)

type Vitals = { ready: number; fcp: number; lcp: number; long: number }

async function vitals(page: Page, url: string, ready: string): Promise<Vitals> {
  await page.addInitScript(() => {
    const w = window as unknown as { __perf: { lcp: number; long: number } }
    w.__perf = { lcp: 0, long: 0 }
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__perf.lcp = e.startTime
    }).observe({ type: 'largest-contentful-paint', buffered: true })
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) w.__perf.long += e.duration
    }).observe({ type: 'longtask', buffered: true })
  })
  const t0 = Date.now()
  await page.goto(url)
  await expect(page.locator(ready).first()).toBeVisible()
  const readyMs = Date.now() - t0
  await page.waitForTimeout(300)
  const m = await page.evaluate(() => {
    const w = window as unknown as { __perf: { lcp: number; long: number } }
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0
    return { fcp, lcp: w.__perf.lcp, long: w.__perf.long }
  })
  return { ready: readyMs, ...m }
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]

async function sample(browser: Browser, baseURL: string, url: string, ready: string): Promise<Vitals> {
  const runs: Vitals[] = []
  for (let i = 0; i < N; i++) {
    const ctx = await browser.newContext({ baseURL }) // cold: fresh cache per sample
    runs.push(await vitals(await ctx.newPage(), url, ready))
    await ctx.close()
  }
  const pick = (k: keyof Vitals) => median(runs.map((r) => r[k]))
  const out = { ready: pick('ready'), fcp: pick('fcp'), lcp: pick('lcp'), long: pick('long') }
  console.log(`[perf] ${url} ${JSON.stringify(out)}`)
  return out
}

test('@timing flow page vitals within budget', async ({ browser, request, baseURL }, info) => {
  const id = perfId(info)
  await seededProject(request, id)
  const v = await sample(browser, baseURL!, `/#/${id}/flow`, '.react-flow__node')
  // 01: ready 966 / FCP 124 / LCP 388 ms (demo-penjualan, Edge)
  expect(v.ready).toBeLessThanOrEqual(web['flow.readyMs'])
  expect(v.fcp).toBeLessThanOrEqual(web['flow.fcpMs'])
  expect(v.lcp).toBeLessThanOrEqual(web['flow.lcpMs'])
  expect(v.long).toBeLessThanOrEqual(web['flow.longTaskMs'])
})

test('@timing projects page vitals within budget', async ({ browser, request, baseURL }, info) => {
  for (let i = 0; i < 3; i++) await seededProject(request, `${perfId(info)}-${i}`)
  const v = await sample(browser, baseURL!, '/', 'text=/proyek di workspace/')
  // 01: 3 projects /api/jobs 100 ms; 33 projects LCP 3.1 s (bottleneck P1)
  expect(v.ready).toBeLessThanOrEqual(web['projects.readyMs'])
  expect(v.lcp).toBeLessThanOrEqual(web['projects.lcpMs'])
})
