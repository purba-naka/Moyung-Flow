/** 'auto' decides from the hardware, 'on'/'off' are the user's override (Settings → Mode ringan). */
export type LiteSetting = 'auto' | 'on' | 'off'
export const LITE_KEY = 'mf-lite'
export const LITE_EVENT = 'mf-lite-change'

type Nav = { hardwareConcurrency?: number; deviceMemory?: number; connection?: { saveData?: boolean } }

export const readLiteSetting = (): LiteSetting => (localStorage.getItem(LITE_KEY) as LiteSetting | null) ?? 'auto'

/** Weak-device heuristic: <= 4 cores, <= 4 GB, or the browser asks to save data. Missing signals count as strong. */
export const detectWeakDevice = (n: Nav = navigator as Nav) => (n.hardwareConcurrency ?? 9) <= 4 || (n.deviceMemory ?? 9) <= 4 || !!n.connection?.saveData

export const isLite = (s = readLiteSetting(), n?: Nav) => (s === 'auto' ? detectWeakDevice(n) : s === 'on')
