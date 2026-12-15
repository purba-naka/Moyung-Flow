import { test, type Page } from '@playwright/test'
import { approveBlocking, createJob, jobWithSpec, runAndWait } from './helpers'

// Visual evidence only. Run: SHOTS=before npx playwright test zz-shots
const TAG = process.env.SHOTS
const OUT = `../.ui-design/shots/${TAG}`
const VIEWPORTS = (process.env.SHOT_VP ?? '1440x900,1366x768,1024x768,390x844').split(',')
const THEMES = ['light', 'dark'] as const

test.skip(!TAG, 'set SHOTS=<tag> to capture screenshots')
test.setTimeout(1_800_000)

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready)
  await page.getByRole('status').filter({ hasText: 'Memuat' }).first().waitFor({ state: 'hidden', timeout: 2000 }).catch(() => {})
  await page.waitForTimeout(250)
}

test('capture', async ({ page, request }) => {
  const sfx = Date.now().toString(36)
  const empty = `shot-empty-${sfx}`
  const full = `shot-full-${sfx}`
  const gated = `shot-gated-${sfx}`
  await createJob(request, empty, 'Proyek kosong')
  await jobWithSpec(request, full)
  await approveBlocking(request, full)
  await runAndWait(request, full)
  await jobWithSpec(request, gated)

  const states: [string, string, ((p: Page) => Promise<void>)?][] = [
    ['02-projects', '/#/'],
    ['04-flow-empty', `/#/${empty}/flow`],
    ['05-flow', `/#/${full}/flow`],
    ['06-flow-selected', `/#/${full}/flow`, async (p) => {
      await p.locator('.react-flow__node').first().click({ timeout: 3000 }).catch(() => {})
    }],
    ['09-flow-blocked', `/#/${gated}/flow`],
    ['17-explore', `/#/${full}/discovery`],
    ['19-runs', `/#/${full}/runs`],
    ['22-approvals', `/#/${gated}/approvals`],
    ['24-knowledge', `/#/${full}/knowledge`],
    ['25-automation', `/#/${full}/automation`],
    ['26-load', `/#/${full}/load`],
    ['28-settings', '/#/settings'],
  ]

  for (const vp of VIEWPORTS) {
    const [w, h] = vp.split('x').map(Number)
    await page.setViewportSize({ width: w, height: h })
    for (const theme of THEMES) {
      await page.addInitScript((t) => localStorage.setItem('mf-theme', t), theme)
      for (const [name, url, act] of states) {
        await page.goto('about:blank')
        await page.goto(url)
        await settle(page)
        if (act) { await act(page); await settle(page) }
        await page.screenshot({ path: `${OUT}/${vp}/${theme}/${name}.png` })
      }
    }
  }
})
