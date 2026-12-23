/**
 * moyung's gate reasons (hitl.gate) are English. Known shapes get an Indonesian sentence; anything
 * else is returned unchanged so a new message is never hidden.
 *   "<cp> needs a person's approval; none given yet"
 *   "<cp> was approved for 'v2', but this is 'v3'; ask again"
 *   "<n> question(s) still waiting for the person (q1, q2)"
 */
export function gateReason(reason: string | undefined | null): string {
  if (!reason) return ''
  let m: RegExpExecArray | null
  if ((m = /^(\S+) needs a person's approval; none given yet$/.exec(reason))) return 'Belum disetujui.'
  if ((m = /^(\S+) was approved for '?([^',]+)'?, but this is '?([^';]+)'?; ask again$/.exec(reason))) {
    return `Disetujui untuk ${m[2]}, sekarang ${m[3]}; perlu disetujui ulang.`
  }
  if ((m = /^(\d+) question\(s\) still waiting for the person \((.*)\)$/.exec(reason))) {
    return `${m[1]} pertanyaan agent masih menunggu jawaban (${m[2]}).`
  }
  return reason
}

/** Why a run was asked for. The watched folder writes its reason in English (watch.py). */
export const requestReason = (reason: string) => reason.replace(/^new file (.+) in the watch folder$/, 'File baru: $1')
