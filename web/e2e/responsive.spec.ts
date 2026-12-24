import { expect, test } from '@playwright/test'
import { approveBlocking, dockTab, expectRun, jobId, jobWithSpec, runAndWait } from './helpers'

// Journey 6: on a phone every page fits the viewport, the project pages are reachable, the
// approval decision controls are reachable, and the side panel opens and closes as a drawer.
test.use({ viewport: { width: 390, height: 844 } })

const TABS = ['Alur', 'Eksplorasi', 'Pengetahuan', 'Otomasi', 'Hasil']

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
    const link = nav.getByRole('link', { name: new RegExp(`^${label}`) })
    await link.click()
    await expect(link).toHaveAttribute('aria-current', 'page')
    await expect(link).toBeInViewport()
    await fits(page)
  }

  await nav.getByRole('link', { name: /^Alur/ }).click()
  await dockTab(page, 'Persetujuan')
  const approve = page.getByRole('button', { name: 'Setujui dan jalankan v1' })
  await expect(approve).toBeInViewport()
  await approve.click()
  await expectRun(page, 'v1', 'Berhasil')
  await fits(page)

  await expect(page.getByRole('list', { name: 'Daftar langkah pipeline' })).toBeVisible()
  await page.getByRole('button', { name: 'Co-pilot', exact: true }).click()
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
  await expect(page.getByRole('table', { name: 'Daftar proyek' })).toBeVisible()
  await fits(page)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
  await fits(page)
  await page.goto(`/#/${id}/runs`)
  await expectRun(page, 'v1', 'Berhasil')
  await fits(page)
})

for (const width of [360, 390]) {
  test(`mobile ${width}px: titles are not covered, controls are 44px, hidden tabs are hinted`, async ({ page, request }, info) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 844 })
    const id = jobId(info)
    await jobWithSpec(request, id)
    await approveBlocking(request, id)
    await runAndWait(request, id)
    const nav = page.getByRole('navigation', { name: 'Halaman proyek' })
    const problems: string[] = []
    for (const path of ['', 'settings', ...['flow', 'discovery', 'runs', 'approvals', 'knowledge', 'automation', 'load'].map((t) => `${id}/${t}`)]) {
      await page.goto(`/#/${path}`)
      await page.waitForTimeout(700)
      await fits(page)
      const tabs = page.getByRole('main').getByRole('tab')
      for (let i = 1; i < await tabs.count(); i++) { await tabs.nth(i).click(); await page.waitForTimeout(300); await fits(page) }
      if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${width}-${path.split('/').pop() || 'projects'}.png` })
      problems.push(...await page.evaluate((where) => {
        const out: string[] = []
        const name = (e: Element) => e.getAttribute('aria-label') || e.textContent?.trim().slice(0, 30)
        for (const e of document.querySelectorAll('button, select, summary, .tap, nav a, input:not([type=file], [aria-hidden=true]), [data-slot=button]')) {
          const r = e.getBoundingClientRect()
          if (r.width <= 1 || r.height <= 1) continue
          const grow = e.classList.contains('tap-inset') ? 28 : 0
          if (r.width + grow < 43.5 || r.height + grow < 43.5) out.push(`${where}: ${name(e)} is ${Math.round(r.width)}x${Math.round(r.height)}`)
        }
        const h = document.querySelector('h1')
        if (h) {
          const range = document.createRange()
          range.selectNodeContents(h)
          const a = range.getBoundingClientRect()
          for (const b of h.closest('header')?.querySelectorAll('button, a, input') ?? []) {
            const r = b.getBoundingClientRect()
            if (r.left < a.right && r.right > a.left && r.top < a.bottom && r.bottom > a.top) out.push(`${where}: ${name(b)} covers the title`)
          }
        }
        return out
      }, path))
    }
    expect(problems, problems.join('\n')).toEqual([])
    await page.goto(`/#/${id}/flow`)
    if (width === 360) {
      await expect(nav).toHaveAttribute('data-more-right', '')
      await nav.getByRole('link', { name: 'Hasil' }).click()
      await expect(nav).toHaveAttribute('data-more-left', '')
      await expect(nav).not.toHaveAttribute('data-more-right', '')
    } else {
      // All pages fit here, so there is nothing to hint at.
      for (const link of await nav.getByRole('link').all()) await expect(link).toBeInViewport({ ratio: 1 })
      await expect(nav).not.toHaveAttribute('data-more-right', '')
    }
  })
}
