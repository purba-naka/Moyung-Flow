import { expect, test } from '@playwright/test'

test('app loads Projects against the e2e backend', async ({ page, request }) => {
  const h = await request.get('http://127.0.0.1:8765/api/health')
  expect((await h.json()).ok).toBe(true)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Proyek', level: 1 })).toBeVisible()
})
