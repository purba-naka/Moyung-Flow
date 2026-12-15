import { expect, test } from '@playwright/test'
import { approveBlocking, goJob, jobId, jobWithSpec, runAndWait } from './helpers'

// Real backend: the file the run wrote is read back, reconciled with its source and downloaded.
test('an output can be opened, reviewed and downloaded in three formats', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approveBlocking(request, id)
  await runAndWait(request, id)
  await goJob(page, id, 'load')
  await page.getByRole('button', { name: 'Lihat data big_out' }).click()

  const grid = page.getByRole('table')
  await expect(grid.getByRole('cell', { name: 'pen', exact: true })).toBeVisible()
  await expect(grid.getByRole('cell', { name: 'pad', exact: true })).toBeVisible()
  await expect(grid.getByRole('cell', { name: 'ink', exact: true })).toHaveCount(0)
  await expect(page.getByText('seluruh 2 baris output')).toBeVisible()

  await page.getByRole('tab', { name: 'Rekonsiliasi' }).click()
  const qty = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Qty', exact: true }) })
  await expect(qty).toContainText('5')
  await expect(qty).toContainText('6')

  await page.getByRole('tab', { name: 'Lineage' }).click()
  await expect(page.getByRole('list', { name: 'Lineage output' })).toContainText('2 baris ditulis')

  for (const [label, file] of [['File asli', 'big_out.parquet'], ['CSV', 'big_out.csv'], ['Excel (.xlsx)', 'big_out.xlsx']] as const) {
    await page.getByRole('button', { name: 'Unduh' }).click()
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('list', { name: 'Format unduhan' }).getByRole('link').filter({ hasText: label }).click()])
    expect(dl.suggestedFilename()).toBe(file)
    expect((await dl.failure())).toBeNull()
  }
})
