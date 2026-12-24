import { expect, test } from '@playwright/test'
import { API } from './helpers'

test('settings shows model and key status without any key value', async ({ page, request }) => {
  const s = await (await request.get(`${API}/settings`)).json()
  expect(JSON.stringify(s)).not.toMatch(/sk-[A-Za-z0-9]/)
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
  await expect(page.getByText(s.model.MOYUNG_FLOW_MODEL, { exact: true })).toBeVisible()
  await expect(page.getByText('Kunci API', { exact: true }).locator('xpath=..')).toContainText(s.model.api_key_set ? 'Terisi' : 'Belum diisi')
  const body = await page.locator('body').innerText()
  expect(body).not.toContain('sk-')
  expect(body).not.toMatch(/(OPENAI_API_KEY|ANTHROPIC_API_KEY)[ \t]*[=:][ \t]*\S/)
})

test('the connection to a database can be tested, and its token is never on the page', async ({ page }) => {
  await page.goto('/#/settings')
  const box = page.getByRole('region', { name: 'Databricks' })
  await expect(box).toContainText('workspace.default')
  await box.getByRole('button', { name: 'Tes koneksi' }).click()
  await expect(page.getByRole('status', { name: 'Hasil tes Databricks' })).toContainText('Masuk sebagai tester@example.com')
  await expect(page.getByRole('region', { name: 'Snowflake' })).toContainText('Belum diatur')
  expect(await page.locator('body').innerText()).not.toContain('dapi-e2e-rahasia')
})

test('running and approving are listed as things only a person can do', async ({ page }) => {
  await page.goto('/#/settings')
  const list = page.getByRole('list', { name: 'Hanya Anda yang bisa' })
  await expect(list.getByRole('listitem').filter({ hasText: 'Menjalankan pipeline' })).toBeVisible()
  await expect(list.getByRole('listitem').filter({ hasText: 'Memberi persetujuan' })).toBeVisible()
})

test('configuration problems reported by the server are shown with their fix, and only then', async ({ page, request }) => {
  const { problems, fix } = await (await request.get(`${API}/settings`)).json() as { problems: string[]; fix: string[] }
  await page.goto('/#/settings')
  await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
  const box = page.getByRole('alert', { name: 'Masalah konfigurasi' })
  if (problems.length === 0) {
    await expect(box).toHaveCount(0)
    return
  }
  await expect(box).toBeVisible()
  for (const p of [...problems, ...fix]) await expect(box).toContainText(p)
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

test('the theme is chosen with the keyboard and kept after a reload', async ({ page }) => {
  await page.goto('/#/settings')
  const theme = page.getByRole('group', { name: 'Tema' })
  await theme.getByRole('radio', { name: 'Terang' }).focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.reload()
  await expect(theme.getByRole('radio', { name: 'Gelap' })).toBeChecked()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
})
