import { expect, test, type Page } from '@playwright/test'
import {
  API, SALES_EXTRA_CSV, SIMPLE_SPEC, approve, approveBlocking, gates, getJob, goJob, jobId, jobWithSpec, runAndWait, openDecision, saveSpec, upload, CHECKPOINT_TASK } from './helpers'

async function sendChat(page: Page, text: string) {
  await page.getByRole('button', { name: 'Co-pilot', exact: true }).click()
  const box = page.getByLabel('Pesan untuk co-pilot')
  await box.fill(text)
  await box.press('Enter')
}

test('run is refused before approvals and the reason is shown', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  const { ran, job } = await runAndWait(request, id)
  expect(ran).toBe(false)
  expect(job.last_run_error.text).toContain('after_propose_datasets')
  await goJob(page, id)
  await page.getByRole('button', { name: /Eksekusi terakhir ditolak moyung/ }).click()
  const callout = page.getByRole('alert').filter({ hasText: 'Eksekusi terakhir ditolak moyung' })
  await expect(callout).toBeVisible()
  await expect(callout).toContainText("after_propose_datasets needs a person's approval")
  await callout.getByRole('link', { name: 'Buka Persetujuan' }).click()
  await expect(page).toHaveURL(new RegExp(`#/${id}/approvals$`))
})

test('approvals list shows each blocking gate with its ref and approving unblocks the run', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id, 'approvals')
  const blocking = (await gates(request, id)).filter((g) => g.blocking)
  expect(blocking.length).toBeGreaterThan(0)
  await expect(page.getByRole('article')).toHaveCount(blocking.length)
  for (const g of blocking) {
    await expect(await openDecision(page, CHECKPOINT_TASK[g.checkpoint])).toContainText('Menahan eksekusi · Belum disetujui.')
  }
  await expect(page.getByRole('region', { name: 'Isi v1' }).getByRole('list', { name: 'Perubahan' })).toContainText('big')
  await page.getByRole('button', { name: 'Setujui v1' }).click()
  await expect(page.getByRole('heading', { name: 'Tidak ada yang menunggu' })).toBeVisible()
  await expect(page.getByRole('table', { name: 'Keputusan sebelumnya' })).toContainText('Persetujuan dataset')
  expect((await gates(request, id)).filter((g) => g.blocking)).toHaveLength(0)
  const { ran, job } = await runAndWait(request, id)
  expect(ran).toBe(true)
  expect(job.runs.at(-1).status).toBe('ok')
})

test('a new version shows what changed since the approved one, also on a phone', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approveBlocking(request, id)
  await saveSpec(request, id, {
    ...SIMPLE_SPEC, checks: {},
    steps: [{ id: 'big', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 2' } }, { id: 'urut', node: 'sort', inputs: ['big'], config: { by: ['Qty'] } }],
  })
  await page.setViewportSize({ width: 360, height: 740 })
  await goJob(page, id, 'approvals')
  const changes = page.getByRole('region', { name: 'Yang berubah sejak v1' })
  await expect(changes.getByRole('list', { name: 'Perubahan' })).toContainText('Qty > 1')
  await expect(changes.getByRole('list', { name: 'Perubahan' })).toContainText('Qty > 2')
  await expect(changes.getByRole('list', { name: 'Perubahan' })).toContainText('urut')
  await expect(changes.getByRole('list', { name: 'Perubahan' })).toContainText('dihapus')
  await expect(changes.getByRole('group', { name: 'Letak perubahan di alur' }).getByTitle('qty_ok')).toBeAttached()
  await expect(page.getByRole('button', { name: 'Setujui v2' })).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
})

test('a wide monitor puts the flow and past decisions beside the changes, and nothing is cut off', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approveBlocking(request, id)
  await saveSpec(request, id, {
    ...SIMPLE_SPEC,
    steps: [...(SIMPLE_SPEC.steps as object[]), { id: 'urut_jumlah_terbesar', node: 'sort', inputs: ['big'], config: { by: ['Qty'] } }],
    outputs: { big_out: { input: 'big' }, rekap_penjualan_unit_item: { input: 'urut_jumlah_terbesar' } },
  })
  await page.setViewportSize({ width: 2560, height: 1300 })
  await goJob(page, id, 'approvals')
  const steps = page.getByRole('list', { name: 'Perubahan' })
  const flow = page.getByRole('group', { name: 'Letak perubahan di alur' })
  await expect(flow).toBeVisible()
  const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!
  const beside = async () => (await box(flow)).x > (await box(steps)).x + (await box(steps)).width
  expect(await beside()).toBe(true)
  const past = await box(page.getByRole('table', { name: 'Keputusan sebelumnya' }))
  const decision = await box(page.getByRole('article'))
  expect(past.x).toBeGreaterThan(decision.x + decision.width)
  expect(2560 - (past.x + past.width)).toBeLessThan(260)
  const cut = () => flow.evaluate((e) => e.scrollWidth > e.clientWidth || [...e.querySelectorAll('.truncate, .line-clamp-2')].some((t) => t.scrollWidth > t.clientWidth || t.scrollHeight > t.clientHeight + 1))
  expect(await cut()).toBe(false)

  // Smaller monitors and laptops: the flow goes below the changes, past decisions stay on the right down to 1366px.
  for (const [width, height] of [[1920, 1000], [1536, 730], [1366, 768], [1280, 720]]) {
    await page.setViewportSize({ width, height })
    await expect.poll(beside, `${width}`).toBe(false)
    await expect.poll(cut, `${width}`).toBe(false)
    const right = await box(page.getByRole('table', { name: 'Keputusan sebelumnya' }))
    const left = await box(page.getByRole('article'))
    if (width > 1280) expect(right.x, `${width}`).toBeGreaterThan(left.x + left.width)
    else expect(right.y, `${width}`).toBeGreaterThan(left.y + left.height)
    expect(width - (right.x + right.width), `${width}`).toBeLessThan(60)
  }
})

test('one decision is open at a time, and a fix request reaches the co-pilot without approving', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await sendChat(page, 'tolong tanya satuan')
  await expect(page.getByRole('link', { name: 'Agent menunggu jawaban Anda · Buka Persetujuan' })).toBeVisible({ timeout: 15_000 })
  await goJob(page, id, 'approvals')
  await expect(page.getByRole('button', { name: 'Setujui v1', exact: true })).toBeVisible()
  await openDecision(page, 'Satuan qty?')
  await expect(page.getByRole('button', { name: 'Setujui v1', exact: true })).toBeHidden()
  await page.getByRole('button', { name: 'kg', exact: true }).click()
  await expect(page.getByRole('article')).toHaveCount(1)
  await expect(page.getByRole('button', { name: /^Setujui dataset v1/ })).toBeFocused()

  await page.getByRole('button', { name: 'Minta perbaikan' }).click()
  await page.getByLabel('Apa yang perlu diperbaiki?').fill('ambangnya terlalu rendah')
  await page.getByRole('button', { name: 'Lanjut ke Co-pilot' }).click()
  await expect(page).toHaveURL(new RegExp(`#/${id}/flow$`))
  await expect(page.getByLabel('Pesan untuk co-pilot')).toHaveValue(/Versi v1 belum saya setujui.*ambangnya terlalu rendah/s)
  expect((await gates(request, id)).filter((g) => g.blocking)).toHaveLength(1)
})

test('drift on rebind is gated with column diff until approved', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approve(request, id, 'after_propose_datasets')
  expect((await runAndWait(request, id)).job.runs.at(-1).status).toBe('ok')
  await upload(request, id, 'sales_nov.csv', SALES_EXTRA_CSV, 'sales')
  const drift = (await gates(request, id)).find((g) => g.checkpoint === 'on_rebind_drift')
  expect(drift?.blocking).toBe(true)
  expect(drift?.ref).toMatch(/^drift:/)

  const refused = await runAndWait(request, id)
  expect(refused.ran).toBe(false)
  expect(refused.job.last_run_error.text).toContain('drifted')

  await goJob(page, id, 'approvals')
  const item = await openDecision(page, 'Terima perubahan struktur sumber?')
  await expect(item).toContainText('Menahan eksekusi')
  await expect(page.getByText('columns added: Extra', { exact: false }).first()).toBeVisible()
  await page.getByRole('button', { name: `Setujui ${drift!.ref}` }).click()
  const confirmDlg = page.getByRole('alertdialog')
  await expect(confirmDlg).toContainText(`Setujui perubahan struktur sumber untuk ${drift!.ref}?`)
  await confirmDlg.getByRole('button', { name: `Setujui ${drift!.ref}` }).click()
  await expect(item).toHaveCount(0)
  const after = await runAndWait(request, id)
  expect(after.ran).toBe(true)
})

test('ask_human question is answered in Approvals and lands in qa_log', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await sendChat(page, 'tolong tanya satuan')
  await expect(page.getByRole('link', { name: 'Agent menunggu jawaban Anda · Buka Persetujuan' })).toBeVisible({ timeout: 15_000 })
  await page.getByRole('link', { name: 'Agent menunggu jawaban Anda · Buka Persetujuan' }).click()
  const item = await openDecision(page, 'Satuan qty?')
  await expect(item).toContainText('Pertanyaan dari agent')
  await expect(page.getByRole('button', { name: 'ton', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'kg', exact: true }).click()
  await expect(item).toHaveCount(0)
  expect((await getJob(request, id)).pending).toHaveLength(0)
  await page.getByRole('link', { name: 'Pengetahuan' }).click()
  await page.getByRole('button', { name: /Jawaban Anda/ }).click()
  const row = page.getByRole('row').filter({ hasText: 'Satuan qty?' })
  await expect(row).toContainText('kg')
  await expect(page.getByText('Hanya dibaca. Dicatat oleh library.')).toBeVisible()
})

test('agent run request shows a banner and runs nothing until the user clicks Jalankan', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approve(request, id, 'after_propose_datasets')
  await goJob(page, id)
  await sendChat(page, 'minta run dong')
  const banner = page.getByRole('region', { name: 'Permintaan eksekusi' })
  await expect(banner).toBeVisible({ timeout: 15_000 })
  await expect(banner).toContainText('Agent meminta eksekusi v1')
  await expect(banner).toContainText('cek hasil filter')
  const before = await getJob(request, id)
  expect(before.runs).toHaveLength(0)
  expect(before.run_requests).toHaveLength(1)
  await banner.getByRole('button', { name: 'Jalankan' }).click()
  await expect.poll(async () => (await getJob(request, id)).runs.length, { timeout: 15_000 }).toBe(1)
})

test('declining a run request removes it', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await sendChat(page, 'minta run')
  const banner = page.getByRole('region', { name: 'Permintaan eksekusi' })
  await expect(banner).toBeVisible({ timeout: 15_000 })
  await expect(banner).toContainText('Setujui dulu: Persetujuan dataset')
  await expect(banner.getByRole('button', { name: 'Jalankan' })).toHaveCount(0)
  await banner.getByRole('button', { name: 'Tolak' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Tolak' }).click()
  await expect(banner).toHaveCount(0)
  const job = await getJob(request, id)
  expect(job.run_requests).toHaveLength(0)
  expect(job.runs).toHaveLength(0)
  expect((await request.get(`${API}/jobs/${id}/runs/last`)).ok()).toBe(true)
})
