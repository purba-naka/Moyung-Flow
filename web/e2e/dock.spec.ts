import { expect, test } from '@playwright/test'
import { PARTIAL_SPEC, approve, dock, goJob, jobId, jobWithSpec, node, runAndWait, runTable, settled } from './helpers'

const height = async (l: ReturnType<typeof dock>) => (await l.boundingBox())!.height

test('panel bawah: ditarik, diperbesar, ditutup, dan pilihannya diingat', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await runAndWait(request, id)
  await goJob(page, id)
  const panel = dock(page)
  await expect(runTable(page)).toBeVisible()
  // A whole small run fits without scrolling.
  expect(await runTable(page).evaluate((e) => e.parentElement!.scrollHeight - e.parentElement!.clientHeight)).toBeLessThanOrEqual(0)

  const before = await height(panel)
  const grip = (await page.getByRole('separator', { name: 'Ubah tinggi panel data' }).boundingBox())!
  await page.mouse.move(grip.x + 300, grip.y + 2)
  await page.mouse.down()
  await page.mouse.move(grip.x + 300, grip.y - 90, { steps: 6 })
  await page.mouse.up()
  await settled(panel)
  const taller = await height(panel)
  expect(taller).toBeGreaterThan(before + 60)

  await panel.getByRole('button', { name: 'Perbesar panel data' }).click()
  await settled(panel)
  expect(await height(panel)).toBeGreaterThan(taller + 100)
  // Pointing at a node needs the canvas back.
  await runTable(page).getByRole('button', { name: 'big', exact: true }).click()
  await settled(panel)
  expect(await height(panel)).toBeCloseTo(taller, 0)
  await expect(node(page, 'step:big')).toBeInViewport()

  await panel.getByRole('button', { name: 'Tutup panel data' }).click()
  await settled(panel)
  expect(await height(panel)).toBeLessThan(50)
  await page.reload()
  await expect(panel.getByRole('button', { name: 'Buka panel data' })).toBeVisible()
  await expect(runTable(page)).toHaveCount(0)
  // The tabs stay in sight; choosing one opens the panel again.
  await panel.getByRole('tab', { name: 'Eksekusi' }).click()
  await expect(runTable(page)).toBeVisible()
  expect(await height(panel)).toBeCloseTo(taller, 0)
})

test('alamat Eksekusi dan Persetujuan membuka panel di tab itu, juga kalau panelnya ditutup', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await page.addInitScript(() => localStorage.setItem('mf-flag:flow-dock', '0'))
  await goJob(page, id)
  await expect(dock(page).getByRole('tab', { name: /^Persetujuan/ })).toContainText('1')
  await expect(page.getByRole('article')).toHaveCount(0)
  await goJob(page, id, 'approvals')
  await expect(page.getByRole('article', { name: 'Setujui pipeline v1?' })).toBeVisible()
  await dock(page).getByRole('tab', { name: 'Eksekusi' }).click()
  await expect(page).toHaveURL(new RegExp(`#/${id}/runs$`))
  await node(page, 'step:big').click()
  await expect(page).toHaveURL(new RegExp(`#/${id}/flow$`))
  await expect(dock(page).getByRole('tab', { name: /^Data/ })).toHaveAttribute('aria-selected', 'true')
})
