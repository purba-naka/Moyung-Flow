import { expect, test } from '@playwright/test'
import { PARTIAL_SPEC, approve, collectErrors, goJob, jobId, jobWithSpec, runAndWait } from './helpers'

const TABS: [string, string][] = [
  ['Alur', 'flow'], ['Eksplorasi', 'discovery'],
  ['Pengetahuan', 'knowledge'], ['Otomasi', 'automation'], ['Hasil', 'load'],
]

test('every project tab is reachable by keyboard', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  for (const [label, tab] of TABS) {
    const link = page.getByRole('navigation', { name: 'Halaman proyek' }).getByRole('link', { name: new RegExp(`^${label}`) })
    let reached = false
    for (let i = 0; i < 40 && !reached; i++) {
      await page.keyboard.press('Tab')
      reached = await link.evaluate((el) => el === document.activeElement)
    }
    expect(reached, `${label} reachable by Tab`).toBe(true)
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`#/${id}/${tab}$`))
    await expect(link).toHaveAttribute('aria-current', 'page')
    await page.locator('body').focus()
  }
})

test('hash deep link survives reload', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await page.goto(`/#/${id}/runs`)
  await expect(page.getByRole('navigation', { name: 'Halaman proyek' }).getByRole('link', { name: /^Alur/ })).toHaveAttribute('aria-current', 'page')
  await page.reload()
  await expect(page).toHaveURL(new RegExp(`#/${id}/runs$`))
  await expect(page.getByRole('navigation', { name: 'Halaman proyek' }).getByRole('link', { name: /^Alur/ })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('region', { name: 'Panel data' }).getByRole('tab', { name: 'Eksekusi' })).toHaveAttribute('aria-selected', 'true')
  await page.goto('/#/settings')
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
})

test('unknown job shows an error, not a blank page', async ({ page }) => {
  await page.goto('/#/tidak-ada-job-ini-xyz/flow')
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: /./ })).toContainText(/not found|tidak|unknown|no job/i)
  await expect(page.getByRole('navigation', { name: 'Halaman proyek' })).toBeVisible()
})

test('no console errors or uncaught exceptions on any page', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await runAndWait(request, id)
  const errors = collectErrors(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Proyek', level: 1 })).toBeVisible()
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
  for (const [label, tab] of [...TABS, ['Alur', 'runs'], ['Alur', 'approvals']]) {
    await goJob(page, id, tab)
    await expect(page.getByRole('navigation', { name: 'Halaman proyek' }).getByRole('link', { name: new RegExp(`^${label}`) })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('status').filter({ hasText: 'Memuat' })).toHaveCount(0, { timeout: 10_000 })
  }
  await goJob(page, id, 'load')
  await page.getByRole('tab', { name: 'Siapkan untuk ML' }).click()
  await expect(page.getByRole('heading', { name: 'Kolom apa yang ingin diprediksi?' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Memuat' })).toHaveCount(0, { timeout: 10_000 })
  expect(errors).toEqual([])
})

test('a focused canvas node shows an outline', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await page.goto(`/#/${id}/flow`)
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  const ring = page.locator('.react-flow__node:focus-visible .fnode')
  for (let i = 0; i < 45 && !(await ring.count()); i++) await page.keyboard.press('Tab')
  await expect(ring).toHaveCSS('outline-style', 'solid')
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/focus.png` })
})

for (const theme of ['light', 'dark'] as const) {
  test(`pending badge contrast is at least 4.5:1 (${theme})`, async ({ page, request }, info) => {
    const id = jobId(info)
    await jobWithSpec(request, id)
    await page.addInitScript((t) => localStorage.setItem('mf-theme', t), theme)
    await page.goto(`/#/${id}/approvals`)
    const badge = page.locator('nav a[href$="/flow"] span.bg-warning')
    await expect(badge).toBeVisible()
    const ratio = await badge.evaluate((e) => {
      const lum = (c: string) => {
        const [r, g, b] = c.match(/[\d.]+/g)!.map(Number).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const s = getComputedStyle(e)
      const [a, b] = [lum(s.color), lum(s.backgroundColor)]
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    })
    expect(ratio).toBeGreaterThanOrEqual(4.5)
  })
}
