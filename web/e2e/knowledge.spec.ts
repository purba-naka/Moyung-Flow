import { expect, test } from '@playwright/test'
import { API, createJob, goJob, jobId, upload } from './helpers'

const KODE_CSV = 'Pabrik,Unit,Qty\nPKG,Jakarta,0\nPIM,Medan,3\nPKG,Medan,4\nPIM,Jakarta,5\n'

test('what is written saves by itself, survives a reload, and is what the co-pilot gets', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await goJob(page, id, 'knowledge')
  await page.getByRole('textbox', { name: 'Tentang proyek' }).fill('Laporan produksi bulanan.')
  await page.getByRole('button', { name: 'Tambah istilah' }).click()
  await page.keyboard.type('Tonase')
  await page.keyboard.press('Enter')
  await page.keyboard.type('berat muatan dalam ton')
  await page.getByRole('button', { name: 'Tambah aturan' }).click()
  await page.keyboard.type('baris berlabel Total selalu subtotal')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('status').filter({ hasText: 'Tersimpan' })).toBeInViewport()
  await expect.poll(async () => (await (await request.get(`${API}/jobs/${id}/knowledge`)).json()).rules).toHaveLength(1)

  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Tentang proyek' })).toHaveValue('Laporan produksi bulanan.')
  await expect(page.getByRole('textbox', { name: 'Arti Tonase' })).toHaveValue('berat muatan dalam ton')
  await expect(page.getByRole('textbox', { name: 'Aturan 1' })).toHaveValue('baris berlabel Total selalu subtotal')
  const k = await (await request.get(`${API}/jobs/${id}/knowledge`)).json()
  expect([k.glossary, k.rules, k.brief]).toEqual([{ Tonase: 'berat muatan dalam ton' }, ['baris berlabel Total selalu subtotal'], 'Laporan produksi bulanan.'])
  await page.getByText('Lihat teks lengkapnya').click()
  await expect(page.getByRole('complementary', { name: 'Yang diketahui Co-pilot' })).toContainText('Tonase = berat muatan dalam ton')
})

test('text still in the field is saved when another page is opened', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await goJob(page, id, 'knowledge')
  await page.getByRole('textbox', { name: 'Tentang proyek' }).fill('Belum ditinggalkan')
  await page.getByRole('link', { name: 'Eksplorasi' }).click()
  await expect.poll(async () => (await (await request.get(`${API}/jobs/${id}/knowledge`)).json()).brief).toBe('Belum ditinggalkan')
})

test('questions come from the project files and their answers are kept', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await upload(request, id, 'prod.csv', KODE_CSV, 'prod')
  await goJob(page, id, 'knowledge')
  await page.getByRole('textbox', { name: 'PKG itu apa?' }).fill('Petrokimia Gresik')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Arti PKG' })).toHaveValue('Petrokimia Gresik')
  await expect(page.getByRole('textbox', { name: 'PKG itu apa?' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Lewati: PIM itu apa?' }).click()
  await page.getByRole('textbox', { name: 'Apa artinya kalau Qty bernilai 0?' }).fill('retur')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Aturan 1' })).toHaveValue('Qty 0 berarti retur')
  await page.reload()
  await expect(page.getByRole('textbox', { name: 'Kolom Unit berisi apa?' })).toBeVisible()
  await expect(page.getByRole('textbox', { name: /itu apa/ })).toHaveCount(0)
})

test('qa_log is read only', async ({ request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  const res = await request.patch(`${API}/jobs/${id}/knowledge`, { data: { qa_log: [{ question: 'x', answer: 'y', ref: null }] } })
  expect(res.status()).toBe(422)
})
