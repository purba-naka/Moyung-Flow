const KEY = 'mf-fix-request'

/** What a person wants fixed, carried from Persetujuan to the co-pilot on Alur. */
export function stageFixRequest(job: string, version: string | null, note: string) {
  const text = `${version ? `Versi ${version}` : 'Versi ini'} belum saya setujui. Yang perlu diperbaiki: ${note}\nUsulkan perubahan spec-nya. Jangan menjalankan pipeline.`
  stageDraft(job, text)
}

/** A message written for the person, waiting in the co-pilot's box on Alur. Nothing is sent until they send it. */
export function stageDraft(job: string, text: string) {
  sessionStorage.setItem(KEY, JSON.stringify({ job, text }))
}

/** The waiting request for this job. Taking it clears it, so it is shown once. */
export function takeFixRequest(job: string): string | null {
  try {
    const r = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { job: string; text: string } | null
    if (r?.job !== job) return null
    sessionStorage.removeItem(KEY)
    return r.text
  } catch { return null }
}
