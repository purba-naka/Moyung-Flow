import { expect, test, type Page } from '@playwright/test'
import { SIMPLE_SPEC, approveBlocking, jobId, jobWithSpec, runAndWait, saveSpec } from './helpers'

/**
 * Dependency-free accessibility audit of the rendered app in both themes: every control has an
 * accessible name, every form field a label, ids are unique, and visible text meets WCAG AA contrast
 * against its effective background. Automated checks cannot prove WCAG compliance; they catch regressions.
 */

type Finding = { rule: string; detail: string }

async function audit(page: Page): Promise<Finding[]> {
  return page.evaluate(() => {
    const out: { rule: string; detail: string }[] = []
    const visible = (e: Element) => {
      const r = (e as HTMLElement).getBoundingClientRect()
      const s = getComputedStyle(e)
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[aria-hidden="true"],.sr-only')
    }
    const desc = (e: Element) => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''}.${String((e as HTMLElement).className).split(' ').slice(0, 3).join('.')} "${(e.textContent ?? '').trim().slice(0, 40)}"`
    const name = (e: Element) => {
      const lab = e.getAttribute('aria-label') ?? ''
      const by = (e.getAttribute('aria-labelledby') ?? '').split(' ').map((i) => document.getElementById(i)?.textContent ?? '').join(' ')
      const id = (e as HTMLElement).id
      const forLabel = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent ?? '' : ''
      const wrap = e.closest('label')?.textContent ?? ''
      return (lab + by + forLabel + wrap + (e.getAttribute('title') ?? '') + (e.getAttribute('placeholder') && e.tagName !== 'INPUT' ? '' : '') + (['BUTTON', 'A'].includes(e.tagName) || e.getAttribute('role') ? (e.textContent ?? '') : '')).trim()
    }
    for (const e of document.querySelectorAll('button, a[href], [role="button"], [role="tab"], [role="option"], [role="radio"], [role="link"]')) {
      if (visible(e) && !name(e) && !e.querySelector('img[alt]:not([alt=""])')) out.push({ rule: 'control-name', detail: desc(e) })
    }
    for (const e of document.querySelectorAll('input:not([type=hidden]):not([type=file]), select, textarea')) {
      if (visible(e) && !name(e)) out.push({ rule: 'field-label', detail: desc(e) })
    }
    const ids = new Map<string, number>()
    for (const e of document.querySelectorAll('[id]')) ids.set(e.id, (ids.get(e.id) ?? 0) + 1)
    for (const [id, n] of ids) if (n > 1) out.push({ rule: 'duplicate-id', detail: id })

    // Any CSS colour (oklab / color-mix included) -> [r, g, b, a] via a 1x1 canvas.
    const cx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const memo = new Map<string, number[]>()
    const rgb = (c: string) => {
      const hit = memo.get(c)
      if (hit) return hit
      cx.clearRect(0, 0, 1, 1); cx.fillStyle = '#000'; cx.fillStyle = c; cx.fillRect(0, 0, 1, 1)
      const d = cx.getImageData(0, 0, 1, 1).data
      const v = [d[0], d[1], d[2], d[3] / 255]
      memo.set(c, v)
      return v
    }
    const lum = ([r, g, b]: number[]) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
    // Effective background: composite translucent layers (badges, tints) over what lies beneath.
    const bgOf = (e: Element | null): number[] => {
      const layers: number[][] = []
      for (let p = e; p; p = p.parentElement) {
        const c = rgb(getComputedStyle(p).backgroundColor)
        if (c.length >= 3 && (c[3] ?? 1) > 0) { layers.push(c); if ((c[3] ?? 1) >= 0.99) break }
      }
      let base = [255, 255, 255]
      for (const c of layers.reverse()) { const al = c[3] ?? 1; base = base.map((v, i) => c[i] * al + v * (1 - al)) }
      return base
    }
    const seen = new Set<string>()
    for (const e of document.querySelectorAll('body *')) {
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? '').trim().length > 1)
      if (!own || !visible(e) || e.closest('svg,.react-flow__attribution,[disabled],[aria-disabled="true"],::placeholder')) continue
      const s = getComputedStyle(e)
      if (Number(s.opacity) < 1 || e.closest('.st-dim,.e-dim,[style*="opacity"]')) continue
      let dimmed = false
      for (let p: Element | null = e; p; p = p.parentElement) if (Number(getComputedStyle(p).opacity) < 1) { dimmed = true; break }
      if (dimmed) continue
      const fg = rgb(s.color); const bg = bgOf(e)
      if ((fg[3] ?? 1) < 0.95) continue
      const [a, b] = [lum(fg), lum(bg)]
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
      const size = parseFloat(s.fontSize); const bold = Number(s.fontWeight) >= 700
      const need = size >= 24 || (size >= 18.66 && bold) ? 3 : 4.5
      const key = `${s.color}|${bg}|${need}`
      if (ratio < need && !seen.has(key)) { seen.add(key); out.push({ rule: 'contrast', detail: `${ratio.toFixed(2)} < ${need} ${desc(e)} fg=${s.color} bg=rgb(${bg})` }) }
    }
    return out
  })
}

for (const theme of ['light', 'dark'] as const) {
  test(`a11y audit (${theme}): names, labels, ids and contrast on every page`, async ({ page, request }, info) => {
    test.setTimeout(120_000)
    const id = jobId(info)
    await jobWithSpec(request, id)
    await approveBlocking(request, id)
    await runAndWait(request, id)
    // A second project with a changed version waiting: Persetujuan shows the comparison only then.
    const waiting = `${id.slice(0, 60)}-w`
    await jobWithSpec(request, waiting)
    await approveBlocking(request, waiting)
    await saveSpec(request, waiting, { ...SIMPLE_SPEC, checks: {}, steps: [{ id: 'big', node: 'filter', inputs: ['sales'], config: { where: '"Qty" > 2' } }, { id: 'urut', node: 'sort', inputs: ['big'], config: { by: ['Qty'] } }] })
    await page.addInitScript((t) => localStorage.setItem('mf-theme', t), theme)
    const pages = ['/', '/#/settings', ...['flow', 'discovery', 'runs', 'approvals', 'knowledge', 'automation', 'load'].map((t) => `/#/${id}/${t}`), `/#/${waiting}/approvals`]
    const all: string[] = []
    for (const url of pages) {
      await page.goto(url)
      await page.getByRole('status').filter({ hasText: 'Memuat' }).first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(400)
      await expect(page.getByRole('main')).toBeVisible()
      for (const f of await audit(page)) all.push(`${url} [${f.rule}] ${f.detail}`)
      // A page with tabs hides the rest of itself: look at every one.
      const tabs = page.getByRole('main').getByRole('tab')
      for (let i = 1; i < await tabs.count(); i++) {
        await tabs.nth(i).click()
        await page.waitForTimeout(400)
        for (const f of await audit(page)) all.push(`${url} tab ${i + 1} [${f.rule}] ${f.detail}`)
      }
    }
    console.log(all.join('\n'))
    expect(all, all.join('\n')).toEqual([])
  })
}

test('the audit itself detects a nameless button, an unlabeled field and low contrast', async ({ page }) => {
  await page.goto('/#/settings')
  await page.evaluate(() => {
    const d = document.createElement('div')
    d.innerHTML = '<button style="width:20px;height:20px"></button><input id="zz"><p style="color:#aaaaaa;background:#ffffff">teks pucat</p><div style="background:#ffffff"><span style="color:rgb(8,122,80);background:rgba(8,122,80,0.35)">tint</span></div>'
    document.body.prepend(d)
  })
  const found = await audit(page)
  expect(found.some((f) => f.rule === 'contrast' && f.detail.includes('"tint"'))).toBe(true)
  const rules = found.map((f) => f.rule)
  expect(rules).toEqual(expect.arrayContaining(['control-name', 'field-label', 'contrast']))
})
