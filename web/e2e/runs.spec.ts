import { expect, test, type Page } from '@playwright/test'
import { PARTIAL_SPEC, approve, goJob, jobId, jobWithSpec, openHistory, pollPause, runAndWait } from './helpers'

const kpi = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..')

test('runs page shows metrics, timeline, checks and history', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  const first = (await runAndWait(request, id)).job.runs[0].at as string
  while (new Date().toISOString().slice(0, 19) <= first.slice(0, 19)) await pollPause()
  const { job } = await runAndWait(request, id)
  expect(job.runs).toHaveLength(2)
  expect(job.runs[1].at).not.toBe(job.runs[0].at)
  await goJob(page, id, 'runs')

  await expect(page.getByRole('heading', { level: 1 })).toContainText('Eksekusi terakhir')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('output dilewati')
  await expect(kpi(page, 'baris dibaca')).toContainText('3')
  await expect(kpi(page, 'baris ditulis')).toContainText('3')
  await expect(kpi(page, 'output ditulis')).toContainText('1 / 2')
  await expect(kpi(page, 'pemeriksaan lolos')).toContainText('0 / 1')

  const timeline = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'BARIS MASUK' }) })
  for (const n of ['sales', 'big', 'all']) {
    await expect(timeline.getByRole('row').filter({ has: page.getByRole('cell', { name: n, exact: true }) })).toHaveCount(1)
  }
  await expect(timeline.getByRole('row').filter({ hasText: 'read_csv' })).toContainText('3')

  const checks = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'pesan' }) })
  const few = checks.getByRole('row').filter({ hasText: 'few' })
  await expect(few).toContainText('gagal')
  await expect(few).toContainText('row_count')
  await expect(few).toContainText('expected at least 10')

  await openHistory(page)
  const history = page.getByRole('navigation', { name: 'Riwayat eksekusi' })
  await expect(history.getByRole('button')).toHaveCount(2)
  await expect(history.getByRole('button').first()).toContainText('terakhir')
  await expect(history.getByRole('button').nth(1)).toContainText('1 pemeriksaan gagal')
  await history.getByRole('button').nth(1).click()
  await expect(page.getByText('ringkasan eksekusi lama')).toBeVisible()
  await expect(page.getByRole('row').filter({ hasText: 'big_out' })).toContainText('dilewati')
  await page.getByRole('button', { name: 'Ke eksekusi terakhir' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Eksekusi terakhir')
})

test('BUG-E005 an older run started in the same second as the latest cannot be opened', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  let runs: { at: string }[] = []
  for (let i = 0; i < 6; i++) {
    runs = (await runAndWait(request, id)).job.runs
    if (runs.length >= 2 && runs.at(-1)!.at === runs.at(-2)!.at) break
  }
  expect(runs.at(-1)!.at).toBe(runs.at(-2)!.at)
  await goJob(page, id, 'runs')
  await openHistory(page)
  const history = page.getByRole('navigation', { name: 'Riwayat eksekusi' })
  await expect(history.getByRole('button')).toHaveCount(runs.length)
  await history.getByRole('button').nth(1).click()
  await expect(page.getByText('ringkasan eksekusi lama')).toBeVisible({ timeout: 3_000 })
})

test('runs page empty state before any run', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id, 'runs')
  await expect(page.getByText('Belum ada eksekusi', { exact: true }).first()).toBeVisible()
})

test('revisiting a loaded tab shows no skeleton (stale-while-revalidate)', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await runAndWait(request, id)
  await goJob(page, id, 'runs')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Eksekusi terakhir')
  await page.getByRole('link', { name: /^Pengetahuan/ }).click()
  await expect(page.getByRole('link', { name: /^Pengetahuan/ })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('link', { name: 'Eksekusi', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Eksekusi terakhir')
  await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0)
})

test('connectivity banner appears when the API is unreachable', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await page.route('**/api/health', (r) => r.abort())
  await goJob(page, id, 'runs')
  await expect(page.getByText('Tidak terhubung ke server.')).toBeVisible({ timeout: 3000 })
})
