import { expect, test } from '@playwright/test'
import budgets from '../../src/moyung_flow/perf_budgets.json' with { type: 'json' }
import { openFlow, perfId, recordApi, seededProject } from './perf-helpers'

const fc = budgets.frontendCounts

/** Deterministic request-count budgets (PR gate). 01 #3: Flow open fetches job+gates twice. */

test('flow open: total API requests within ceiling', async ({ page, request }, info) => {
  const id = perfId(info)
  await seededProject(request, id)
  const rec = recordApi(page)
  await openFlow(page, id)
  // today: 9 non-stream calls (01 §3), gates x2, job x2
  expect(rec.nonStream().length, rec.calls.join('\n')).toBeLessThanOrEqual(fc['flowOpen.apiCalls'].ceiling)
  expect(rec.count(/\/gates$/)).toBeLessThanOrEqual(fc['flowOpen.gatesCalls'].ceiling)
  expect(rec.count(/\/events$/), 'one SSE stream per open project').toBeLessThanOrEqual(fc['flowOpen.sseStreams'].ceiling)
})

test('flow open: gates and job fetched exactly once', async ({ page, request }, info) => {
  const id = perfId(info)
  await seededProject(request, id)
  const rec = recordApi(page)
  await openFlow(page, id)
  // W3-1: a single /view carries job + gates
  const calls = rec.calls.join('\n')
  expect(rec.count(/^GET \/api\/jobs\/[^/]+\/view$/), calls).toBe(1)
  expect(rec.count(/^GET \/api\/jobs\/[^/]+\/gates$/), calls).toBe(0)
  expect(rec.count(/^GET \/api\/jobs\/[^/]+$/), calls).toBe(0)
})

test('idle flow page makes no requests (no polling)', async ({ page, request }, info) => {
  const id = perfId(info)
  await seededProject(request, id)
  await openFlow(page, id)
  const rec = recordApi(page)
  await page.waitForTimeout(10_000)
  expect(rec.nonStream(), 'idle page must not poll').toHaveLength(fc['idleFlow10s.requests'].ceiling)
})

test('projects page lists with a single /api/jobs request', async ({ page, request }, info) => {
  await seededProject(request, perfId(info))
  const rec = recordApi(page)
  await page.goto('/')
  await expect(page.getByText(/proyek di workspace/)).toBeVisible()
  await page.waitForTimeout(1000)
  expect(rec.count(/^GET \/api\/jobs$/), rec.calls.join('\n')).toBe(fc['projects.jobsCalls'].ceiling)
})

test('run finished triggers at most one job+gates reload', async ({ page, request }, info) => {
  const id = perfId(info)
  await seededProject(request, id)
  await openFlow(page, id)
  const rec = recordApi(page)
  await request.post(`${process.env.MF_PERF_API}/jobs/${id}/runs`)
  await page.waitForTimeout(4000)
  // SSE run_finished -> debounced (250 ms) reload of job+gates (01 §3)
  expect(rec.count(/\/gates$/), rec.calls.join('\n')).toBeLessThanOrEqual(
    fc['runFinished.gatesReloads'].ceiling,
  )
})
