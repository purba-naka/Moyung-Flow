/** Warm lazy route chunks: on idle after first paint, and on hover/focus of a Flow link. */
let flow: Promise<unknown> | undefined
export const prefetchFlow = () => (flow ??= import('./pages/Flow').catch(() => { flow = undefined }))

export function prefetchOnIdle(): void {
  const idle = (window as { requestIdleCallback?: (cb: () => void) => void }).requestIdleCallback ?? ((cb: () => void) => setTimeout(cb, 2000))
  idle(() => import('./device').then((d) => {
    if (d.isLite()) return
    for (const load of [prefetchFlow, () => import('./components/flow/RunsTab'), () => import('./components/flow/ApprovalsTab'), () => import('./pages/Knowledge')]) load().catch(() => {})
  }))
}
