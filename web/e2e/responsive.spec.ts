import { expect, test } from '@playwright/test'
import { approveBlocking, jobId, jobWithSpec, runAndWait } from './helpers'

// Journey 6: on a phone every page fits the viewport, the project pages are reachable, the
// approval decision controls are reachable, and the side panel opens and closes as a drawer.
test.use({ viewport: { width: 390, height: 844 } })

const TABS = ['Alur', 'Eksplorasi', 'Eksekusi', 'Persetujuan', 'Pengetahuan', 'Otomasi', 'Muat & ML']

async function fits(page: import('@playwright/test').Page) {
  // Polls: enter animations may overlap the edge for a few frames; a settled layout must fit.
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), { message: `${page.url()} must not overflow sideways`, timeout: 3000 }).toBeLessThanOrEqual(0)
}

test('mobile: every project page fits, is reachable from the nav, and decisions can be made', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await page.goto(`/#/${id}/flow`)
  const nav = page.getByRole('navigation', { name: 'Halaman proyek' })
  await expect(nav).toBeVisible()
  for (const label of TABS) {
    const link = nav.getByRole('link', { name: label, exact: true })
    await link.click()
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(link).toBeInViewport()
    await fits(page)
  }

  await nav.getByRole('link', { name: 'Persetujuan', exact: true }).click()
  const approve = page.getByRole('button', { name: 'Setujui v1' })
  await expect(approve).toBeInViewport()
  await approve.click()
  await expect(page.getByRole('heading', { name: 'Tidak ada yang menunggu' })).toBeVisible()

  await nav.getByRole('link', { name: 'Alur', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Daftar langkah pipeline' })).toBeVisible()
  await page.getByRole('button', { name: 'Buka panel samping' }).click()
  const drawer = page.getByRole('complementary', { name: 'Panel samping', exact: true })
  await expect(drawer).toBeVisible()
  await fits(page)
  await page.keyboard.press('Escape')
  await expect(drawer).toBeHidden()
})

test('mobile: projects list and settings fit the viewport', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approveBlocking(request, id)
  await runAndWait(request, id)
  await page.goto('/')
  await expect(page.getByRole('list', { name: 'Daftar proyek' })).toBeVisible()
  await fits(page)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
  await fits(page)
  await page.goto(`/#/${id}/runs`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Eksekusi terakhir')
  await fits(page)
})
