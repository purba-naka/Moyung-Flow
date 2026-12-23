import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SALES_EXTRA_CSV, approve, getJob, goJob, jobId, jobWithSpec, runAndWait } from './helpers'

const found = (page: Page, file: string) => page.getByRole('list', { name: 'File yang ditemukan' }).getByRole('listitem').filter({ hasText: file })

test('watch folder: a wrong folder is refused, new files tell what happened, and a folder that disappears is noticed', async ({ page, request }, info) => {
  const id = jobId(info)
  const dir = mkdtempSync(join(tmpdir(), 'mf-e2e-watch-'))
  try {
    await jobWithSpec(request, id)
    await approve(request, id, 'after_propose_datasets')
    await runAndWait(request, id)
    await goJob(page, id, 'automation')

    await page.getByLabel('Folder', { exact: true }).fill(join(dir, 'tidak-ada'))
    await expect(page.getByLabel('File baru menggantikan')).toHaveValue('sales')
    await page.getByRole('button', { name: 'Mulai memantau' }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'Folder ini tidak ditemukan' })).toBeVisible()
    expect((await getJob(request, id)).watch).toBeNull()

    await page.getByLabel('Folder', { exact: true }).fill(`"${dir}"`)
    await page.getByRole('button', { name: 'Mulai memantau' }).click()
    const watching = page.getByRole('region', { name: 'Pemantauan folder' })
    await expect(watching).toContainText('Folder ini dipantau')
    await expect(watching).toContainText(dir)

    writeFileSync(join(dir, 'nov.csv'), 'Item,Qty\npen,9\nink,4\n')
    writeFileSync(join(dir, 'catatan.txt'), 'bukan tabel')
    await page.getByRole('button', { name: 'Periksa sekarang' }).click()
    await expect(found(page, 'nov.csv')).toContainText('Susunannya sama dengan file sebelumnya. Pipeline siap dijalankan dengan file ini.')
    await expect(found(page, 'nov.csv').getByRole('link', { name: 'Buka permintaannya' })).toBeVisible()
    await expect(found(page, 'catatan.txt')).toContainText('jenis file ini tidak dipantau')
    await expect(watching).toContainText('sekarang nov.csv')
    let job = await getJob(request, id)
    expect(job.run_requests).toHaveLength(1)
    expect(job.run_requests[0].by).toBe('watch')
    expect(job.runs).toHaveLength(1)

    writeFileSync(join(dir, 'des.csv'), SALES_EXTRA_CSV)
    await page.getByRole('button', { name: 'Periksa sekarang' }).click()
    await expect(found(page, 'des.csv')).toContainText('Susunannya berbeda dari file sebelumnya')
    await expect(found(page, 'des.csv').getByRole('link', { name: 'Tinjau perubahannya' })).toBeVisible()
    await expect(found(page, 'nov.csv')).toContainText('Sudah digantikan file yang lebih baru')
    await expect(found(page, 'nov.csv').getByRole('link')).toHaveCount(0)
    job = await getJob(request, id)
    expect(job.run_requests).toHaveLength(1)
    expect(job.runs).toHaveLength(1)

    rmSync(dir, { recursive: true, force: true })
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Folder tidak ditemukan' })).toBeVisible()

    await page.getByRole('button', { name: 'Berhenti memantau' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Berhenti memantau' }).click()
    await expect(page.getByRole('button', { name: 'Mulai memantau' })).toBeVisible()
    expect((await getJob(request, id)).watch).toBeNull()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
