import { expect, test } from '@playwright/test'
import { approve, createJob, jobId, jobWithSpec, runAndWait } from './helpers'

test('empty state shows a call to create a project', async ({ page }) => {
  await page.route('**/api/jobs', (r) => r.request().method() === 'GET' ? r.fulfill({ json: [] }) : r.continue())
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Mulai proyek data pertama Anda' })).toBeVisible()
  await expect(page.getByText('0 proyek di workspace')).toBeVisible()
  await expect(page.getByRole('button', { name: /Proyek baru|Buat proyek/ })).toHaveCount(1)
})

test('create project via the form navigates to Flow', async ({ page }, info) => {
  const id = jobId(info)
  await page.goto('/')
  await page.getByRole('button', { name: /^(Proyek baru|Buat proyek)$/ }).first().click()
  await page.getByLabel('ID').fill(id)
  await page.getByLabel('Judul').fill('Dari UI')
  await page.getByRole('button', { name: 'Buat proyek' }).click()
  await expect(page).toHaveURL(new RegExp(`#/${id}/flow$`))
  await expect(page.getByText('belum ada spec')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Bangun pipeline pertama Anda' })).toBeVisible()
})

test('invalid project id is explained before anything is sent', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: /^(Proyek baru|Buat proyek)$/ }).first().click()
  await page.getByLabel('ID').fill('bad id!')
  await page.getByRole('button', { name: 'Buat proyek' }).click()
  await expect(page.getByText('Hanya huruf kecil, angka, dan tanda hubung (-)')).toBeVisible()
  await expect(page).toHaveURL(/\/$|#$/)
})

test('duplicate project id shows an error', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await page.goto('/')
  await page.getByRole('button', { name: /^(Proyek baru|Buat proyek)$/ }).first().click()
  await page.getByLabel('ID').fill(id)
  await page.getByRole('button', { name: 'Buat proyek' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'already exists' })).toBeVisible()
})

test('list shows run status, spec version, files and pending decisions', async ({ page, request }, info) => {
  const pendingId = `${jobId(info)}-p`
  const doneId = `${jobId(info)}-d`
  await jobWithSpec(request, pendingId)
  await jobWithSpec(request, doneId)
  await approve(request, doneId, 'after_propose_datasets')
  await runAndWait(request, doneId)
  await page.goto('/')
  const entry = (id: string) => page.locator('tbody').filter({ hasText: id })
  const pending = entry(pendingId)
  await expect(pending.getByText('spec v1 siap')).toBeVisible()
  await expect(pending.getByText('sales.csv')).toBeVisible()
  await expect(pending.getByText('1 keputusan menunggu')).toBeVisible()
  const done = entry(doneId)
  await expect(done.getByText('Berhasil', { exact: true })).toBeVisible()
  await expect(done.getByRole('list', { name: 'Output' })).toContainText('big_out')
  await expect(done.getByText(/menunggu/)).toHaveCount(0)
  await pending.getByRole('link', { name: /^Putuskan/ }).click()
  await expect(page).toHaveURL(new RegExp(`#/${pendingId}/approvals$`))
})

test('opening a project navigates to its Flow page', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await page.goto('/')
  await page.getByRole('row').filter({ hasText: id }).getByRole('link').first().click()
  await expect(page).toHaveURL(new RegExp(`#/${id}/flow$`))
  await expect(page.getByRole('link', { name: 'Alur' })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByText('spec v1')).toBeVisible()
})
