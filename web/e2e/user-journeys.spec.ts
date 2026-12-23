import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  API, LOAD_SPEC, MESSY_XLSX, PARTIAL_SPEC, SALES_CSV, SALES_EXTRA_CSV, SIMPLE_SPEC,
  approve, approveBlocking, collectErrors, createJob, gates, getJob, goJob, jobId, jobWithSpec, makeXlsx,
  node, openHistory, runAndWait, type Spec, CHECKPOINT_TITLE } from './helpers'

/** Each test is one person with one goal, doing it through the screen the way they would.
 * Setup that is not the point of the story (an earlier month's run, say) comes from the API. */

const nav = (page: Page) => page.getByRole('navigation', { name: 'Halaman proyek' })
const side = (page: Page) => page.getByRole('complementary', { name: 'Panel samping' })
const tab = (page: Page, label: string) => nav(page).getByRole('link', { name: new RegExp(`^${label}`) })
const kpi = (page: Page, label: string) => page.getByText(label, { exact: true }).locator('..')

async function uploadViaUi(page: Page, name: string, content: Buffer | string, role: string, mime = 'text/csv') {
  await page.getByRole('button', { name: 'Unggah' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'Unggah file sumber' })
  await dialog.getByLabel('Role').fill(role)
  await dialog.getByLabel('Tarik file ke sini atau klik untuk memilih').setInputFiles({
    name, mimeType: mime, buffer: typeof content === 'string' ? Buffer.from(content, 'utf-8') : content,
  })
}

async function saveSpecViaUi(page: Page, spec: Spec, version: number, note = 'dari editor') {
  await page.getByRole('button', { name: 'Edit JSON' }).click()
  const dialog = page.getByRole('dialog', { name: 'Editor JSON spec' })
  await dialog.getByLabel('Spec JSON').fill(JSON.stringify(spec, null, 2))
  await dialog.getByLabel('Catatan versi').fill(note)
  await dialog.getByRole('button', { name: new RegExp(`Simpan sebagai v${version}`) }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(`spec v${version}`)).toBeVisible()
}

async function approveInUi(page: Page, version: number, checkpoint = 'after_propose_datasets') {
  await tab(page, 'Persetujuan').click()
  const item = page.getByRole('option').filter({ hasText: CHECKPOINT_TITLE[checkpoint] ?? checkpoint })
  await item.click()
  await page.getByRole('button', { name: `Setujui v${version}` }).click()
  await expect(item).toHaveCount(0)
}

async function chat(page: Page, text: string) {
  const toggle = page.getByRole('button', { name: 'Co-pilot', exact: true })
  if (await toggle.getAttribute('aria-pressed') !== 'true') await toggle.click()
  const box = side(page).getByLabel('Pesan untuk co-pilot')
  await box.fill(text)
  await box.press('Enter')
}

test('Excel analyst: messy workbook with a title row and a Total row is mapped, filtered and run', async ({ page, request }, info) => {
  const id = jobId(info)
  const errors = collectErrors(page)
  await createJob(request, id, 'Produksi 2026')

  await test.step('uploads the workbook and sees it recognised as a sheet with one table', async () => {
    await goJob(page, id, 'discovery')
    await uploadViaUi(page, 'produksi.xlsx', makeXlsx(MESSY_XLSX), 'produksi', 'application/octet-stream')
    await expect(page.getByRole('heading', { name: 'produksi.xlsx', level: 1 })).toBeVisible()
    await expect(page.getByText(/F1\.S1\|Produksi\|A1:D7/)).toBeVisible({ timeout: 15_000 })
  })

  await test.step('enters the region and profiles it', async () => {
    await page.getByLabel('Region untuk Data dan Profil').fill('F1.S1.R1')
    await page.getByRole('tab', { name: 'Profil' }).click()
    await expect(page.getByRole('row').filter({ hasText: 'Pabrik' })).toBeVisible({ timeout: 15_000 })
    await expect(page.getByRole('row').filter({ hasText: 'Jan' })).toBeVisible()
  })

  await test.step('reads the sample and sees the real header, not the title line', async () => {
    await page.getByRole('tab', { name: 'Data', exact: true }).click()
    for (const h of ['Pabrik', 'Produk', 'Jan', 'Feb']) await expect(page.getByText(h, { exact: true }).first()).toBeVisible()
    await expect(page.getByText('LAPORAN PRODUKSI 2026')).toHaveCount(0)
  })

  await test.step('looks at the dataset proposal for the workbook', async () => {
    await page.getByRole('tab', { name: 'Usulan dataset' }).click()
    await expect(page.getByRole('alert').filter({ hasText: /./ })).toHaveCount(0)
  })

  await test.step('writes a spec that drops the Total row', async () => {
    await tab(page, 'Alur').click()
    const res = await request.post(`${API}/jobs/${id}/tools/source_for_region`, { data: { region_id: 'F1.S1.R1', file_role: 'produksi' } })
    const entry = JSON.parse((await res.json()).text)
    const source = entry.file_role ? entry : Object.values(entry)[0]
    await saveSpecViaUi(page, {
      sources: { produksi: source },
      steps: [{ id: 'pabrik', node: 'filter', inputs: ['produksi'], config: { where: '"Pabrik" <> \'Total\'' } }],
      checks: { ada_data: { kind: 'row_count', table: 'pabrik', min: 1 } },
      outputs: { pabrik_out: { input: 'pabrik' } },
    }, 1, 'buang baris Total')
    await expect(node(page, 'src:produksi')).toBeVisible()
  })

  await test.step('approves and runs; the Total row is gone from the output', async () => {
    await approveInUi(page, 1)
    await tab(page, 'Alur').click()
    await page.getByRole('button', { name: /Jalankan v1/ }).click()
    await expect(page.getByText('Eksekusi terakhir v1: Berhasil')).toBeVisible({ timeout: 20_000 })
    await tab(page, 'Eksekusi').click()
    await expect(kpi(page, 'baris ditulis')).toContainText('3')
    await expect(kpi(page, 'pemeriksaan lolos')).toContainText('1 / 1')
  })
  expect(errors).toEqual([])
})

test('careful reviewer: failing check holds the output, user relaxes it, re-approves and compares both runs', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await goJob(page, id)

  await test.step('runs and sees a partial result on the canvas', async () => {
    await page.getByRole('button', { name: /Jalankan v1/ }).click()
    await expect(page.getByText('Eksekusi terakhir v1: 1 output dilewati')).toBeVisible({ timeout: 15_000 })
    await expect(node(page, 'out:big_out').getByRole('group')).toHaveAttribute('aria-label', /Dilewati/)
    await expect(node(page, 'out:all_out').getByRole('group')).toHaveAttribute('aria-label', /Berhasil/)
  })

  await test.step('opens Eksekusi and finds which check failed and why', async () => {
    await tab(page, 'Eksekusi').click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('output dilewati')
    const few = page.getByRole('table', { name: 'Buku besar eksekusi' }).locator('tr[data-check]').filter({ hasText: 'few' })
    await expect(few).toContainText('gagal')
    await expect(few).toContainText('expected at least 10')
    await expect(kpi(page, 'output ditulis')).toContainText('1 / 2')
  })

  await test.step('goes back and lowers the threshold in the JSON editor', async () => {
    await tab(page, 'Alur').click()
    await saveSpecViaUi(page, {
      ...PARTIAL_SPEC,
      checks: { few: { kind: 'row_count', table: 'big', min: 1 } },
    }, 2, 'turunkan ambang')
    // The toolbar counts every open decision (same as the Persetujuan list), not only run blockers.
    await expect(page.getByText(/Menunggu \d+ persetujuan/)).toBeVisible()
  })

  await test.step('approves v2 and reruns until everything is written', async () => {
    await approveInUi(page, 2)
    await tab(page, 'Alur').click()
    await page.getByRole('button', { name: /Jalankan v2/ }).click()
    await expect(page.getByText('Eksekusi terakhir v2: Berhasil')).toBeVisible({ timeout: 15_000 })
  })

  await test.step('compares with the earlier run from the history', async () => {
    await tab(page, 'Eksekusi').click()
    await openHistory(page)
    const history = page.getByRole('navigation', { name: 'Riwayat eksekusi' })
    await expect(history.getByRole('button')).toHaveCount(2)
    await expect(kpi(page, 'output ditulis')).toContainText('2 / 2')
    await history.getByRole('button').nth(1).click()
    await expect(page.getByText('ringkasan eksekusi lama')).toBeVisible()
    await page.getByRole('button', { name: 'Ke eksekusi terakhir' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Eksekusi terakhir')
  })
})

test('delegating to the co-pilot: it can ask for a run but the user holds the button', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)

  await test.step('asks the co-pilot to run and gets a request, not a run', async () => {
    await chat(page, 'tolong minta run ya')
    const banner = page.getByRole('region', { name: 'Permintaan eksekusi' })
    await expect(banner).toBeVisible({ timeout: 15_000 })
    await expect(banner).toContainText('Agent meminta eksekusi v1')
    await expect(banner.getByRole('button', { name: 'Jalankan' })).toHaveCount(0)
    await expect(banner.getByRole('button', { name: /^Setujui dulu/ })).toBeVisible()
    expect((await getJob(request, id)).runs).toHaveLength(0)
  })

  await test.step('inspects the trace to see what the agent did', async () => {
    const trace = side(page).getByText(/panggilan tool/).first()
    await trace.click()
    await expect(side(page).getByText(/request_run/).first()).toBeVisible()
  })

  await test.step('approves, comes back, and only then the run button works', async () => {
    await approveInUi(page, 1)
    await tab(page, 'Alur').click()
    const banner = page.getByRole('region', { name: 'Permintaan eksekusi' })
    await expect(banner.getByRole('button', { name: 'Jalankan' })).toBeEnabled()
    expect((await getJob(request, id)).runs).toHaveLength(0)
    await banner.getByRole('button', { name: 'Jalankan' }).click()
    await expect(page.getByText('Eksekusi terakhir v1: Berhasil')).toBeVisible({ timeout: 15_000 })
    await expect(banner).toHaveCount(0)
  })

  await test.step('asks for a second run and declines it', async () => {
    await chat(page, 'minta run lagi')
    const banner = page.getByRole('region', { name: 'Permintaan eksekusi' })
    await expect(banner).toBeVisible({ timeout: 15_000 })
    await banner.getByRole('button', { name: 'Tolak' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Tolak' }).click()
    await expect(banner).toHaveCount(0)
    expect((await getJob(request, id)).runs).toHaveLength(1)
  })

  await test.step('delegates a mapping job to a sub-agent', async () => {
    await chat(page, 'pakai sub-agent untuk petakan file')
    await expect(side(page).getByText('Sub-agent selesai memetakan file.')).toBeVisible({ timeout: 15_000 })
  })
})

test('teaching the system: business terms, an agent question and the answer end up in Pengetahuan', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id, 'knowledge')

  await test.step('adds a glossary term and a rule', async () => {
    await page.getByRole('button', { name: 'Tambah istilah pertama' }).click()
    await page.getByPlaceholder('istilah', { exact: true }).fill('Qty')
    await page.getByPlaceholder('arti', { exact: true }).fill('jumlah barang terjual')
    await page.getByRole('button', { name: 'Simpan', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'pengetahuan tersimpan' })).toBeVisible()
    await page.getByRole('button', { name: /^Aturan Aturan/ }).click()
    await page.getByRole('button', { name: 'Tambah aturan pertama' }).click()
    await page.getByLabel('aturan 1', { exact: true }).fill('Qty nol berarti retur')
    await page.getByRole('button', { name: 'Simpan', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'pengetahuan tersimpan' })).toBeVisible()
  })

  await test.step('checks what the agent would find for a query', async () => {
    await page.getByRole('button', { name: /^Istilah bisnis/ }).click()
    await page.getByLabel('Kueri').fill('qty')
    await page.getByRole('button', { name: 'Cari', exact: true }).click()
    await expect(page.getByText(/hasil diterima agent/)).toBeVisible()
  })

  await test.step('lets the co-pilot ask a question and answers it in Persetujuan', async () => {
    await tab(page, 'Alur').click()
    await chat(page, 'tanya satuannya dong')
    await expect(page.getByRole('link', { name: 'Agent menunggu jawaban Anda · Buka Persetujuan' })).toBeVisible({ timeout: 15_000 })
    await tab(page, 'Persetujuan').click()
    await page.getByRole('option').filter({ hasText: 'Satuan qty?' }).click()
    await page.getByRole('button', { name: 'ton', exact: true }).click()
    await expect(page.getByRole('option').filter({ hasText: 'Satuan qty?' })).toHaveCount(0)
  })

  await test.step('finds the answer logged read only, and everything survives a reload', async () => {
    await tab(page, 'Pengetahuan').click()
    await page.getByRole('button', { name: /Jawaban Anda/ }).click()
    await expect(page.getByRole('row').filter({ hasText: 'Satuan qty?' })).toContainText('ton')
    await page.reload()
    await page.getByRole('button', { name: /^Aturan Aturan.*1 entri/ }).click()
    await expect(page.getByLabel('aturan 1', { exact: true })).toHaveValue('Qty nol berarti retur')
  })
})

test('monthly routine: next month arrives with a new column, user reviews the drift and reruns', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await approve(request, id, 'after_propose_datasets')
  expect((await runAndWait(request, id)).job.runs.at(-1).status).toBe('ok')
  await goJob(page, id, 'discovery')

  await test.step('uploads the new month under the same role', async () => {
    await uploadViaUi(page, 'sales_nov.csv', SALES_EXTRA_CSV, 'sales')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('button', { name: /sales_nov\.csv/ })).toBeVisible()
  })

  await test.step('sees that the project now waits on a drift decision', async () => {
    await tab(page, 'Alur').click()
    await expect(page.getByText('Menunggu 1 persetujuan')).toBeVisible()
    await page.getByRole('button', { name: /Jalankan v1/ }).click()
    await expect(page).toHaveURL(new RegExp(`#/${id}/approvals$`))
    expect((await getJob(request, id)).runs).toHaveLength(1)
  })

  await test.step('reads the column diff and approves it', async () => {
    const drift = (await gates(request, id)).find((g) => g.checkpoint === 'on_rebind_drift')!
    await page.getByRole('option').filter({ hasText: 'Perubahan struktur sumber' }).click()
    await expect(page.getByRole('heading', { name: 'Perubahan struktur sumber' })).toBeVisible()
    await expect(page.getByText('columns added: Extra', { exact: false }).first()).toBeVisible()
    await page.getByRole('button', { name: `Setujui ${drift.ref}` }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: `Setujui ${drift.ref}` }).click()
    await expect(page.getByRole('option').filter({ hasText: 'Perubahan struktur sumber' })).toHaveCount(0)
  })

  await test.step('runs again and the history now has two runs', async () => {
    await tab(page, 'Alur').click()
    await page.getByRole('button', { name: /Jalankan v1/ }).click()
    await expect.poll(async () => (await getJob(request, id)).runs.length, { timeout: 15_000 }).toBe(2)
    await tab(page, 'Eksekusi').click()
    await openHistory(page)
    await expect(page.getByRole('navigation', { name: 'Riwayat eksekusi' }).getByRole('button')).toHaveCount(2)
  })
})

test('hands-off operator: sets a watch folder, drops a file, and runs what the folder asked for', async ({ page, request }, info) => {
  const id = jobId(info)
  const dir = mkdtempSync(join(tmpdir(), 'mf-e2e-journey-'))
  try {
    await jobWithSpec(request, id)
    await approve(request, id, 'after_propose_datasets')
    await runAndWait(request, id)
    await goJob(page, id, 'automation')

    await test.step('points the app at a folder', async () => {
      await page.getByLabel('Folder dipantau').fill(dir)
      await page.getByLabel('Role file').fill('sales')
      await page.getByRole('button', { name: 'Simpan', exact: true }).click()
      await expect(page.getByText('memantau', { exact: true })).toBeVisible()
    })

    await test.step('drops a new file and scans', async () => {
      writeFileSync(join(dir, 'minggu2.csv'), 'Item,Qty\npen,9\nink,4\npad,7\n')
      await page.getByRole('button', { name: 'Pindai sekarang' }).click()
      const log = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'keterangan' }) })
      await expect(log.getByRole('row').filter({ hasText: 'minggu2.csv' })).toContainText('eksekusi diminta')
    })

    await test.step('finds the folder request on the canvas and runs it', async () => {
      await tab(page, 'Alur').click()
      const banner = page.getByRole('region', { name: 'Permintaan eksekusi' })
      await expect(banner).toContainText('Folder pantauan meminta eksekusi')
      await banner.getByRole('button', { name: 'Jalankan' }).click()
      await expect.poll(async () => (await getJob(request, id)).runs.length, { timeout: 15_000 }).toBe(2)
      await expect(banner).toHaveCount(0)
    })

    await test.step('stops watching when done', async () => {
      await tab(page, 'Otomasi').click()
      await page.getByRole('button', { name: 'Hentikan pantau' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Hentikan' }).click()
      await expect(page.getByText('tidak memantau')).toBeVisible()
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('data engineer: output with a load target is approved, planned as SQL and recorded', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, LOAD_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await goJob(page, id)

  await test.step('runs the pipeline from the canvas', async () => {
    await page.getByRole('button', { name: /Jalankan v1/ }).click()
    await expect(page.getByText('Eksekusi terakhir v1: Berhasil')).toBeVisible({ timeout: 15_000 })
  })

  await test.step('opens Muat & ML and is told what is missing before planning', async () => {
    await tab(page, 'Muat').click()
    await expect(page.getByLabel('Output', { exact: true })).toContainText('all_out -> T_ALL (merge)')
    await expect(page.getByRole('button', { name: 'Buat rencana' })).toBeDisabled()
  })

  await test.step('approves before_load, then plans for Snowflake', async () => {
    await page.getByText('before_load', { exact: true }).locator('xpath=ancestor::div[3]').getByRole('link', { name: 'Setujui' }).click()
    await page.getByRole('option').filter({ hasText: 'Persetujuan pemuatan data' }).click()
    await page.getByRole('button', { name: 'Setujui v1' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Setujui v1' }).click()
    await tab(page, 'Muat').click()
    await page.getByLabel('Database').fill('DB')
    await page.getByLabel('Schema', { exact: true }).fill('S')
    await page.getByLabel('Stage').fill('@st')
    await page.getByRole('button', { name: 'Buat rencana' }).click()
    await expect(page.getByText(/MERGE INTO "DB"\."S"\."T_ALL"/)).toBeVisible()
  })

  await test.step('records the manual load and sees it in the history', async () => {
    await page.getByLabel('Jumlah baris').fill('3')
    await page.getByRole('button', { name: 'Catat' }).click()
    const row = page.getByRole('row').filter({ hasText: 'T_ALL' })
    await expect(row).toContainText('Berhasil')
    await expect(row).toContainText('3')
  })
})

test('clumsy newcomer: wrong file types, a bad project name and a typo, and still recovers', async ({ page, request }, info) => {
  const id = jobId(info)
  await page.goto('/')

  await test.step('picks a bad project id and reads the error', async () => {
    await page.getByRole('button', { name: /^(Proyek baru|Buat proyek)$/ }).first().click()
    await page.getByLabel('ID').fill('nama proyek salah!')
    await page.getByRole('button', { name: 'Buat proyek' }).click()
    await expect(page.getByText('Hanya huruf kecil, angka, dan tanda hubung (-)')).toBeVisible()
    await page.getByLabel('ID').fill(id)
    await page.getByRole('button', { name: 'Buat proyek' }).click()
    await expect(page).toHaveURL(new RegExp(`#/${id}/flow$`))
  })

  await test.step('uploads a text note by mistake and is refused', async () => {
    await tab(page, 'Eksplorasi').click()
    await uploadViaUi(page, 'catatan.txt', 'bukan tabel\n', 'catatan', 'text/plain')
    await expect(page.getByRole('alert').filter({ hasText: /\.txt|ekstensi|extension/i })).toBeVisible({ timeout: 5_000 })
    await page.keyboard.press('Escape')
    expect((await getJob(request, id)).files).toHaveLength(0)
  })

  await test.step('uploads a Latin-1 csv and gets a readable message instead of a crash', async () => {
    await uploadViaUi(page, 'latin.csv', Buffer.from('Item,Qty\ncaf\xe9,2\n', 'latin1'), 'latin')
    await page.getByRole('button', { name: /latin\.csv/ }).click()
    await expect(page.getByRole('alert').filter({ hasText: 'UTF-8' }).first()).toBeVisible()
    await expect(nav(page)).toBeVisible()
  })

  await test.step('finally uploads the right file and keeps going', async () => {
    await uploadViaUi(page, 'sales.csv', SALES_CSV, 'sales')
    await page.getByRole('button', { name: /sales\.csv/ }).click()
    await expect(page.getByRole('heading', { name: 'sales.csv', level: 1 })).toBeVisible()
    await page.getByRole('tab', { name: 'Profil' }).click()
    await expect(page.getByRole('row').filter({ hasText: 'Qty' }).getByText('BIGINT')).toBeVisible()
  })

  await test.step('writes a config typo in the inspector, reads the error, then fixes it', async () => {
    await tab(page, 'Alur').click()
    await page.getByRole('button', { name: 'Edit JSON' }).click()
    const dialog = page.getByRole('dialog', { name: 'Editor JSON spec' })
    await dialog.getByLabel('Spec JSON').fill(JSON.stringify(SIMPLE_SPEC))
    await dialog.getByRole('button', { name: /Simpan sebagai v1/ }).click()
    await expect(page.getByText('spec v1')).toBeVisible()
    await node(page, 'step:big').click()
    await side(page).getByLabel(/^where/).fill('"Qtyy" > 1')
    await side(page).getByRole('button', { name: 'Simpan versi baru' }).click()
    await expect(side(page).getByRole('alert')).toContainText('Qtyy')
    await expect(page.getByText('spec v1')).toBeVisible()
    await side(page).getByLabel(/^where/).fill('"Qty" > 1')
    await expect(side(page).getByRole('button', { name: 'Simpan versi baru' })).toBeDisabled()
  })
})

test('juggling projects: two projects stay separate, links survive reload and back button', async ({ page, request }, info) => {
  const a = `${jobId(info)}-a`
  const b = `${jobId(info)}-b`
  await createJob(request, a, 'Proyek A')
  await createJob(request, b, 'Proyek B')

  await test.step('works in project A', async () => {
    await goJob(page, a, 'discovery')
    await uploadViaUi(page, 'a.csv', SALES_CSV, 'sales')
    await expect(page.getByRole('button', { name: /a\.csv/ })).toBeVisible()
  })

  await test.step('switches to project B through the list and finds it empty', async () => {
    await page.getByRole('link', { name: 'Proyek', exact: false }).first().click()
    await page.getByRole('row').filter({ hasText: b }).getByRole('link').first().click()
    await expect(page).toHaveURL(new RegExp(`#/${b}/flow$`))
    await tab(page, 'Eksplorasi').click()
    await expect(page.getByText('Unggah file dulu')).toBeVisible()
    await expect(page.getByRole('button', { name: /a\.csv/ })).toHaveCount(0)
  })

  await test.step('back button returns to the previous page', async () => {
    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`#/${b}/flow$`))
    await page.goBack()
    await expect(page.getByRole('heading', { name: 'Proyek', level: 1 })).toBeVisible()
  })

  await test.step('reloading A keeps the tab, the file and the list row', async () => {
    await goJob(page, a, 'discovery')
    await page.reload()
    await expect(page).toHaveURL(new RegExp(`#/${a}/discovery$`))
    await expect(page.getByRole('button', { name: /a\.csv/ })).toBeVisible()
    await page.goto('/')
    await expect(page.getByRole('row').filter({ hasText: a }).getByText('F1 a.csv')).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: b }).getByText('F1 a.csv')).toHaveCount(0)
  })

  await test.step('peeks at Pengaturan and sees that models never get the run button', async () => {
    await page.getByRole('link', { name: 'Pengaturan' }).click()
    await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
    await expect(page.getByText('Agent hanya bisa meminta eksekusi (request_run); Anda yang menekan Jalankan dan Setujui.')).toBeVisible()
    expect(await page.locator('body').innerText()).not.toContain('sk-')
  })
})

test('keyboard user: validates and tries to run with shortcuts, never touching the mouse for navigation', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)
  await expect(page.getByText('spec v1')).toBeVisible()
  await page.locator('body').focus()

  await test.step('V validates the spec', async () => {
    await expect(page.getByRole('button', { name: /Validasi/ })).toBeEnabled()
    await page.keyboard.press('v')
    await expect(page.getByText('Validasi lolos', { exact: true })).toBeVisible()
  })

  await test.step('R before approval does not run anything', async () => {
    await page.keyboard.press('r')
    await expect(page.getByRole('button', { name: 'Jalankan v1' })).toBeVisible()
    expect((await getJob(request, id)).runs).toHaveLength(0)
  })

  await test.step('after approval R runs it', async () => {
    await approveBlocking(request, id)
    await goJob(page, id)
    await expect(page.getByText('Menunggu 1 persetujuan')).toHaveCount(0)
    await page.locator('body').focus()
    await page.keyboard.press('r')
    await expect.poll(async () => (await getJob(request, id)).runs.length, { timeout: 15_000 }).toBe(1)
    await expect(page.getByText('Eksekusi terakhir v1: Berhasil')).toBeVisible({ timeout: 10_000 })
  })
})
