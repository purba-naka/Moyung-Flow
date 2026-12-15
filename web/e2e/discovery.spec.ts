import { expect, test, type Page } from '@playwright/test'
import { SALES_CSV, collectErrors, createJob, getJob, goJob, jobId, upload } from './helpers'

async function uploadViaUi(page: Page, name: string, content: Buffer | string, role: string) {
  await page.getByRole('button', { name: 'Unggah' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Unggah file sumber' })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Role').fill(role)
  await dialog.getByLabel('Tarik file ke sini atau klik untuk memilih').setInputFiles({
    name, mimeType: 'text/csv', buffer: typeof content === 'string' ? Buffer.from(content, 'utf-8') : content,
  })
}

const LATIN1 = Buffer.from('Item,Qty\ncaf\xe9,2\nna\xefve,3\n', 'latin1')

test('upload csv via UI registers file with role and sha', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await goJob(page, id, 'discovery')
  await expect(page.getByText('Unggah file dulu')).toBeVisible()
  await uploadViaUi(page, 'sales.csv', SALES_CSV, 'penjualan')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const item = page.getByRole('button', { name: /sales\.csv/ })
  await expect(item).toBeVisible()
  const job = await getJob(request, id)
  expect(job.files).toHaveLength(1)
  const sha: string = job.files[0].sha256
  expect(sha).toMatch(/^[0-9a-f]{64}$/)
  await item.hover()
  await expect(page.getByText(`F1 · sha ${sha.slice(0, 16)}`).first()).toBeVisible()
  const sources = await request.post(`http://127.0.0.1:8765/api/jobs/${id}/tools/list_files`, { data: {} })
  expect((await sources.json()).text).toContain('role penjualan')
})

test('BUG-E003 first upload into an empty project keeps showing the empty state', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await goJob(page, id, 'discovery')
  await uploadViaUi(page, 'sales.csv', SALES_CSV, 'sales')
  await expect(page.getByRole('button', { name: /sales\.csv/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'sales.csv', level: 1 })).toBeVisible({ timeout: 3_000 })
  await expect(page.getByText('Unggah file dulu')).toHaveCount(0)
})

test('Data, Struktur and Profil tabs show the csv', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await upload(request, id, 'sales.csv', SALES_CSV, 'sales')
  await goJob(page, id, 'discovery')
  await expect(page.getByRole('heading', { name: 'sales.csv', level: 1 })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Data', exact: true })).toHaveAttribute('aria-selected', 'true')
  await page.getByRole('tab', { name: 'Struktur' }).click()
  await expect(page.getByText('Item', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('Qty', { exact: true }).first()).toBeVisible()

  await page.getByRole('tab', { name: 'Profil' }).click()
  await expect(page.getByText('baris data')).toBeVisible()
  const table = page.getByRole('table')
  await expect(table.getByRole('row')).toHaveCount(3)
  const qty = table.getByRole('row').filter({ hasText: 'Qty' })
  await expect(qty.getByText('BIGINT')).toBeVisible()
  await expect(qty.getByText('0%')).toBeVisible()
  await expect(qty.getByRole('img', { name: /min 1, kuartil 1\.5 sampai 2\.5, median 2, max 3/ })).toBeVisible()
  await expect(table.getByRole('row').filter({ hasText: 'Item' }).getByRole('img')).toHaveCount(0)
  await expect(page.getByText(/F1 \(csv\).*sha [0-9a-f]{12}/)).toBeVisible()

  await page.getByRole('tab', { name: 'Data', exact: true }).click()
  await expect(page.getByText('pen', { exact: true }).first()).toBeVisible()
  await expect(page.getByText('pad', { exact: true }).first()).toBeVisible()
})

test('non UTF-8 csv shows a clean error on Peta without crashing', async ({ page, request }, info) => {
  const id = jobId(info)
  const errors = collectErrors(page)
  await createJob(request, id)
  await goJob(page, id, 'discovery')
  await uploadViaUi(page, 'latin.csv', LATIN1, 'latin')
  await page.getByRole('button', { name: /latin\.csv/ }).click()
  await expect(page.getByRole('heading', { name: 'latin.csv', level: 1 })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'not UTF-8' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Halaman proyek' })).toBeVisible()
  expect(errors.filter((e) => e.startsWith('pageerror'))).toEqual([])
})

test('BUG-E001 non UTF-8 csv Profil tab returns 500 instead of the UTF-8 message', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await upload(request, id, 'latin.csv', LATIN1, 'latin')
  await goJob(page, id, 'discovery')
  await page.getByRole('tab', { name: 'Profil' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'UTF-8' })).toBeVisible({ timeout: 5_000 })
})

test('BUG-E002 unsupported extension upload is refused', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await goJob(page, id, 'discovery')
  await uploadViaUi(page, 'notes.txt', 'hello world\n', 'notes')
  await expect(page.getByRole('status').or(page.getByRole('alert')).filter({ hasText: /./ }).first()).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: /\.txt|extension|ekstensi/i })).toBeVisible({ timeout: 3_000 })
  expect((await getJob(request, id)).files).toHaveLength(0)
})
