import { expect, test } from '@playwright/test'
import { PARTIAL_SPEC, approve, dock, expectRun, goJob, jobId, jobWithSpec, node, pollPause, runAndWait, runHistory, runLine, runSummary, runTable } from './helpers'

test('the run in the panel: figures, a line per table, what failed under its table, and older runs', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  const first = (await runAndWait(request, id)).job.runs[0].at as string
  while (new Date().toISOString().slice(0, 19) <= first.slice(0, 19)) await pollPause()
  const { job } = await runAndWait(request, id)
  expect(job.runs).toHaveLength(2)
  await goJob(page, id, 'runs')

  await expect(runSummary(page)).toContainText('output dilewati')
  await expect(runSummary(page)).toContainText(/3\s*baris dibaca/)
  await expect(runSummary(page)).toContainText(/1 dari 2\s*output ditulis/)
  await expect(runSummary(page)).toContainText(/0 dari 1\s*pemeriksaan lolos/)
  for (const n of ['sales', 'big', 'all', 'big_out', 'all_out']) await expect(runLine(page, n)).toHaveCount(1)
  await expect(runLine(page, 'big_out')).toContainText('dilewati: few gagal')
  const few = runTable(page).locator('[data-check]').filter({ hasText: 'few' })
  await expect(few).toContainText('gagal')
  await expect(few).toContainText('minimal 10 baris')

  await dock(page).getByRole('button', { name: 'Rincian' }).click()
  await expect(runTable(page).getByRole('columnheader', { name: 'Waktu' })).toBeVisible()
  await expect(dock(page)).toContainText(/sha [0-9a-f]{8}/)
  await dock(page).getByRole('button', { name: 'Rincian' }).click()

  await expect(runHistory(page).getByRole('listitem')).toHaveCount(2)
  await expect(runHistory(page).getByRole('button').nth(1)).toContainText('output dilewati')
  await runHistory(page).getByRole('button').nth(1).click()
  await expect(dock(page).getByText('Hasilnya sama dengan eksekusi terakhir.')).toBeVisible()
  await expect(runLine(page, 'big_out')).toContainText('dilewati')
})

test('a name in the run points at its node on the canvas, and the panel stays on the run', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await runAndWait(request, id)
  await goJob(page, id, 'runs')
  await runTable(page).getByRole('button', { name: 'few', exact: true }).click()
  await expect(node(page, 'check:few').locator('.fnode')).toHaveClass(/sel/)
  await expect(node(page, 'check:few')).toBeInViewport()
  await expect(dock(page).getByRole('tab', { name: /^Eksekusi/ })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('complementary', { name: 'Panel samping' })).toHaveCount(0)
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
  await expect(runHistory(page).getByRole('listitem')).toHaveCount(runs.length)
  await runHistory(page).getByRole('button').nth(1).click()
  await expect(runHistory(page).getByRole('button').nth(1)).toHaveAttribute('aria-current', 'true')
  await expect(dock(page).getByText(/eksekusi terakhir/i).first()).toBeVisible({ timeout: 3_000 })
})

test('before any run the panel says where the result will be', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id, 'runs')
  await expect(dock(page).getByText(/^Belum ada eksekusi/)).toBeVisible()
})

test('revisiting a loaded tab shows no skeleton (stale-while-revalidate)', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await runAndWait(request, id)
  await goJob(page, id, 'runs')
  await expectRun(page, 'v1', 'output dilewati')
  const nav = page.getByRole('navigation', { name: 'Halaman proyek' })
  await nav.getByRole('link', { name: /^Pengetahuan/ }).click()
  await expect(nav.getByRole('link', { name: /^Pengetahuan/ })).toHaveAttribute('aria-current', 'page')
  await nav.getByRole('link', { name: /^Alur/ }).click()
  await expectRun(page, 'v1', 'output dilewati')
  await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0)
})

test('connectivity banner appears when the API is unreachable', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await page.route('**/api/health', (r) => r.abort())
  await goJob(page, id, 'runs')
  await expect(page.getByText('Tidak terhubung ke server.')).toBeVisible({ timeout: 3000 })
})
