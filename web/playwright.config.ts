import { defineConfig } from '@playwright/test'

/** E2E against the real backend with a fake LLM (tests/e2e_server.py), on its own ports and
 * its own temp data dir, so it never touches a running dev server or real data. Uses the
 * installed Chrome; no browser download. */
const API_PORT = 8765
const WEB_PORT = 5174
const PYTHON = process.env.MOYUNG_FLOW_PYTHON
  ?? (process.platform === 'win32' ? '..\\.venv\\Scripts\\python.exe' : '../.venv/bin/python')

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    channel: process.env.PW_CHANNEL ?? 'chrome',
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `${PYTHON} ../tests/e2e_server.py ${API_PORT}`,
      url: `http://127.0.0.1:${API_PORT}/api/health`,
      // The fake LLM reads string message content; Anthropic prompt caching sends block lists, so use a non-Anthropic model name.
      env: { MOYUNG_FLOW_MODEL: 'openai/fake' },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npx vite build --logLevel error && npx vite preview --host 127.0.0.1 --port ${WEB_PORT} --strictPort`,
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { MOYUNG_FLOW_API: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
})
