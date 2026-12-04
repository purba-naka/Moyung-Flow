/** Hidden tabs close their SSE stream after this long, freeing one of the browser's 6 connections per origin. */
export const HIDDEN_CLOSE_MS = 60_000

/**
 * Opens a stream, closes it once the document has been hidden for HIDDEN_CLOSE_MS and reopens it when visible again.
 * Events are not replayed by the server, so `onReopen` must resync (reload). `onOpen` wires listeners to each new source.
 */
export function manageStream<T extends { close(): void }>(open: () => T, onOpen: (s: T) => void, onReopen: () => void): () => void {
  let es: T | undefined
  let timer: number
  const start = () => onOpen((es = open()))
  const onVis = () => {
    clearTimeout(timer)
    if (document.hidden) timer = window.setTimeout(() => { es?.close(); es = undefined }, HIDDEN_CLOSE_MS)
    else if (!es) { start(); onReopen() }
  }
  start()
  document.addEventListener('visibilitychange', onVis)
  return () => { document.removeEventListener('visibilitychange', onVis); clearTimeout(timer); es?.close() }
}
