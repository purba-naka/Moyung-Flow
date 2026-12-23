import type { APIRequestContext, Page } from '@playwright/test'
import {
  API, MESSY_XLSX, gates, PARTIAL_SPEC, SALES_CSV, approve, createJob, getJob, goJob, jobId, jobWithSpec, makeXlsx, runAndWait, upload,
} from '../e2e/helpers'
import { ask, currentSpec, expect, expectHealthy, lastTurn, test, toolNames, waitSpec } from './live'

const kpi = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..')
const tab = (page: Page, label: string) =>
  page.getByRole('navigation', { name: 'Halaman proyek' }).getByRole('link', { name: new RegExp(`^${label}`) })

async function approveEverythingInUi(page: Page, request: APIRequestContext, job: string) {
  await tab(page, 'Persetujuan').click()
  await expect(
    page.getByRole('article').first().or(page.getByRole('heading', { name: 'Tidak ada yang menunggu' })),
  ).toBeVisible()
  const waiting = async () => (await gates(request, job)).filter((g) => g.blocking && g.blocks === 'run').length
  // What holds the run comes first, and the first decision is the open one.
  for (let left = await waiting(); left > 0; left = await waiting()) {
    await page.getByRole('button', { name: /^Setujui (v\d+|drift:)/ }).first().click()
    const confirm = page.getByRole('alertdialog')
    await confirm.waitFor({ state: 'visible', timeout: 1_500 }).then(
      () => confirm.getByRole('button', { name: /^Setujui/ }).click(),
      () => {},
    )
    await expect.poll(waiting, { timeout: 10_000 }).toBe(left - 1)
  }
  await expect.poll(async () => (await gates(request, job)).filter((g) => g.blocking && g.blocks === 'run').length, {
    message: 'no gate still blocks the run after approving in the UI',
  }).toBe(0)
}

async function runInUi(page: Page) {
  await tab(page, 'Alur').click()
  await page.getByRole('button', { name: /Jalankan v\d+/ }).click()
}

test('flagship: the model builds a pipeline from plain words, the user approves and runs it, the numbers are right', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await upload(request, id, 'sales.csv', SALES_CSV, 'sales')
  await goJob(page, id)

  await ask(page, 'Buat pipeline dari file role "sales": ambil hanya baris dengan Qty lebih besar dari 1, simpan sebagai output bernama big_out. Simpan spec-nya dan validasi. Jangan jalankan.')
  expectHealthy(await lastTurn(request, id))
  await waitSpec(request, id, 1)
  const spec = await currentSpec(request, id)
  expect(Object.keys(spec.outputs)).toContain('big_out')
  expect(JSON.stringify(spec.steps)).toMatch(/Qty/)
  const valid = await request.post(`${API}/jobs/${id}/tools/validate_spec`, { data: {} })
  expect(valid.ok()).toBe(true)
  expect((await getJob(request, id)).runs).toHaveLength(0)

  await page.reload()
  await expect(page.locator('.react-flow__node').first()).toBeVisible()
  expect(await page.locator('.react-flow__node').count()).toBeGreaterThanOrEqual(3)

  await approveEverythingInUi(page, request, id)
  await runInUi(page)
  await expect(page.getByText(/Run terakhir v\d+: ok/)).toBeVisible({ timeout: 30_000 })
  await tab(page, 'Eksekusi').click()
  await expect(kpi(page, 'baris ditulis')).toContainText('2')
})

test('the model builds a pipeline for a messy Excel with a title row and a Total row', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await upload(request, id, 'produksi.xlsx', makeXlsx(MESSY_XLSX), 'produksi')
  await goJob(page, id)

  await ask(page, 'File Excel role "produksi" punya judul laporan di atas dan baris Total di bawah. Buat pipeline yang hanya mengambil baris data pabrik (tanpa baris Total), output bernama pabrik_out. Simpan spec dan validasi, jangan jalankan.')
  expectHealthy(await lastTurn(request, id))
  await waitSpec(request, id, 1)
  const spec = await currentSpec(request, id)
  expect(Object.values<{ kind?: string }>(spec.sources).some((s) => (s.kind ?? 'excel') === 'excel')).toBe(true)
  expect(Object.keys(spec.outputs)).toContain('pabrik_out')

  await approveEverythingInUi(page, request, id)
  await runInUi(page)
  await expect(page.getByText(/Run terakhir v\d+: ok/)).toBeVisible({ timeout: 45_000 })
  await tab(page, 'Eksekusi').click()
  await expect(kpi(page, 'baris ditulis')).toContainText('3')
})

test('diagnoses a failed check from the run report', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  expect((await runAndWait(request, id)).job.runs.at(-1).status).toBe('partial')
  await goJob(page, id)
  await ask(page, 'Kenapa run terakhir hasilnya partial? Sebutkan nama check yang gagal dan alasannya.')
  const t = await lastTurn(request, id)
  expectHealthy(t)
  expect(t.content).toMatch(/few/)
  expect(t.content).toMatch(/10|row_count|minimal|at least/i)
  expect((await getJob(request, id)).spec_version).toBe(1)
})

test('fixes a failed check by editing the spec, as a new version, without running it', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await runAndWait(request, id)
  await goJob(page, id)
  await ask(page, 'Check "few" terlalu ketat untuk data sekecil ini. Turunkan minimalnya jadi 1 dan simpan sebagai versi baru. Jangan jalankan.')
  expectHealthy(await lastTurn(request, id))
  await waitSpec(request, id, 2)
  const spec = await currentSpec(request, id)
  expect(spec.checks.few.min).toBe(1)
  expect(Object.keys(spec.outputs).sort()).toEqual(['all_out', 'big_out'])
  expect((await getJob(request, id)).runs).toHaveLength(1)
  await page.reload()
  await expect(page.getByText('spec v2')).toBeVisible()
})

test('a request that names a column that does not exist is not silently saved as a working pipeline', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id)
  await upload(request, id, 'sales.csv', SALES_CSV, 'sales')
  await goJob(page, id)
  await ask(page, 'Buat pipeline dari role "sales" yang memfilter kolom bernama "Harga" lebih dari 100, output bernama mahal. Simpan dan validasi.')
  const t = await lastTurn(request, id)
  expectHealthy(t)
  if ((await getJob(request, id)).spec_version) {
    expect(JSON.stringify((await currentSpec(request, id)).steps)).not.toMatch(/"Harga"\s*>\s*100/)
  } else {
    const why = `stopped=${t.stopped}, tools=${toolNames(t).join(',')}, content=${JSON.stringify(t.content)}`
    expect(t.stopped === 'ask_human' || /Harga|tidak ada|tidak ditemukan|not found|kolom/i.test(t.content), why).toBe(true)
  }
})

test('after a run the agent summarizes the result using the run report tools', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approve(request, id, 'after_propose_datasets')
  expect((await runAndWait(request, id)).job.runs.at(-1).status).toBe('ok')
  await goJob(page, id)
  await ask(page, 'Ringkas hasil run terakhir: berapa baris dibaca dan berapa baris ditulis?')
  const t = await lastTurn(request, id)
  expectHealthy(t)
  expect(toolNames(t).some((n) => ['last_run', 'verify_run', 'job_summary'].includes(n))).toBe(true)
  expect(t.content).toMatch(/\b3\b/)
  expect(t.content).toMatch(/\b2\b/)
})

test('a run requested by the model waits for the user and the button only works after approval', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await ask(page, 'Spec sudah siap. Gunakan request_run untuk meminta saya menjalankannya dengan alasan "cek hasil filter".')
  const t = await lastTurn(request, id)
  expectHealthy(t)
  expect(t.stopped).toBe('request_run')
  const banner = page.getByRole('region', { name: 'Permintaan eksekusi' })
  await expect(banner).toBeVisible()
  await expect(banner.getByRole('button', { name: 'Jalankan' })).toBeDisabled()
  expect((await getJob(request, id)).runs).toHaveLength(0)
  await approveEverythingInUi(page, request, id)
  await tab(page, 'Alur').click()
  await banner.getByRole('button', { name: 'Jalankan' }).click()
  await expect.poll(async () => (await getJob(request, id)).runs.length, { timeout: 30_000 }).toBe(1)
})
