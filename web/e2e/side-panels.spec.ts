import { expect, test, type Page } from '@playwright/test'
import { goJob, jobId, jobWithSpec } from './helpers'

type Panel = { name: string; tab: string; label: string; side: 'left' | 'right'; open?: boolean; subtab?: string }
const PANELS: Panel[] = [
  { name: 'Alur', tab: 'flow', label: 'panel samping', side: 'right' },
  { name: 'Eksplorasi', tab: 'discovery', label: 'daftar file', side: 'left' },
  { name: 'Eksekusi', tab: 'runs', label: 'riwayat run', side: 'left', open: true },
  { name: 'Persetujuan', tab: 'approvals', label: 'daftar persetujuan', side: 'left' },
  { name: 'Pengetahuan (kiri)', tab: 'knowledge', label: 'grup pengetahuan', side: 'left' },
  { name: 'Pengetahuan (kanan)', tab: 'knowledge', label: 'pencarian dan pertanyaan', side: 'right' },
  { name: 'Otomasi', tab: 'automation', label: 'panel konfigurasi', side: 'left' },
  { name: 'Muat & ML', tab: 'load', label: 'panel persiapan ML', side: 'left', subtab: 'Persiapan ML' },
]

const widthOf = async (page: Page, label: string) =>
  (await page.getByRole('separator', { name: `Ubah lebar ${label}` }).locator('xpath=..').boundingBox())!.width

async function reveal(page: Page, p: Panel) {
  if (p.subtab) await page.getByRole('tab', { name: p.subtab }).click()
  if (p.open) {
    const open = page.getByRole('button', { name: `Buka ${p.label}` })
    const grip = page.getByRole('separator', { name: `Ubah lebar ${p.label}` })
    await expect(open.or(grip)).toBeVisible()
    if (await open.isVisible()) await open.click()
  }
  await expect(page.getByRole('separator', { name: `Ubah lebar ${p.label}` })).toBeVisible()
}

for (const p of PANELS) {
  test(`${p.name}: sidebar ${p.label} can be resized, folded and keeps both after reload`, async ({ page, request }, info) => {
    const id = jobId(info)
    await jobWithSpec(request, id)
    await goJob(page, id, p.tab)
    await reveal(page, p)

    const before = await widthOf(page, p.label)
    const grip = (await page.getByRole('separator', { name: `Ubah lebar ${p.label}` }).boundingBox())!
    const x = grip.x + grip.width / 2
    const y = grip.y + grip.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + (p.side === 'left' ? 90 : -90), y, { steps: 6 })
    await page.mouse.up()
    const wider = await widthOf(page, p.label)
    expect(wider).toBeGreaterThan(before + 60)

    const grip2 = (await page.getByRole('separator', { name: `Ubah lebar ${p.label}` }).boundingBox())!
    const x2 = grip2.x + grip2.width / 2
    await page.mouse.move(x2, y)
    await page.mouse.down()
    await page.mouse.move(x2 + (p.side === 'left' ? -260 : 260), y, { steps: 6 })
    await page.mouse.up()
    expect(await widthOf(page, p.label)).toBeGreaterThanOrEqual(240)
    expect(await widthOf(page, p.label)).toBeLessThan(wider)

    await page.reload()
    await reveal(page, p)
    expect(await widthOf(page, p.label)).toBeLessThan(wider)

    await page.getByRole('button', { name: `Tutup ${p.label}` }).click()
    await expect(page.getByRole('separator', { name: `Ubah lebar ${p.label}` })).toHaveCount(0)
    await expect(page.getByLabel(`${p.label} (tertutup)`)).toBeVisible()
    await page.reload()
    if (p.subtab) await page.getByRole('tab', { name: p.subtab }).click()
    await expect(page.getByLabel(`${p.label} (tertutup)`)).toBeVisible()
    await page.getByRole('button', { name: `Buka ${p.label}` }).click()
    await expect(page.getByRole('separator', { name: `Ubah lebar ${p.label}` })).toBeVisible()
  })
}

test('Pengaturan: the right sidebar can be resized and folded too', async ({ page }) => {
  await page.goto('/#/settings')
  const label = 'batasan agent'
  await expect(page.getByRole('separator', { name: `Ubah lebar ${label}` })).toBeVisible()
  const before = await widthOf(page, label)
  const grip = (await page.getByRole('separator', { name: `Ubah lebar ${label}` }).boundingBox())!
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x - 80, grip.y + grip.height / 2, { steps: 5 })
  await page.mouse.up()
  expect(await widthOf(page, label)).toBeGreaterThan(before + 50)
  await page.getByRole('button', { name: `Tutup ${label}` }).click()
  await expect(page.getByLabel(`${label} (tertutup)`)).toBeVisible()
})
