import { expect, test } from '@playwright/test'
import { SIMPLE_SPEC, approveBlocking, createJob, goJob, jobId, runAndWait, saveSpec, upload } from './helpers'

const WITH_TOTAL = 'Item,Qty\npen,2\nink,3\nTotal,5\n'

test('a run that finished but warns is yellow, and its fix button opens the node in Alur with the change ready', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await upload(request, id, 'sales.csv', WITH_TOTAL, 'sales')
  await saveSpec(request, id, SIMPLE_SPEC)
  await approveBlocking(request, id)
  await runAndWait(request, id)

  await goJob(page, id, 'runs')
  const head = page.getByRole('heading', { level: 1 })
  await expect(head).toContainText('Berhasil · 1 peringatan')
  await expect(head.locator('[data-level]')).toHaveAttribute('data-level', 'warn')

  const warnings = page.getByRole('region', { name: 'Peringatan' })
  await expect(warnings).toContainText('baris total ikut masuk output')
  await expect(warnings.getByText('big_out')).toBeVisible()
  const kpiBox = page.getByText('baris dibaca', { exact: true })
  const [w, k] = [await warnings.boundingBox(), await kpiBox.boundingBox()]
  expect(w!.y).toBeLessThan(k!.y)

  await warnings.getByRole('button', { name: 'Tambah langkah drop_rows (drop_regex)' }).click()
  await expect(page).toHaveURL(new RegExp(`#/${id}/flow$`))
  const card = page.getByRole('region', { name: 'Saran dari peringatan' })
  await expect(card).toBeVisible()
  await expect(card.getByLabel('Perubahan yang diusulkan')).toContainText('"node": "drop_rows"')
  await expect(page.locator('.react-flow__node.selected, .react-flow__node [aria-label*="big_out"]').first()).toBeVisible()

  await card.getByRole('button', { name: 'Tambah langkah drop_rows (drop_regex)' }).click()
  await expect(page.getByText('spec v2')).toBeVisible()
  const spec = JSON.parse((await (await request.get(`http://127.0.0.1:${process.env.MF_E2E_API_PORT ?? 8765}/api/jobs/${id}/spec`)).json()).text)
  expect(spec.steps.map((s: { id: string }) => s.id)).toEqual(['big', 'tanpa_total'])
  expect(spec.steps[1]).toMatchObject({ node: 'drop_rows', inputs: ['big'], config: { column: 'Item' } })
  expect(spec.outputs.big_out.input).toBe('tanpa_total')
  await expect(page.getByRole('region', { name: 'Saran dari peringatan' })).toHaveCount(0)
})
