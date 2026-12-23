import { expect, test, type Page } from '@playwright/test'
import { API, approveBlocking, getJob, goJob, jobId, jobWithSpec, node } from './helpers'

async function openCopilot(page: Page) {
  await page.getByRole('button', { name: 'Co-pilot', exact: true }).click()
  return page.getByRole('complementary', { name: 'Panel samping' })
}

async function say(page: Page, text: string) {
  const side = page.getByRole('complementary', { name: 'Panel samping' })
  const box = side.getByLabel('Pesan untuk co-pilot')
  await box.fill(text)
  await box.press('Enter')
  await expect(side.getByText('Co-pilot bekerja…')).toHaveCount(0, { timeout: 20_000 })
  return side
}

const savedWhere = async (request: Parameters<typeof getJob>[0], id: string) => {
  const spec = JSON.parse((await (await request.get(`${API}/jobs/${id}/spec`)).json()).text)
  return { where: spec.steps[0].config.where as string, steps: spec.steps.length }
}

test('empty state: capabilities, suggestions that fit the project, and one click asks', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const side = await openCopilot(page)
  await expect(side.getByRole('heading', { name: 'Co-pilot' })).toBeVisible()
  await expect(side.getByText('Tidak menjalankan pipeline: Anda yang menekan Jalankan')).toBeVisible()
  await expect(side.getByRole('button', { name: 'Jelaskan pipeline ini' })).toBeVisible()
  await expect(side.getByRole('button', { name: /Perbaiki \d+ peringatan/ })).toHaveCount(0)
  await expect(side.getByRole('textbox', { name: 'Pesan untuk co-pilot' })).toHaveAttribute('placeholder', 'Tanya atau minta perubahan…')
  await expect(side.getByText('Enter kirim · Shift+Enter baris baru')).toBeVisible()
  await expect(side.getByRole('button', { name: 'Kirim' })).toBeDisabled()
  await side.getByRole('button', { name: 'Jelaskan pipeline ini' }).click()
  await expect(side.getByText('Ringkasan:')).toBeVisible({ timeout: 20_000 })
})

test('context chip follows the node clicked on the canvas and can be dropped', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const side = await openCopilot(page)
  const chip = side.getByRole('group', { name: 'Konteks percakapan' })
  await expect(chip).toContainText(id)
  await expect(chip).not.toContainText('node:')
  await node(page, 'step:big').click()
  await side.getByRole('tab', { name: /Co-pilot/ }).click()
  await expect(chip).toContainText('membahas node big')
  await chip.getByRole('button', { name: 'Hapus node dari konteks' }).click()
  await expect(chip).not.toContainText('node:')
  await node(page, 'out:big_out').click()
  await side.getByRole('tab', { name: /Co-pilot/ }).click()
  await expect(chip).toContainText('membahas node big_out')
})

test('full flow: ask for a change, see the diff, the spec stays until Terapkan, then request a run and press Run', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await openCopilot(page)

  const side = await say(page, 'tolong ubah spec: naikkan ambang')
  const card = side.getByRole('region', { name: 'Usulan perubahan spec' })
  await expect(card).toBeVisible()
  await expect(card.getByText('naikkan ambang')).toBeVisible()
  await expect(card.getByLabel('Perubahan big')).toContainText('+ ')
  await expect(card.getByLabel('Perubahan big')).toContainText('"Qty\\" > 2')
  await expect(card.getByText('✓ valid')).toBeVisible()
  await expect(card.getByText('menunggu keputusan')).toBeVisible()

  expect(await savedWhere(request, id)).toEqual({ where: '"Qty" > 1', steps: 1 })
  expect((await getJob(request, id)).spec_version).toBe(1)

  await card.getByRole('button', { name: 'Terapkan' }).click()
  await expect(card.getByText('Diterapkan sebagai spec v2.')).toBeVisible()
  expect(await savedWhere(request, id)).toEqual({ where: '"Qty" > 2', steps: 1 })
  expect((await getJob(request, id)).spec_version).toBe(2)

  await approveBlocking(request, id)
  const side2 = await say(page, 'minta run sekarang')
  const runCard = side2.getByRole('region', { name: 'Co-pilot meminta eksekusi' })
  await expect(runCard).toBeVisible()
  await expect(runCard.getByText('cek hasil filter')).toBeVisible()
  await expect(runCard.getByText('big', { exact: true })).toBeVisible()
  expect((await getJob(request, id)).runs).toHaveLength(0)

  await runCard.getByRole('button', { name: 'Jalankan' }).click()
  await expect(runCard.getByText(/^Berhasil|Gagal|sebagian|output dilewati/)).toBeVisible({ timeout: 20_000 })
  await expect(runCard.getByRole('link', { name: 'Lihat di Eksekusi' })).toBeVisible()
  expect((await getJob(request, id)).runs).toHaveLength(1)
})

test('Tolak leaves the saved spec alone; a proposal the validator refuses never becomes a card', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await openCopilot(page)
  const side = await say(page, 'tolong ubah spec lagi')
  const card = side.getByRole('region', { name: 'Usulan perubahan spec' })
  await card.getByRole('button', { name: 'Tolak' }).click()
  await expect(card.getByText('ditolak')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Terapkan' })).toHaveCount(0)
  expect(await savedWhere(request, id)).toEqual({ where: '"Qty" > 1', steps: 1 })

  const side2 = await say(page, 'coba spec rusak')
  // The validator's own reason, not the model's paraphrase; and it is not reported as a failed LLM call.
  await expect(side2.getByText(/^edit_spec gagal: .*reads 'tidak_ada', which is not a source or an earlier step/)).toBeVisible()
  await expect(side2.getByText('Belum selesai', { exact: true })).toBeVisible()
  await expect(side2.getByText('LLM gagal dipanggil.')).toHaveCount(0)
  await expect(side2.getByRole('region', { name: 'Usulan perubahan spec' })).toHaveCount(1)
  expect((await getJob(request, id)).spec_version).toBe(1)
})

test('validation card: a clean spec is one green line', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await openCopilot(page)
  const side = await say(page, 'cek spec')
  await expect(side.getByRole('region', { name: 'Hasil validasi' }).getByText('✓ valid')).toBeVisible()
})

test('new conversation archives the chat; history brings it back', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await openCopilot(page)
  const side = await say(page, 'cek spec')
  await expect(side.getByText('Spec yang tersimpan valid.')).toBeVisible()
  await side.getByRole('button', { name: 'Percakapan baru' }).click()
  await expect(side.getByRole('heading', { name: 'Co-pilot' })).toBeVisible()
  await expect(side.getByText('Spec yang tersimpan valid.')).toHaveCount(0)
  await side.getByRole('button', { name: 'Riwayat percakapan' }).click()
  await page.getByRole('button', { name: /cek spec/ }).click()
  await expect(side.getByText('Spec yang tersimpan valid.')).toBeVisible()
})

test('Stop ends the turn without a reply and the composer is usable again', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const side = await openCopilot(page)
  await page.route(`**/api/jobs/${id}/chat`, async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 1500))
    await route.continue()
  })
  const box = side.getByLabel('Pesan untuk co-pilot')
  await box.fill('cek spec')
  await box.press('Enter')
  await expect(side.getByRole('button', { name: 'Berhenti' })).toBeVisible()
  await side.getByRole('button', { name: 'Berhenti' }).click()
  await expect(side.getByText('Co-pilot bekerja…')).toHaveCount(0, { timeout: 20_000 })
  await expect(side.getByLabel('Pesan untuk co-pilot')).toBeEnabled()
})
