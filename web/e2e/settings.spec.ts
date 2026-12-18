import { expect, test } from '@playwright/test'
import { API } from './helpers'

test('settings shows model and key status without any key value', async ({ page, request }) => {
  const s = await (await request.get(`${API}/settings`)).json()
  expect(JSON.stringify(s)).not.toMatch(/sk-[A-Za-z0-9]/)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
  await expect(page.getByText(s.model.MOYUNG_FLOW_MODEL, { exact: true })).toBeVisible()
  await expect(page.getByText('API key', { exact: true })).toBeVisible()
  const keyText = s.model.api_key_set ? 'terisi (nilainya tidak pernah dikirim ke UI)' : 'belum di-set: co-pilot tidak bisa memanggil model'
  await expect(page.getByText(keyText)).toBeVisible()
  const body = await page.locator('body').innerText()
  expect(body).not.toContain('sk-')
  expect(body).not.toMatch(/(OPENAI_API_KEY|ANTHROPIC_API_KEY)\s*[=:]\s*\S/)
})

test('never_for_models lists run_pipeline and approve', async ({ page }) => {
  await page.goto('/#/settings')
  const list = page.getByRole('list').filter({ hasText: 'run_pipeline' })
  await expect(list.getByRole('listitem').filter({ hasText: /^run_pipeline$/ })).toBeVisible()
  await expect(list.getByRole('listitem').filter({ hasText: /^approve$/ })).toBeVisible()
  await expect(page.getByText('Agent hanya bisa meminta eksekusi (request_run); Anda yang menekan Jalankan dan Setujui.')).toBeVisible()
})

test('configuration problems reported by the server are shown, and only then', async ({ page, request }) => {
  const { problems } = await (await request.get(`${API}/settings`)).json() as { problems: string[] }
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
  const box = page.getByRole('alert', { name: 'Masalah konfigurasi' })
  if (problems.length === 0) {
    await expect(box).toHaveCount(0)
    return
  }
  await expect(box).toBeVisible()
  for (const p of problems) await expect(box).toContainText(p)
})

test('a settings response that still has no problems field does not break the page', async ({ page }) => {
  await page.route('**/api/settings', async (route) => {
    const res = await route.fetch()
    const body = await res.json()
    delete body.problems
    await route.fulfill({ response: res, json: body })
  })
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
  await expect(page.getByRole('alert', { name: 'Masalah konfigurasi' })).toHaveCount(0)
})
