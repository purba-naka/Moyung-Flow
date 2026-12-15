import { expect, test } from '@playwright/test'
import { goJob, jobWithSpec, jobId, node } from './helpers'

// Mode ringan otomatis aktif di mesin <= 4 core (runner CI), jadi tes ini mengunci pengaturannya.
const lite = (mode: 'on' | 'off') => (page: import('@playwright/test').Page) => page.addInitScript((m) => localStorage.setItem('mf-lite', m), mode)

test('kembali ke Alur tanpa memasang ulang halaman, pilihan tetap, dan tab tersembunyi tidak menangkap hotkey', async ({ page, request }, info) => {
  await lite('off')(page)
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  const nodes = page.locator('.react-flow__node')
  await expect(nodes.first()).toBeVisible()
  await page.evaluate(() => { document.querySelector('.flow-wrap')!.setAttribute('data-mark', 'kept') })
  await node(page, 'step:big').click()

  const nav = page.getByRole('navigation', { name: 'Halaman proyek' })
  await nav.getByRole('link', { name: 'Eksekusi', exact: true }).click()
  await expect(nav.getByRole('link', { name: 'Eksekusi', exact: true })).toHaveAttribute('aria-current', 'page')
  // Flow is hidden: out of the accessibility tree and out of the layout.
  await expect(page.getByRole('button', { name: /^Validasi/ })).toHaveCount(0)
  await expect(nodes.first()).toBeHidden()
  // "V" belongs to the visible tab only: no validation request from the hidden Flow.
  const hits: string[] = []
  page.on('request', (r) => { if (r.url().includes('/validate')) hits.push(r.url()) })
  await page.keyboard.press('v')
  await page.waitForTimeout(300)
  expect(hits).toEqual([])

  await nav.getByRole('link', { name: /^Alur/ }).click()
  await expect(nodes.first()).toBeVisible()
  await expect(page.locator('.flow-wrap[data-mark="kept"]')).toHaveCount(1) // Flow page not remounted
  await expect(node(page, 'step:big')).toHaveClass(/selected/)
})

test('mode ringan hanya menyimpan tab aktif: Alur dipasang ulang saat kembali', async ({ page, request }, info) => {
  await lite('on')(page)
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await page.evaluate(() => { document.querySelector('.flow-wrap')!.setAttribute('data-mark', 'kept') })
  const nav = page.getByRole('navigation', { name: 'Halaman proyek' })
  await nav.getByRole('link', { name: 'Eksekusi', exact: true }).click()
  await expect(nav.getByRole('link', { name: 'Eksekusi', exact: true })).toHaveAttribute('aria-current', 'page')
  await nav.getByRole('link', { name: /^Alur/ }).click()
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  await expect(page.locator('.flow-wrap[data-mark="kept"]')).toHaveCount(0)
})
