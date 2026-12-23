import { expect, test, type Page } from '@playwright/test'
import { goJob, jobId, jobWithSpec } from './helpers'

async function openCopilot(page: Page) {
  await page.getByRole('button', { name: 'Co-pilot', exact: true }).click()
  return page.getByRole('complementary', { name: 'Panel samping' })
}

test('send message shows busy state, then a rendered markdown reply with trace', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const side = await openCopilot(page)
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => { release = r })
  await page.route(`**/api/jobs/${id}/chat`, async (route) => {
    if (route.request().method() === 'POST') await gate
    await route.continue()
  })
  const box = side.getByLabel('Pesan untuk co-pilot')
  await box.fill('apa ringkasan job ini?')
  await side.getByRole('button', { name: 'Kirim' }).click()
  await expect(side.getByText('Co-pilot bekerja…')).toBeVisible()
  await expect(box).toBeDisabled()
  await expect(side.getByText('apa ringkasan job ini?')).toBeVisible()
  release()
  await expect(side.getByText('Co-pilot bekerja…')).toHaveCount(0, { timeout: 15_000 })
  await expect(side.getByText('Ringkasan:')).toBeVisible()
  const bubble = side.locator('div').filter({ has: page.getByText('Ringkasan:') }).last()
  await expect(bubble.locator('strong', { hasText: 'job' })).toBeVisible()
  await expect(bubble.locator('code').filter({ hasText: `job ${id}` })).toBeVisible()
  expect(await bubble.innerText()).not.toContain('**')
  const trace = side.getByText(/1 panggilan tool/)
  await expect(trace).toBeVisible()
  await trace.click()
  await expect(side.getByText(/orchestrator · job_summary/)).toBeVisible()
})

test('sub-agent message shows sub:explorer in the trace', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const side = await openCopilot(page)
  const box = side.getByLabel('Pesan untuk co-pilot')
  await box.fill('pakai sub-agent untuk memetakan')
  await box.press('Enter')
  await expect(side.getByText('Sub-agent selesai memetakan file.')).toBeVisible({ timeout: 15_000 })
  await side.getByText(/2 panggilan tool/).click()
  await expect(side.getByText('sub:explorer', { exact: true })).toBeVisible()
  await expect(side.getByText(/orchestrator · spawn_subagent/)).toBeVisible()
})

test('chat history persists after reload', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  let side = await openCopilot(page)
  const box = side.getByLabel('Pesan untuk co-pilot')
  await box.fill('pesan yang harus tetap ada')
  await box.press('Enter')
  await expect(side.getByText('Ringkasan:')).toBeVisible({ timeout: 15_000 })
  await page.reload()
  side = await openCopilot(page)
  await expect(side.getByText('pesan yang harus tetap ada')).toBeVisible()
  await expect(side.getByText('Ringkasan:')).toBeVisible()
})

test('the first agent_step event arrives within 2 s of sending', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const side = await openCopilot(page)
  await page.evaluate((job) => {
    const w = window as unknown as { __step: Promise<number> }
    w.__step = new Promise((res) => {
      const es = new EventSource(`/api/jobs/${job}/events`)
      es.addEventListener('agent_step', () => { res(performance.now()); es.close() })
    })
  }, id)
  await side.getByLabel('Pesan untuk co-pilot').fill('apa ringkasan job ini?')
  const t0 = await page.evaluate(() => performance.now())
  await side.getByRole('button', { name: 'Kirim' }).click()
  const t1 = await page.evaluate(() => (window as unknown as { __step: Promise<number> }).__step)
  expect(t1 - t0).toBeLessThan(2000)
})
