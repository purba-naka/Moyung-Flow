import { expect, test } from '@playwright/test'
import { API, LOAD_SPEC, approve, gates, getJob, goJob, jobId, jobWithSpec, runAndWait } from './helpers'

const PLAN = { platform: 'snowflake', output: 'all_out', database: 'DB', schema: 'S', stage: '@st', existing_columns: [] }

test('load plan is refused before before_load approval, then SQL is planned and recorded', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, LOAD_SPEC)
  await approve(request, id, 'after_propose_datasets')
  expect((await runAndWait(request, id)).job.runs.at(-1).status).toBe('ok')
  const before = (await gates(request, id)).find((g) => g.checkpoint === 'before_load')
  expect(before?.blocking).toBe(true)
  const refused = await request.post(`${API}/jobs/${id}/load/plan`, { data: PLAN })
  expect(refused.status()).toBe(422)
  expect((await refused.json()).detail).toContain('before_load')

  await goJob(page, id, 'load')
  await expect(page.getByLabel('Output')).toContainText('all_out -> T_ALL (merge)')
  const checkRow = page.getByText('before_load', { exact: true }).locator('xpath=ancestor::div[3]')
  await expect(checkRow).toContainText('Belum disetujui.')
  await expect(page.getByText('moyung menolak rencana sampai 1 prasyarat di langkah 1 terpenuhi.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Buat rencana' })).toBeDisabled()

  await checkRow.getByRole('link', { name: 'Setujui' }).click()
  await expect(page).toHaveURL(new RegExp(`#/${id}/approvals$`))
  await page.getByRole('option').filter({ hasText: 'Persetujuan pemuatan data' }).click()
  await page.getByRole('button', { name: 'Setujui v1' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Setujui v1' }).click()
  await expect(page.getByRole('option').filter({ hasText: 'Persetujuan pemuatan data' })).toHaveCount(0)

  await page.getByRole('link', { name: 'Muat & ML' }).click()
  await page.getByLabel('Database').fill('DB')
  await page.getByLabel('Schema', { exact: true }).fill('S')
  await page.getByLabel('Stage').fill('@st')
  await page.getByRole('button', { name: 'Buat rencana' }).click()
  const sql = page.getByText(/MERGE INTO "DB"\."S"\."T_ALL"/)
  await expect(sql).toBeVisible()
  await expect(sql).toContainText('PUT ')
  await expect(sql).toContainText('@st')
  expect((await getJob(request, id)).planned).toMatchObject({ output: 'all_out', table: 'T_ALL', ref: 'v1' })

  await page.getByLabel('Jumlah baris').fill('3')
  await page.getByLabel('Catatan', { exact: true }).fill('dimuat manual')
  await page.getByRole('button', { name: 'Catat' }).click()
  const hist = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'platform' }) })
  const row = hist.getByRole('row').filter({ hasText: 'T_ALL' })
  await expect(row).toContainText('snowflake')
  await expect(row).toContainText('Berhasil')
  await expect(row).toContainText('3')
  await expect(row).toContainText('dimuat manual')
  expect((await getJob(request, id)).loads).toHaveLength(1)
})

test('load page without a load output shows the empty state', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id, 'load')
  await expect(page.getByRole('tab', { name: 'Hasil data' })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Muat ke warehouse' }).click()
  await expect(page.getByText('Belum ada output dengan load')).toBeVisible()
})
