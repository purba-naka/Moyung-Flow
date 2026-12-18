import { expect, test } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SALES_EXTRA_CSV, approve, getJob, goJob, jobId, jobWithSpec, runAndWait } from './helpers'

test('watch folder: wrong folder errors, scan picks csv, refuses txt, logs drift, stop', async ({ page, request }, info) => {
  const id = jobId(info)
  const dir = mkdtempSync(join(tmpdir(), 'mf-e2e-watch-'))
  try {
    await jobWithSpec(request, id)
    await approve(request, id, 'after_propose_datasets')
    await runAndWait(request, id)
    await goJob(page, id, 'automation')
    await expect(page.getByText('tidak memantau')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Pindai sekarang' })).toBeDisabled()

    await page.getByLabel('Folder dipantau').fill(join(dir, 'tidak-ada'))
    await page.getByLabel('Role file').fill('sales')
    await page.getByRole('button', { name: 'Simpan', exact: true }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'is not a folder' })).toBeVisible()
    expect((await getJob(request, id)).watch).toBeNull()

    await page.getByLabel('Folder dipantau').fill(dir)
    await page.getByRole('button', { name: 'Simpan', exact: true }).click()
    await expect(page.getByText('memantau', { exact: true })).toBeVisible()

    writeFileSync(join(dir, 'nov.csv'), 'Item,Qty\npen,9\nink,4\n')
    writeFileSync(join(dir, 'catatan.txt'), 'bukan tabel')
    await page.getByRole('button', { name: 'Pindai sekarang' }).click()
    const log = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'keterangan' }) })
    const nov = log.getByRole('row').filter({ hasText: 'nov.csv' })
    await expect(nov).toContainText('berhasil')
    await expect(nov).toContainText('eksekusi diminta')
    const txt = log.getByRole('row').filter({ hasText: 'catatan.txt' })
    await expect(txt).toContainText('ditolak')
    await expect(txt).toContainText('Ekstensi tidak diterima')
    let job = await getJob(request, id)
    expect(job.run_requests).toHaveLength(1)
    expect(job.run_requests[0].by).toBe('watch')
    expect(job.runs).toHaveLength(1)

    writeFileSync(join(dir, 'des.csv'), SALES_EXTRA_CSV)
    await page.getByRole('button', { name: 'Pindai sekarang' }).click()
    const des = log.getByRole('row').filter({ hasText: 'des.csv' })
    await expect(des).toContainText('drift')
    await expect(des).toContainText('Bentuk file berubah (drift)')
    await expect(des.getByRole('link', { name: 'Tinjau' })).toBeVisible()
    job = await getJob(request, id)
    expect(job.run_requests).toHaveLength(1)
    expect(job.runs).toHaveLength(1)
    await page.getByRole('button', { name: /^Drift/ }).click()
    await expect(log.getByRole('row').filter({ hasText: 'nov.csv' })).toHaveCount(0)
    await expect(des).toBeVisible()

    await page.getByRole('button', { name: 'Hentikan pantau' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Hentikan' }).click()
    await expect(page.getByText('tidak memantau')).toBeVisible()
    expect((await getJob(request, id)).watch).toBeNull()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
