import { defineConfig } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'

/** Live suite: the same UI, but the co-pilot talks to a REAL model. Needs a key in the
 * environment or in ../.env (git-ignored); without one every test skips with the reason and
 * no server is started. Costs tokens: run on purpose with `npm run test:live`. */
const API_PORT = 8766
const WEB_PORT = 5175
const PYTHON = process.env.MOYUNG_FLOW_PYTHON
  ?? (process.platform === 'win32' ? '..\\.venv\\Scripts\\python.exe' : '../.venv/bin/python')

const KEY_NAMES = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY']
function keyConfigured(): boolean {
  if (KEY_NAMES.some((k) => process.env[k])) return true
  const file = process.env.MOYUNG_FLOW_ENV ?? '../.env'
  if (!existsSync(file)) return false
  return readFileSync(file, 'utf-8').split(/\r?\n/).some((line) => {
    const m = line.trim().replace(/^export\s+/, '').match(/^([A-Z_]+)\s*=\s*(.+)$/)
    return !!m && KEY_NAMES.includes(m[1]) && m[2].replace(/^["']|["']$/g, '').trim() !== ''
  })
}
const HAS_KEY = keyConfigured()
process.env.MF_E2E_API_PORT = String(API_PORT)
process.env.MF_LIVE_HAS_KEY = HAS_KEY ? '1' : ''

export default defineConfig({
  testDir: './e2e-live',
  outputDir: './test-results-live',
  timeout: 300_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    channel: process.env.PW_CHANNEL ?? 'chrome',
    headless: true,
    actionTimeout: 30_000,
    navigationTimeout: 30_000,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: HAS_KEY
    ? [
        {
          command: `${PYTHON} ../tests/live_server.py ${API_PORT}`,
          url: `http://127.0.0.1:${API_PORT}/api/health`,
          reuseExistingServer: false,
          timeout: 60_000,
        },
        {
          command: `npx vite build --logLevel error && npx vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
          url: `http://127.0.0.1:${WEB_PORT}`,
          env: { MOYUNG_FLOW_API: `http://127.0.0.1:${API_PORT}` },
          reuseExistingServer: false,
          timeout: 90_000,
        },
      ]
    : undefined,
})
