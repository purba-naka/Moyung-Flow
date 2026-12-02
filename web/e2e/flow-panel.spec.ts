import { expect, test } from '@playwright/test'
import { goJob, jobWithSpec, jobId, node } from './helpers'

test('sidebar bisa di-resize dan dipindah, node tidak berkedip saat digeser', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const side = page.getByRole('complementary', { name: 'Panel samping' })
  const w0 = (await side.boundingBox())!.width

  const grip = page.getByRole('separator', { name: 'Ubah lebar panel samping' })
  const g = (await grip.boundingBox())!
  await page.mouse.move(g.x + 3, g.y + 200)
  await page.mouse.down()
  await page.mouse.move(g.x - 117, g.y + 200, { steps: 6 })
  await page.mouse.up()
  const w1 = (await side.boundingBox())!.width
  expect(w1).toBeGreaterThan(w0 + 80)
  await page.reload()
  expect((await page.getByRole('complementary', { name: 'Panel samping' }).boundingBox())!.width).toBeCloseTo(w1, 0)

  await grip.focus()
  await page.keyboard.press('ArrowRight')
  expect((await side.boundingBox())!.width).toBeLessThan(w1)

  await page.getByRole('button', { name: 'Pindahkan panel samping' }).click()
  expect((await side.boundingBox())!.x).toBeLessThan((await page.locator(".flow-wrap").boundingBox())!.x)

  const n = node(page, (await page.locator('.react-flow__node').first().getAttribute('data-id'))!)
  const b = (await n.boundingBox())!
  await page.evaluate(() => {
    ;(window as unknown as { __hidden: number }).__hidden = 0
    const tick = () => {
      document.querySelectorAll<HTMLElement>('.react-flow__node').forEach((el) => {
        if (getComputedStyle(el).visibility === 'hidden') (window as unknown as { __hidden: number }).__hidden++
      })
      requestAnimationFrame(tick)
    }
    tick()
  })
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + 120, b.y + b.height / 2 + 60, { steps: 25 })
  await page.mouse.up()
  expect(await page.evaluate(() => (window as unknown as { __hidden: number }).__hidden)).toBe(0)
  const a = (await n.boundingBox())!
  expect(a.x).toBeGreaterThan(b.x + 60)
})

test('desain baru: lineage, toolbar node, density, semantic zoom, layar sempit', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const first = page.locator('.react-flow__node').first()
  await first.click()
  await expect(page.getByRole('toolbar', { name: /^Aksi / })).toBeVisible()
  await expect(page.locator('.fnode.st-dim, .fnode.sel').first()).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(2)
  await expect(page.locator('details[data-section]')).toHaveCount(4)
  await page.getByRole('button', { name: 'Run terakhir' }).click()
  await expect(page.locator('details[data-section="run"]')).toHaveAttribute('open', '')
  await page.getByRole('button', { name: 'Batalkan pilihan node' }).click()
  await expect(page.locator('.fnode.sel')).toHaveCount(0)

  await page.getByRole('button', { name: 'Detail node' }).click()
  await expect(page.locator('.fnode .more')).toHaveCount(0)
  await page.getByRole('button', { name: 'Detail node' }).click()
  await expect(page.locator('.fnode .more').first()).toBeVisible()

  await page.locator('.react-flow__pane').hover()
  for (let i = 0; i < 5; i++) { await page.getByRole('button', { name: 'Perkecil' }).click(); await page.waitForTimeout(250) }
  await expect(page.locator('.flow-wrap.lod')).toHaveCount(1)
  await expect(page.locator('.fnode .more').first()).toBeHidden()

  await page.setViewportSize({ width: 820, height: 700 })
  await page.getByRole('button', { name: 'Muat semua' }).click()
  const canvas = (await page.locator('.flow-wrap').boundingBox())!
  expect(canvas.width).toBeGreaterThan(300)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
