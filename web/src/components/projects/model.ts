import type { JobListItem } from '@/api'

export type Tone = 'ok' | 'warning' | 'error' | 'running' | 'idle'

export function jobTone(j: JobListItem, running: boolean): Tone {
  if (j.error || j.last_run?.status === 'failed') return 'error'
  if (running) return 'running'
  if (j.decisions) return 'warning'
  return j.last_run ? 'ok' : 'idle'
}

/** One accent for healthy/running, amber for decisions, red for failures, grey for idle. */
export const TONE_VAR: Record<Tone, string> = {
  ok: 'var(--dash-accent)', running: 'var(--dash-accent)', warning: 'var(--dash-warning)', error: 'var(--dash-danger)', idle: 'var(--dash-idle)',
}

export const TONE_LABEL: Record<Tone, string> = {
  ok: 'Sehat', running: 'Berjalan', warning: 'Perlu keputusan', error: 'Gagal', idle: 'Belum run',
}

export const TONES: Tone[] = ['ok', 'running', 'warning', 'error', 'idle']

/** Short status for a pin / pill: "2 keputusan", "run gagal", "sehat"... */
export function toneText(j: JobListItem, tone: Tone) {
  if (j.error) return 'gagal dimuat'
  if (tone === 'error') return 'run gagal'
  if (tone === 'warning') return `${j.decisions} keputusan`
  if (tone === 'running') return 'berjalan'
  if (tone === 'ok') return 'sehat'
  return 'belum dijalankan'
}

/** A project's lifecycle: source files, a spec, a run, no open decision. */
export function lifecycle(j: JobListItem) {
  return [
    { label: 'File sumber', done: (j.files?.length ?? 0) > 0 },
    { label: 'Spec', done: !!j.spec_version },
    { label: 'Run', done: !!j.last_run },
    { label: 'Keputusan', done: !j.decisions },
  ]
}

function hash(s: string) {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return ((h >>> 0) % 1000) / 1000
}

const DEG = Math.PI / 180
/** Sectors around the hub that pins may use (y grows downwards). The right one is left for the
 * hub's stat list, the top-left one for the page title. */
const SECTORS: [number, number][] = [[52, 196], [256, 312]]

export type PinPos = { x: number; y: number; flip: boolean }

/** Organic but deterministic pin positions (px) in a w×h stage around its centre. */
export function placePins(ids: string[], w: number, h: number): PinPos[] {
  const n = ids.length
  if (!n) return []
  const compact = w < 560
  const sectors: [number, number][] = compact ? [[215, 325], [35, 145]] : SECTORS
  const total = sectors.reduce((s, [a, b]) => s + b - a, 0)
  const cx = w / 2
  const cy = h / 2
  const rx = compact ? w / 2 - 24 : Math.max(w / 2 - 190, 90)
  const ry = compact ? h / 2 - 14 : Math.max(h / 2 - 28, 60)
  return ids.map((id, i) => {
    const jit = hash(id)
    let t = ((i + 0.5) / n) * total + (jit - 0.5) * (total / n) * 0.5
    let ang = sectors[0][0]
    for (const [a, b] of sectors) {
      if (t <= b - a) { ang = a + t; break }
      t -= b - a
    }
    const r = compact ? 0.92 + (jit - 0.5) * 0.1 : (n <= 3 ? 0.78 : i % 2 ? 0.92 : 0.6) + (jit - 0.5) * 0.16
    const x = cx + Math.cos(ang * DEG) * rx * r
    const y = cy + Math.sin(ang * DEG) * ry * r
    return { x, y, flip: compact ? x > w - 140 : x < cx - 20 }
  })
}

/** Quadratic curve from a pin into the hub, bowed sideways for an organic feel. */
export function edgePath(x: number, y: number, cx: number, cy: number) {
  const mx = (x + cx) / 2
  const my = (y + cy) / 2
  const dx = cx - x
  const dy = cy - y
  return `M${x.toFixed(1)} ${y.toFixed(1)} Q${(mx - dy * 0.18).toFixed(1)} ${(my + dx * 0.18).toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)}`
}

/** Wobbly closed rings for the topographic backdrop (viewBox 1000×620). */
export function contours() {
  const centers = [{ x: 430, y: 300, k: 9, base: 40, step: 34 }, { x: 900, y: 80, k: 4, base: 30, step: 40 }, { x: 90, y: 560, k: 4, base: 26, step: 36 }]
  const out: string[] = []
  for (const c of centers) {
    for (let k = 0; k < c.k; k++) {
      const r = c.base + k * c.step
      const pts: string[] = []
      for (let s = 0; s <= 96; s++) {
        const th = (s / 96) * Math.PI * 2
        const f = 1 + 0.13 * Math.sin(3 * th + k * 0.5) + 0.07 * Math.sin(5 * th + 1.3 + k * 0.2) + 0.04 * Math.sin(8 * th + k)
        pts.push(`${(c.x + Math.cos(th) * r * f * 1.25).toFixed(1)} ${(c.y + Math.sin(th) * r * f * 0.8).toFixed(1)}`)
      }
      out.push(`M${pts.join(' L')}Z`)
    }
  }
  return out
}

export const PERIODS = [7, 14, 30]

export function scrollToId(id: string) {
  const el = document.getElementById(id)
  el?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
  el?.focus?.({ preventScroll: true })
}
