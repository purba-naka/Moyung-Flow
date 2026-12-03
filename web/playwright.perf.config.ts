import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

/** Perf regression E2E (plan 11). Own ports, own temp data dir (tests/e2e_server.py uses
 * mkdtemp), own build dir so web/dist is untouched. Counts are the PR gate; vitals are nightly.
 *   npx playwright test -c playwright.perf.config.ts                 # all
 *   npx playwright test -c playwright.perf.config.ts --grep-invert @timing   # PR: counts only */
const API_PORT = Number(process.env.MF_PERF_API_PORT ?? 8775)
const WEB_PORT = Number(process.env.MF_PERF_WEB_PORT ?? 5185)
const WEB_DIR = process.env.MF_WEB_DIR ?? fileURLToPath(new URL('.', import.meta.url))
const OUT = process.env.MF_PERF_DIST ?? 'dist-perf'
const PYTHON = process.env.MOYUNG_FLOW_PYTHON
  ?? (process.platform === 'win32' ? '../.venv/Scripts/python.exe' : '../.venv/bin/python')
process.env.MF_PERF_API = `http://127.0.0.1:${API_PORT}/api`

export default defineConfig({
  testDir: './e2e-perf',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0, // counts are deterministic; timing tests take a median internally
  reporter: [['list'], ['json', { outputFile: process.env.MF_PERF_REPORT ?? 'perf-results/e2e-perf.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    channel: process.env.PW_CHANNEL ?? 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
  },
  webServer: [
    {
      command: `${PYTHON} ../tests/e2e_server.py ${API_PORT}`,
      cwd: WEB_DIR,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite build --logLevel error --outDir ${OUT} --emptyOutDir && npx vite preview --outDir ${OUT} --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      cwd: WEB_DIR,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { MOYUNG_FLOW_API: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
})
