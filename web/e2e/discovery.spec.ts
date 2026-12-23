import { expect, test, type Page } from '@playwright/test'
import { SALES_CSV, collectErrors, createJob, getJob, goJob, jobId, runAndWait, upload } from './helpers'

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
  await expect(page.getByRole('heading', { name: 'sales.csv', level: 1 })).toBeVisible()
  const job = await getJob(request, id)
  expect(job.files).toHaveLength(1)
  const sha: string = job.files[0].sha256
  expect(sha).toMatch(/^[0-9a-f]{64}$/)
  await page.getByRole('button', { name: 'Rincian' }).click()
  await expect(page.getByRole('dialog', { name: 'Rincian sales.csv' })).toContainText(sha.slice(0, 16))
  const sources = await request.post(`http://127.0.0.1:8765/api/jobs/${id}/tools/list_files`, { data: {} })
  expect((await sources.json()).text).toContain('role penjualan')
})

test('BUG-E003 first upload into an empty project keeps showing the empty state', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await goJob(page, id, 'discovery')
  await uploadViaUi(page, 'sales.csv', SALES_CSV, 'sales')
  await expect(page.getByRole('heading', { name: 'sales.csv', level: 1 })).toBeVisible({ timeout: 3_000 })
  await expect(page.getByText('Unggah file dulu')).toHaveCount(0)
})

test('the data is there at once; a column opens its summary and leads to its rows', async ({ page, request }, info) => {
  const id = jobId(info)
  const errors = collectErrors(page)
  await createJob(request, id)
  await upload(request, id, 'sales.csv', SALES_CSV, 'sales')
  await goJob(page, id, 'discovery')
  const table = page.getByRole('table', { name: 'Isi sales.csv' })
  await expect(table.getByRole('row')).toHaveCount(4)
  await expect(page.getByText('3 baris, 2 kolom')).toBeVisible()
  await expect(page.getByText('Tidak ada yang perlu dicek')).toBeVisible()
  await table.getByRole('button', { name: 'Kolom Qty' }).click()
  const panel = page.getByRole('complementary', { name: 'Ringkasan kolom' })
  await expect(panel).toContainText('Angka')
  await expect(panel).toContainText('Terbesar3')
  await panel.getByRole('button', { name: '3: 1 baris' }).click()
  await expect(table.getByRole('row')).toHaveCount(2)
  await expect(table).toContainText('pad')
  await page.getByRole('button', { name: 'Tampilkan semua baris lagi' }).click()
  await expect(table.getByRole('row')).toHaveCount(4)

  await page.keyboard.press('Escape')
  const head = table.getByRole('columnheader').nth(1)
  const before = (await head.boundingBox())!
  await page.mouse.move(before.x + before.width, before.y + 20)
  await page.mouse.down()
  await page.mouse.move(before.x + before.width - 120, before.y + 20, { steps: 5 })
  await page.mouse.up()
  expect((await head.boundingBox())!.width).toBeLessThan(before.width - 80)
  expect(errors).toEqual([])
})

const RKAP_CSV = 'LAPORAN RKAP 2026,,\nUnit: Operasional,,\nKeterangan,Jan,Feb\nPendapatan,"1.250.000","1.310.500"\nBeban,"(640.000)",-\n,,\nCatatan: ribuan rupiah,,\n'

test('a misread csv is pointed out, fixed as a new version, approved and run', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await upload(request, id, 'rkap.csv', RKAP_CSV, 'rkap')
  await goJob(page, id, 'discovery')
  const note = page.getByRole('region', { name: 'File ini salah terbaca' })
  await expect(note).toContainText('Yang benar sepertinya Keterangan, Jan dan Feb, bukan “LAPORAN RKAP 2026”.')
  await note.getByRole('button', { name: 'Lihat perbaikan' }).click()
  await expect(note.getByRole('row').filter({ hasText: 'Beban' })).toContainText('-640.000')
  await expect(note).toContainText('Menjadi kosong karena bukan angka: Feb (-).')
  expect((await getJob(request, id)).spec_version).toBeFalsy()
  await note.getByRole('button', { name: 'Pakai perbaikan ini' }).click()
  await page.getByRole('link', { name: 'Tinjau dan setujui' }).click()
  await expect(page.getByRole('list', { name: 'Perubahan' })).toContainText('Membuang baris judul, catatan, dan baris kosong')
  await expect(page.getByRole('list', { name: 'Perubahan' })).toContainText('Membaca angka dalam kurung di Jan sebagai minus')
  await page.getByRole('button', { name: 'Setujui v1', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Tidak ada yang menunggu' })).toBeVisible()
  const { job } = await runAndWait(request, id)
  expect(job.runs.at(-1).status).toBe('ok')
  expect(job.runs.at(-1).rows).toEqual({ rkap_rapi: 2 })
})

test('non UTF-8 csv shows a clean error without crashing', async ({ page, request }, info) => {
  const id = jobId(info)
  const errors = collectErrors(page)
  await createJob(request, id)
  await goJob(page, id, 'discovery')
  await uploadViaUi(page, 'latin.csv', LATIN1, 'latin')
  await expect(page.getByRole('heading', { name: 'latin.csv', level: 1 })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'not UTF-8' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Halaman proyek' })).toBeVisible()
  expect(errors.filter((e) => e.startsWith('pageerror'))).toEqual([])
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
