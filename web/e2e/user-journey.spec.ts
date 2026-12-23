import { expect, test, type Page } from '@playwright/test'
import { SALES_CSV, collectErrors, getJob, jobId, node, openHistory } from './helpers'

/** A first-time user explores the app end to end, touching only the UI (the API is read only
 * to confirm what the screen claims). Includes the wrong turns a real person takes: running
 * before approving, saving a spec with a typo, and changing the spec after approving it. */

const SPEC_WITH_TYPO = {
  sources: { sales: { kind: 'csv', file_role: 'penjualan' } },
  steps: [{ id: 'besar', node: 'filter', inputs: ['sales'], config: { where: '"Jumlah" > 1' } }],
  checks: { qty_ok: { kind: 'not_null', table: 'besar', columns: ['Qty'] } },
  outputs: { besar_out: { input: 'besar' } },
}
const SPEC_OK = {
  ...SPEC_WITH_TYPO,
  steps: [{ id: 'besar', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 1' } }],
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Halaman proyek' })
const side = (page: Page) => page.getByRole('complementary', { name: 'Panel samping' })

test('first-time user: create project, explore data, build a pipeline, get blocked, approve, run, review', async ({ page, request }, info) => {
  const id = jobId(info)
  const errors = collectErrors(page)

  await test.step('lands on the project list and creates a project', async () => {
    await page.goto('/')
    await expect(page.getByRole('heading', { name: 'Proyek', level: 1 })).toBeVisible()
    await page.getByRole('button', { name: /^(Proyek baru|Buat proyek)$/ }).first().click()
    await page.getByLabel('ID').fill(id)
    await page.getByLabel('Judul').fill('Penjualan bulanan')
    await page.getByRole('button', { name: 'Buat proyek' }).click()
    await expect(page).toHaveURL(new RegExp(`#/${id}/flow$`))
    await expect(page.getByRole('heading', { name: 'Bangun pipeline pertama Anda' })).toBeVisible()
  })

  await test.step('tries to run an empty project and is not allowed to', async () => {
    await page.keyboard.press('r')
    expect((await getJob(request, id)).runs).toHaveLength(0)
  })

  await test.step('goes to Eksplorasi and uploads a file', async () => {
    await nav(page).getByRole('link', { name: /^Eksplorasi/ }).click()
    await expect(page.getByText('Unggah file dulu')).toBeVisible()
    await page.getByRole('button', { name: 'Unggah file' }).click()
    const dialog = page.getByRole('dialog', { name: 'Unggah file sumber' })
    await dialog.getByLabel('Role').fill('penjualan')
    await dialog.getByLabel('Tarik file ke sini atau klik untuk memilih').setInputFiles({
      name: 'penjualan.csv', mimeType: 'text/csv', buffer: Buffer.from(SALES_CSV, 'utf-8'),
    })
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'penjualan.csv', level: 1 })).toBeVisible()
  })

  await test.step('inspects the file: map, profile, sample rows', async () => {
    await expect(page.getByText('Qty', { exact: true }).first()).toBeVisible()
    await page.getByRole('tab', { name: 'Profil' }).click()
    const qty = page.getByRole('row').filter({ hasText: 'Qty' })
    await expect(qty.getByText('BIGINT')).toBeVisible()
    await expect(qty.getByText('0%')).toBeVisible()
    await page.getByRole('tab', { name: 'Data', exact: true }).click()
    await expect(page.getByText('pen', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('pad', { exact: true }).first()).toBeVisible()
  })

  await test.step('asks the co-pilot what this project is and reads the answer', async () => {
    await nav(page).getByRole('link', { name: /^Alur/ }).click()
    await page.getByRole('button', { name: 'Co-pilot', exact: true }).click()
    const box = side(page).getByLabel('Pesan untuk co-pilot')
    await box.fill('ada apa di proyek ini?')
    await box.press('Enter')
    await expect(side(page).getByText('Ringkasan:')).toBeVisible({ timeout: 15_000 })
    await expect(side(page).getByText('Co-pilot bekerja…')).toHaveCount(0)
  })

  await test.step('writes a spec with a typo and the app explains the problem', async () => {
    await page.getByRole('button', { name: 'Edit JSON' }).click()
    const dialog = page.getByRole('dialog', { name: 'Editor JSON spec' })
    const editor = dialog.getByLabel('Spec JSON')
    await editor.fill(JSON.stringify(SPEC_WITH_TYPO))
    await dialog.getByRole('button', { name: 'Format' }).click()
    await dialog.getByRole('button', { name: /Validasi/ }).click()
    await expect(dialog.getByRole('alert')).toContainText('Ditolak moyung')
    await expect(dialog.getByRole('alert')).toContainText('Jumlah')
    expect((await getJob(request, id)).spec_version).toBeNull()

    await test.step('fixes the typo and saves v1', async () => {
      await editor.fill(JSON.stringify(SPEC_OK, null, 2))
      await dialog.getByLabel('Catatan versi').fill('filter qty')
      await dialog.getByRole('button', { name: /Simpan sebagai v1/ }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText('spec v1')).toBeVisible()
    })
  })

  await test.step('sees the pipeline on the canvas and inspects a step', async () => {
    for (const n of ['src:sales', 'step:besar', 'check:qty_ok', 'out:besar_out']) await expect(node(page, n)).toBeVisible()
    await node(page, 'step:besar').click()
    await expect(side(page).getByLabel(/^where/)).toHaveValue('"Qty" > 1')
    await page.getByRole('button', { name: /Validasi/ }).click()
    await expect(page.getByText('Validasi lolos', { exact: true })).toBeVisible()
  })

  await test.step('presses Run and is sent to Persetujuan because nothing is approved yet', async () => {
    await expect(page.getByText('Menunggu 1 persetujuan')).toBeVisible()
    await page.getByRole('button', { name: 'Jalankan v1' }).click()
    await expect(page).toHaveURL(new RegExp(`#/${id}/approvals$`))
    expect((await getJob(request, id)).runs).toHaveLength(0)
  })

  await test.step('approves v1', async () => {
    await page.getByRole('button', { name: 'Setujui v1' }).click()
    await expect(page.getByRole('heading', { name: 'Tidak ada yang menunggu' })).toBeVisible()
  })

  await test.step('changes the step after approving, so the approval no longer covers it', async () => {
    await nav(page).getByRole('link', { name: /^Alur/ }).click()
    await node(page, 'step:besar').click()
    await side(page).getByLabel(/^where/).fill('"Qty" > 2')
    await side(page).getByLabel('Catatan versi').fill('ambang lebih tinggi')
    await side(page).getByRole('button', { name: 'Simpan versi baru' }).click()
    await expect(page.getByText('spec v2')).toBeVisible()
    await expect(page.getByText('Menunggu 1 persetujuan')).toBeVisible()
  })

  await test.step('approves v2 and runs it', async () => {
    await nav(page).getByRole('link', { name: /^Persetujuan/ }).click()
    await page.getByRole('button', { name: 'Setujui v2' }).click()
    await expect(page.getByRole('heading', { name: 'Tidak ada yang menunggu' })).toBeVisible()
    await nav(page).getByRole('link', { name: /^Alur/ }).click()
    await expect(page.getByRole('button', { name: /Jalankan v2/ })).toBeEnabled()
    await page.getByRole('button', { name: /Jalankan v2/ }).click()
    await expect(page.getByText('Eksekusi terakhir v2: Berhasil')).toBeVisible({ timeout: 15_000 })
  })

  await test.step('reviews the result on Eksekusi', async () => {
    await nav(page).getByRole('link', { name: 'Eksekusi', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Eksekusi terakhir')
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Berhasil')
    const kpi = (label: string) => page.getByText(label, { exact: true }).locator('..')
    await expect(kpi('baris dibaca')).toContainText('3')
    await expect(kpi('baris ditulis')).toContainText('1')
    await expect(kpi('pemeriksaan lolos')).toContainText('1 / 1')
    await openHistory(page)
    await expect(page.getByRole('navigation', { name: 'Riwayat eksekusi' }).getByRole('button')).toHaveCount(1)
  })

  await test.step('browses the remaining tabs without hitting a dead end', async () => {
    for (const label of ['Pengetahuan', 'Otomasi', 'Muat & ML']) {
      await nav(page).getByRole('link', { name: new RegExp(`^${label}`) }).click()
      await expect(nav(page).getByRole('link', { name: new RegExp(`^${label}`) })).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('status').filter({ hasText: 'Memuat' })).toHaveCount(0, { timeout: 10_000 })
    }
  })

  await test.step('comes back later from the project list and finds the result', async () => {
    await page.goto('/')
    const row = page.getByRole('row').filter({ hasText: id })
    await expect(row.getByText('Berhasil', { exact: true })).toBeVisible()
    await expect(row.getByText(/^v2 · /)).toBeVisible()
    await row.getByRole('link').first().click()
    await expect(page.getByText('Eksekusi terakhir v2: Berhasil')).toBeVisible()
  })

  expect(errors).toEqual([])
})
