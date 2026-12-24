import { expect, test, type Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  API, LOAD_SPEC, MESSY_XLSX, PARTIAL_SPEC, SALES_CSV, SALES_EXTRA_CSV, SIMPLE_SPEC,
  approve, approveBlocking, collectErrors, createJob, getJob, goJob, jobId, jobWithSpec, makeXlsx,
  node, runAndWait, type Spec, CHECKPOINT_TASK, dock, dockTab, expectRun, openDecision, runHistory, runLine, runSummary, runTable } from './helpers'

/** Each test is one person with one goal, doing it through the screen the way they would.
 * Setup that is not the point of the story (an earlier month's run, say) comes from the API. */

const nav = (page: Page) => page.getByRole('navigation', { name: 'Halaman proyek' })
const side = (page: Page) => page.getByRole('complementary', { name: 'Panel samping' })
const tab = (page: Page, label: string) => nav(page).getByRole('link', { name: new RegExp(`^${label}`) })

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
  await dockTab(page, 'Persetujuan')
  const item = await openDecision(page, CHECKPOINT_TASK[checkpoint] ?? checkpoint)
  await expect(item).toContainText(`v${version}?`)
  await item.getByRole('button', { name: 'Setujui saja' }).click()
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
  })

  await test.step('the table under the title is found without typing anything', async () => {
    await expect(page.getByRole('table', { name: 'Isi produksi.xlsx' })).toContainText('Urea', { timeout: 15_000 })
    await expect(page.getByRole('button', { name: /sepertinya baris total/ })).toBeVisible()
  })

  await test.step('reads the sample and sees the real header, not the title line', async () => {
    for (const h of ['Pabrik', 'Produk', 'Jan', 'Feb']) await expect(page.getByText(h, { exact: true }).first()).toBeVisible()
    await expect(page.getByText('LAPORAN PRODUKSI 2026')).toHaveCount(0)
  })

  await test.step('looks at the dataset proposal for the workbook', async () => {
    await page.getByRole('button', { name: 'Rincian' }).click()
    await expect(page.getByRole('dialog', { name: 'Rincian produksi.xlsx' })).toContainText('Usulan dataset')
    await expect(page.getByRole('alert').filter({ hasText: /./ })).toHaveCount(0)
    await page.keyboard.press('Escape')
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
    await page.getByRole('button', { name: /Jalankan v1/ }).click()
    await expectRun(page, 'v1', 'Berhasil')
    await expect(runSummary(page)).toContainText(/1\s*pemeriksaan lolos/)
  })
  expect(errors).toEqual([])
})

test('Excel analyst: one sheet stays separate from the explicit combined source', async ({ page, request }, info) => {
  const id = jobId(info)
  await createJob(request, id, 'Produksi per lembar')
  await goJob(page, id, 'discovery')
  const book = makeXlsx(`
ws.title = 'Catatan'
ws.append(['Keterangan'])
for name, value in [('Unit A', 40), ('Produksi', 100), ('Unit B', 60)]:
    sheet = wb.create_sheet(name)
    sheet.append(['Periode', 'Produk', 'Ton'])
    for month in ['Jan', 'Feb']:
        sheet.append([month, 'Urea', value])`)
  await uploadViaUi(page, 'buku.xlsx', book, 'rkap', 'application/octet-stream')
  await page.getByRole('combobox', { name: 'Lembar' }).selectOption({ label: 'Produksi' })
  const grid = page.getByRole('table', { name: 'Isi buku.xlsx' })
  await expect(grid.getByRole('cell', { name: '100', exact: true })).toHaveCount(2)
  await expect(grid).not.toContainText('Unit A')
  await tab(page, 'Alur').click()
  const picker = page.getByRole('dialog', { name: 'Tambah sumber' })
  const chooseProduction = async () => {
    await picker.getByRole('button', { name: /buku.xlsx/ }).click()
    await picker.getByLabel('Lembar').selectOption({ label: 'Produksi' })
    await expect(picker.getByRole('button', { name: /Gabungkan 3 lembar/ })).toContainText('Unit B')
  }
  await page.getByRole('button', { name: 'Susun sendiri' }).click()
  await chooseProduction()
  await picker.getByRole('button', { name: /A1:C3/ }).click()
  await expect(node(page, 'src:produksi')).toContainText('2 baris')
  await expect(dock(page)).not.toContainText('source_sheet')
  await page.getByRole('button', { name: 'Sumber', exact: true }).click()
  await chooseProduction()
  await picker.getByRole('button', { name: /Gabungkan 3 lembar/ }).click()
  await expect(node(page, 'src:rkap')).toContainText('6 baris')
  await expect(dock(page)).toContainText('source_sheet')
  await expect(node(page, 'src:produksi')).toContainText('2 baris')
})

test('careful reviewer: failing check holds the output, user relaxes it, re-approves and compares both runs', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id, PARTIAL_SPEC)
  await approve(request, id, 'after_propose_datasets')
  await goJob(page, id)

  await test.step('runs and sees a partial result on the canvas', async () => {
    await page.getByRole('button', { name: /Jalankan v1/ }).click()
    await expectRun(page, 'v1', '1 output dilewati')
    await expect(node(page, 'out:big_out').getByRole('group')).toHaveAttribute('aria-label', /Dilewati/)
    await expect(node(page, 'out:all_out').getByRole('group')).toHaveAttribute('aria-label', /Berhasil/)
  })

  await test.step('finds in the panel which check failed and why', async () => {
    const few = runTable(page).locator('[data-check]').filter({ hasText: 'few' })
    await expect(few).toContainText('gagal')
    await expect(few).toContainText('minimal 10 baris')
    await expect(runSummary(page)).toContainText(/1 dari 2\s*output ditulis/)
  })

  await test.step('lowers the threshold in the JSON editor', async () => {
    await saveSpecViaUi(page, {
      ...PARTIAL_SPEC,
      checks: { few: { kind: 'row_count', table: 'big', min: 1 } },
    }, 2, 'turunkan ambang')
    // The toolbar counts every open decision (same as the Persetujuan list), not only run blockers.
    await expect(page.getByText(/Menunggu \d+ persetujuan/)).toBeVisible()
  })

  await test.step('approves v2 and reruns until everything is written', async () => {
    await dockTab(page, 'Persetujuan')
    await page.getByRole('button', { name: 'Setujui dan jalankan v2' }).click()
    await expectRun(page, 'v2', 'Berhasil')
  })

  await test.step('compares with the earlier run from the history', async () => {
    await expect(runHistory(page).getByRole('listitem')).toHaveCount(2)
    await expect(runSummary(page)).toContainText(/2\s*output ditulis/)
    await runHistory(page).getByRole('button').nth(1).click()
    const now = dock(page).getByRole('list', { name: 'Yang berubah di eksekusi terakhir' })
    await expect(now).toContainText('few sudah lolos')
    await expect(now).toContainText('big_out ditulis')
    await expect(runLine(page, 'big_out')).toContainText('dilewati')
  })
})

test('delegating to the co-pilot: it can ask for a run but the user holds the button', async ({ page, request }, info) => {
  const id = jobId(info)
  await jobWithSpec(request, id)
  await goJob(page, id)

  await test.step('asks the co-pilot to run and gets a request, not a run', async () => {
    await chat(page, 'tolong minta run ya')
    await expect(page.getByRole('navigation', { name: 'Menunggu keputusan' })).toContainText('Jalankan v1', { timeout: 15_000 })
    const ask = await openDecision(page, 'Jalankan v1?')
    await expect(ask).toContainText('Setujui dulu: pipeline')
    await expect(ask.getByRole('button', { name: 'Jalankan v1' })).toBeDisabled()
    expect((await getJob(request, id)).runs).toHaveLength(0)
  })

  await test.step('inspects the trace to see what the agent did', async () => {
    const trace = side(page).getByText(/panggilan tool/).first()
    await trace.click()
    await expect(side(page).getByText(/request_run/).first()).toBeVisible()
  })

  await test.step('approves, comes back, and only then the run button works', async () => {
    await approveInUi(page, 1)
    const ask = page.getByRole('article', { name: 'Jalankan v1?' })
    await expect(ask.getByRole('button', { name: 'Jalankan v1' })).toBeEnabled()
    expect((await getJob(request, id)).runs).toHaveLength(0)
    await ask.getByRole('button', { name: 'Jalankan v1' }).click()
    await expectRun(page, 'v1', 'Berhasil')
    await expect(ask).toHaveCount(0)
  })

  await test.step('asks for a second run and declines it', async () => {
    await chat(page, 'minta run lagi')
    await expect(dock(page).getByRole('tab', { name: /^Persetujuan/ })).toBeVisible({ timeout: 15_000 })
    await dockTab(page, 'Persetujuan')
    const ask = page.getByRole('article', { name: 'Jalankan v1?' })
    await ask.getByRole('button', { name: 'Tolak' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Tolak' }).click()
    await expect(ask).toHaveCount(0)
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
    await page.getByRole('button', { name: 'Tambah istilah' }).click()
    await page.keyboard.type('Qty')
    await page.keyboard.press('Enter')
    await page.keyboard.type('jumlah barang terjual')
    await page.getByRole('button', { name: 'Tambah aturan' }).click()
    await page.keyboard.type('Qty nol berarti retur')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('status').filter({ hasText: 'Tersimpan' })).toBeVisible()
  })

  await test.step('checks what the co-pilot is told', async () => {
    await page.getByText('Lihat teks lengkapnya').click()
    await expect(page.getByRole('complementary', { name: 'Yang diketahui Co-pilot' })).toContainText('Qty nol berarti retur')
  })

  await test.step('lets the co-pilot ask a question and answers it in Persetujuan', async () => {
    await tab(page, 'Alur').click()
    await chat(page, 'tanya satuannya dong')
    await expect(page.getByRole('link', { name: 'Agent menunggu jawaban Anda · Buka Persetujuan' })).toBeVisible({ timeout: 15_000 })
    await dockTab(page, 'Persetujuan')
    await openDecision(page, 'Satuan qty?')
    await page.getByRole('button', { name: 'ton', exact: true }).click()
    await expect(page.getByRole('article', { name: 'Satuan qty?' })).toHaveCount(0)
  })

  await test.step('finds the answer logged read only, and everything survives a reload', async () => {
    await tab(page, 'Pengetahuan').click()
    await expect(page.getByRole('complementary', { name: 'Yang diketahui Co-pilot' })).toContainText('Satuan qty?ton')
    await page.reload()
    await expect(page.getByRole('textbox', { name: 'Aturan 1' })).toHaveValue('Qty nol berarti retur')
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
    await expect(page.getByRole('heading', { name: 'Terima perubahan struktur sumber?' })).toBeVisible()
    await expect(page.getByText('Kolom baru: Extra')).toBeVisible()
    await page.getByRole('button', { name: 'Terima perubahan', exact: true }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Terima perubahan', exact: true }).click()
    await expect(page.getByRole('article', { name: 'Terima perubahan struktur sumber?' })).toHaveCount(0)
  })

  await test.step('runs again and the history now has two runs', async () => {
    await tab(page, 'Alur').click()
    await page.getByRole('button', { name: /Jalankan v1/ }).click()
    await expect.poll(async () => (await getJob(request, id)).runs.length, { timeout: 15_000 }).toBe(2)
    await dockTab(page, 'Eksekusi')
    await expect(runHistory(page).getByRole('listitem')).toHaveCount(2)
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
      await page.getByLabel('Folder', { exact: true }).fill(dir)
      await page.getByRole('button', { name: 'Mulai memantau' }).click()
      await expect(page.getByText('Folder ini dipantau')).toBeVisible()
    })

    await test.step('drops a new file and scans', async () => {
      writeFileSync(join(dir, 'minggu2.csv'), 'Item,Qty\npen,9\nink,4\npad,7\n')
      await page.getByRole('button', { name: 'Periksa sekarang' }).click()
      await expect(page.getByRole('list', { name: 'File yang ditemukan' }).getByRole('listitem').filter({ hasText: 'minggu2.csv' })).toContainText('Pipeline siap dijalankan')
    })

    await test.step('finds the folder request on the canvas and runs it', async () => {
      await tab(page, 'Alur').click()
      const banner = page.getByRole('article', { name: 'Jalankan v1?' })
      await expect(banner).toContainText('Diminta folder pantauan')
      await banner.getByRole('button', { name: 'Jalankan v1' }).click()
      await expect.poll(async () => (await getJob(request, id)).runs.length, { timeout: 15_000 }).toBe(2)
      await expect(banner).toHaveCount(0)
    })

    await test.step('stops watching when done', async () => {
      await tab(page, 'Otomasi').click()
      await page.getByRole('button', { name: 'Berhenti memantau' }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: 'Berhenti memantau' }).click()
      await expect(page.getByRole('button', { name: 'Mulai memantau' })).toBeVisible()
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
    await expectRun(page, 'v1', 'Berhasil')
  })

  await test.step('opens Hasil and is told what is missing before sending', async () => {
    await tab(page, 'Hasil').click()
    await expect(page.getByRole('button', { name: /^all_out/ })).toContainText('Belum dikirim ke T_ALL')
    await page.getByRole('tab', { name: 'Kirim ke database' }).click()
    await expect(page.getByRole('list', { name: 'Yang harus selesai dulu' })).toContainText('belum disetujui')
  })

  await test.step('approves before_load, then plans for Snowflake', async () => {
    await page.getByRole('button', { name: 'Buka Persetujuan' }).click()
    await (await openDecision(page, 'Izinkan pemuatan data')).getByRole('button', { name: 'Setujui v1' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Setujui v1' }).click()
    await tab(page, 'Hasil').click()
    await page.getByRole('tab', { name: 'Kirim ke database' }).click()
    await page.getByLabel('Jenis database').selectOption('snowflake')
    await page.getByLabel('Database', { exact: true }).fill('DB')
    await page.getByLabel('Schema', { exact: true }).fill('S')
    await page.getByLabel('Stage', { exact: true }).fill('@st')
    await page.getByRole('button', { name: 'Buat SQL' }).click()
    await expect(page.getByText(/MERGE INTO "DB"\."S"\."T_ALL"/)).toBeVisible()
  })

  await test.step('records the manual load and sees it in the history', async () => {
    await page.getByRole('button', { name: 'Berhasil', exact: true }).click()
    await page.getByLabel('Baris yang masuk').fill('3')
    await page.getByRole('button', { name: 'Catat hasil' }).click()
    const sent = page.getByRole('list', { name: 'Riwayat pengiriman' }).getByRole('listitem')
    await expect(sent).toContainText('T_ALL')
    await expect(sent).toContainText('Berhasil')
    await expect(sent).toContainText('3 baris')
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
    await expect(page.getByRole('alert').filter({ hasText: 'UTF-8' }).first()).toBeVisible()
    await expect(nav(page)).toBeVisible()
  })

  await test.step('finally uploads the right file and keeps going', async () => {
    await uploadViaUi(page, 'sales.csv', SALES_CSV, 'sales')
    await expect(page.getByRole('heading', { name: 'sales.csv', level: 1 })).toBeVisible()
    await page.getByRole('button', { name: 'Kolom Qty' }).click()
    await expect(page.getByRole('complementary', { name: 'Ringkasan kolom' })).toContainText('Angka')
  })

  await test.step('writes a config typo in the inspector, reads the error, then fixes it', async () => {
    await tab(page, 'Alur').click()
    await page.getByRole('button', { name: 'Edit JSON' }).click()
    const dialog = page.getByRole('dialog', { name: 'Editor JSON spec' })
    await dialog.getByLabel('Spec JSON').fill(JSON.stringify(SIMPLE_SPEC))
    await dialog.getByRole('button', { name: /Simpan sebagai v1/ }).click()
    await expect(page.getByText('spec v1')).toBeVisible()
    await node(page, 'step:big').click()
    await side(page).getByRole('button', { name: 'Tulis rumus' }).click()
    const rule = side(page).getByLabel('Simpan baris kalau')
    await rule.fill('"Qtyy" > 1')
    await expect(side(page).getByRole('status')).toContainText('Kolom Qtyy tidak ada')
    await expect(page.getByRole('button', { name: 'Simpan sebagai v2' })).toBeDisabled()
    await rule.fill('"Qty" > 1')
    await expect(side(page).getByRole('status')).toHaveCount(0)
    await expect(page.getByRole('region', { name: 'Draf' })).toHaveCount(0)
    await expect(page.getByText('spec v1')).toBeVisible()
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
    await expect(page.getByRole('heading', { name: 'a.csv', level: 1 })).toBeVisible()
  })

  await test.step('switches to project B through the list and finds it empty', async () => {
    await page.getByRole('link', { name: 'Proyek', exact: false }).first().click()
    await page.getByRole('row').filter({ hasText: b }).getByRole('link').first().click()
    await expect(page).toHaveURL(new RegExp(`#/${b}/flow$`))
    await tab(page, 'Eksplorasi').click()
    await expect(page.getByText('Unggah file dulu')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'a.csv', level: 1 })).toHaveCount(0)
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
    await expect(page.getByRole('heading', { name: 'a.csv', level: 1 })).toBeVisible()
    await page.goto('/')
    await expect(page.getByRole('row').filter({ hasText: a }).getByText('a.csv')).toBeVisible()
    await expect(page.getByRole('row').filter({ hasText: b }).getByText('a.csv')).toHaveCount(0)
  })

  await test.step('peeks at Pengaturan and sees that models never get the run button', async () => {
    await page.getByRole('link', { name: 'Pengaturan' }).click()
    await expect(page.getByRole('heading', { name: 'Pengaturan', level: 1 })).toBeVisible()
    await expect(page.getByRole('list', { name: 'Hanya Anda yang bisa' }).getByText('Menjalankan pipeline')).toBeVisible()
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
    await expect(page.getByRole('button', { name: 'Jalankan v1', exact: true })).toBeVisible()
    expect((await getJob(request, id)).runs).toHaveLength(0)
  })

  await test.step('after approval R runs it', async () => {
    await approveBlocking(request, id)
    await goJob(page, id)
    await expect(page.getByText('Menunggu 1 persetujuan')).toHaveCount(0)
    await page.locator('body').focus()
    await page.keyboard.press('r')
    await expect.poll(async () => (await getJob(request, id)).runs.length, { timeout: 15_000 }).toBe(1)
    await expectRun(page, 'v1', 'Berhasil')
  })
})
