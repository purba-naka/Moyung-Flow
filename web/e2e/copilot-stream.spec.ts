import { expect, test } from '@playwright/test'
import { goJob, jobId, jobWithSpec } from './helpers'

test('reply text streams in before the turn ends, then the stored message replaces it', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await page.getByRole('button', { name: 'Co-pilot', exact: true }).click()
  const side = page.getByRole('complementary', { name: 'Panel samping' })
  await side.getByLabel('Pesan untuk co-pilot').fill('alirkan jawaban')
  await side.getByRole('button', { name: 'Kirim' }).click()
  const live = side.getByTestId('agent-stream')
  await expect(live).toContainText('Jawaban', { timeout: 10_000 })
  await expect(side.getByTestId('copilot-working')).toBeVisible()
  await expect(side.getByTestId('copilot-working')).toHaveCount(0, { timeout: 15_000 })
  await expect(side.getByText('Jawaban mengalir pelan sekali ke layar.')).toHaveCount(1)
})
