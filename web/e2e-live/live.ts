import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test'
import { API, getJob } from '../e2e/helpers'

export { expect }

/** Every live test skips itself, with the reason, when no model key is configured. */
export const test = base.extend<{ live: void }>({
  // Playwright requires an object destructuring pattern here, even an empty one.
  // eslint-disable-next-line no-empty-pattern
  live: [async ({}, use, info) => {
    info.skip(!process.env.MF_LIVE_HAS_KEY, 'tidak ada kunci LLM: isi OPENAI_API_KEY/ANTHROPIC_API_KEY di env atau ../.env')
    await use()
  }, { auto: true }],
})

export type Trace = { agent: string; tool: string; args: string; result: string }
export type Turn = { role: string; content: string; stopped: string; trace: Trace[]; tokens: number }

export async function turns(request: APIRequestContext, job: string): Promise<Turn[]> {
  const log: Turn[] = await (await request.get(`${API}/jobs/${job}/chat`)).json()
  return log.filter((m) => m.role === 'assistant')
}

export async function lastTurn(request: APIRequestContext, job: string): Promise<Turn> {
  const all = await turns(request, job)
  expect(all.length, 'agent produced at least one turn').toBeGreaterThan(0)
  return all[all.length - 1]
}

export const toolNames = (t: Turn) => t.trace.map((x) => x.tool)

/** Types into the co-pilot as a user would and waits until the agent is done (not a fixed sleep). */
export async function ask(page: Page, text: string, timeoutMs = 240_000) {
  await page.getByRole('tab', { name: /Co-pilot/ }).click()
  const side = page.getByRole('complementary', { name: 'Panel samping' })
  const box = side.getByLabel('Pesan untuk co-pilot')
  await expect(box).toBeEnabled({ timeout: timeoutMs })
  await box.fill(text)
  await box.press('Enter')
  await expect(side.getByText(text, { exact: false }).first()).toBeVisible()
  await expect(box).toBeEnabled({ timeout: timeoutMs })
  await expect(side.getByText('Agent bekerja...')).toHaveCount(0, { timeout: timeoutMs })
}

/** Fails with the agent's own error text instead of a vague timeout when the model call broke. */
export function expectHealthy(t: Turn) {
  expect(t.stopped, `agent stopped with: ${t.content}`).not.toBe('error')
  expect(t.stopped, 'token budget / step limit hit').not.toBe('max_steps')
}

export async function specVersion(request: APIRequestContext, job: string): Promise<number> {
  return (await getJob(request, job)).spec_version ?? 0
}

export async function waitSpec(request: APIRequestContext, job: string, atLeast: number, timeoutMs = 60_000) {
  await expect.poll(() => specVersion(request, job), { timeout: timeoutMs, message: `agent saved spec v${atLeast}` }).toBeGreaterThanOrEqual(atLeast)
}

export async function currentSpec(request: APIRequestContext, job: string) {
  const r = await (await request.get(`${API}/jobs/${job}/spec`)).json()
  return JSON.parse(r.text)
}
