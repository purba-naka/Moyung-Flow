import { expect, test } from '@playwright/test'
import { approveBlocking, goJob, jobWithSpec, jobId, node, runAndWait, settled } from './helpers'

test('panel kanan bisa di-resize, node tidak berkedip saat digeser', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const side = page.getByRole('complementary', { name: 'Panel samping' })
  await expect(side).toHaveCount(0)
  await page.getByRole('button', { name: 'Co-pilot', exact: true }).click()
  await settled(side)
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
  await page.getByRole('button', { name: 'Co-pilot', exact: true }).click()
  await settled(side)
  expect((await page.getByRole('complementary', { name: 'Panel samping' }).boundingBox())!.width).toBeCloseTo(w1, 0)

  await grip.focus()
  await page.keyboard.press('ArrowRight')
  expect((await side.boundingBox())!.width).toBeLessThan(w1)

  expect((await side.boundingBox())!.x).toBeGreaterThan((await page.locator(".flow-wrap").boundingBox())!.x)
  await page.getByRole('button', { name: 'Tutup panel samping' }).click()
  await page.waitForTimeout(400)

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

test('kanvas: lineage, panel data dengan baris asli, kepadatan, zoom semantik, layar sempit', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approveBlocking(request, id)
  await runAndWait(request, id)
  await goJob(page, id)
  const dock = page.getByRole('region', { name: 'Panel data' })
  await expect(dock.getByRole('heading', { name: 'Eksekusi terakhir' })).toBeVisible()
  await node(page, 'step:big').click()
  await expect(page.locator('.fnode.sel')).toHaveCount(1)
  await expect(page.getByRole('complementary', { name: 'Panel samping' })).toBeVisible()
  await expect(dock.getByRole('cell', { name: 'pad' })).toBeVisible()
  await expect(dock.getByRole('cell', { name: 'ink' })).toHaveCount(0)
  await expect(dock).toContainText('dihitung ulang dari eksekusi v1')
  await node(page, 'src:sales').click()
  await expect(dock.getByRole('cell', { name: 'ink' })).toBeVisible()
  await page.getByRole('button', { name: 'Tutup panel samping' }).click()
  await expect(page.locator('.fnode.sel')).toHaveCount(0)

  await page.getByRole('button', { name: 'Detail node' }).click()
  await expect(page.locator('.fnode .more')).toHaveCount(0)
  await page.getByRole('button', { name: 'Detail node' }).click()
  await expect(page.locator('.fnode .more').first()).toBeVisible()

  await page.locator('.react-flow__pane').hover()
  for (let i = 0; i < 5; i++) { await page.getByRole('button', { name: 'Perkecil' }).click(); await page.waitForTimeout(250) }
  await expect(page.locator('.flow-wrap.lod')).toHaveCount(1)
  await expect(page.locator('.fnode .ncol').first()).toBeHidden()
  await expect(page.locator('.fnode .nrows').first()).toBeVisible()

  await page.setViewportSize({ width: 820, height: 700 })
  await page.getByRole('button', { name: 'Muat semua' }).click()
  const canvas = (await page.locator('.flow-wrap').boundingBox())!
  expect(canvas.width).toBeGreaterThan(300)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('kanvas dibuka terbaca, dan kontrol tidak saling menutupi', async ({ page, request }, info) => {
  const id = jobId(info)
  const step = (i: number) => ({ id: `langkah_${i}`, node: 'filter', inputs: [i ? `langkah_${i - 1}` : 'sales'], config: { where: '"Qty" > 0' } })
  await jobWithSpec(request, id, { sources: { sales: { kind: 'csv', file_role: 'sales' } }, steps: Array.from({ length: 8 }, (_, i) => step(i)), outputs: { o: { input: 'langkah_7' } } })
  for (const [width, height] of [[1440, 900], [1366, 768], [1024, 768]]) {
    await page.setViewportSize({ width, height })
    await page.goto('about:blank')
    await goJob(page, id)
    await expect(node(page, 'src:sales')).toBeInViewport()
    await page.waitForTimeout(400)
    const found = await page.evaluate(() => {
      const zoom = Number(/scale\(([\d.]+)\)/.exec(document.querySelector('.react-flow__viewport')!.getAttribute('style')!)![1])
      const smallest = Math.min(...[...document.querySelectorAll('.fnode *')].filter((e) => !e.childElementCount && e.textContent).map((e) => parseFloat(getComputedStyle(e).fontSize) * zoom))
      const box = (e: Element) => e.getBoundingClientRect()
      const fixed = [...document.querySelectorAll('[aria-label="Perintah workflow"], [aria-label="Kontrol kanvas"], [aria-label="Panel data"], .react-flow__panel.top')].map(box)
      const covered = fixed.some((a, i) => fixed.slice(i + 1).some((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1))
      return { smallest, covered, cut: fixed.some((r) => r.right > window.innerWidth + 0.5) }
    })
    expect(found.smallest, `${width}px`).toBeGreaterThanOrEqual(10)
    expect(found, `${width}px`).toMatchObject({ covered: false, cut: false })
  }
})
