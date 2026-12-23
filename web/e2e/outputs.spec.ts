import { expect, test } from '@playwright/test'
import { approveBlocking, goJob, jobId, jobWithSpec, runAndWait } from './helpers'

// Real backend: the file the run wrote is read back, compared with its source and downloaded.
test('an output can be looked through, checked against its source and downloaded in three formats', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approveBlocking(request, id)
  await runAndWait(request, id)
  await goJob(page, id, 'load')

  const grid = page.getByRole('table', { name: 'Baris big_out' })
  await expect(grid.getByRole('cell', { name: 'pen', exact: true })).toBeVisible()
  await expect(grid.getByRole('cell', { name: 'pad', exact: true })).toBeVisible()
  await expect(grid.getByRole('cell', { name: 'ink', exact: true })).toHaveCount(0)
  await expect(page.getByText('semua baris', { exact: true })).toBeVisible()
  await grid.getByRole('button', { name: 'Kolom Qty', exact: true }).click()
  await expect(page.getByRole('complementary', { name: 'Ringkasan kolom' })).toContainText('Nilai berbeda')

  await page.getByRole('tab', { name: 'Periksa angka' }).click()
  const qty = page.getByRole('row', { name: /^Qty/ })
  await expect(qty).toContainText('5')
  await expect(qty).toContainText('6')
  await expect(qty).toContainText('−1')
  await expect(page.getByRole('list', { name: 'Langkah pembuatan' }).getByRole('listitem').last()).toContainText('2 baris')

  await page.getByRole('tab', { name: 'Siapkan untuk ML' }).click()
  await page.getByRole('combobox', { name: 'Kolom apa yang ingin diprediksi?' }).selectOption('Qty')
  await expect(page.getByRole('row', { name: /^Item/ })).toBeVisible()
  await expect(page.getByRole('row', { name: /^Qty/ })).toHaveCount(0)

  for (const [label, file] of [['File asli', 'big_out.parquet'], ['CSV', 'big_out.csv'], ['Excel', 'big_out.xlsx']] as const) {
    await page.getByRole('button', { name: 'Unduh big_out' }).click()
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('list', { name: 'Format unduhan' }).getByRole('link').filter({ hasText: label }).click()])
    expect(dl.suggestedFilename()).toBe(file)
    expect((await dl.failure())).toBeNull()
  }
})
