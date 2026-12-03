import type { Edge } from '@xyflow/react'

export type Adjacency = { fwd: Map<string, string[]>; rev: Map<string, string[]> }

/** Forward and reverse adjacency lists, built once per edge list. */
export function buildAdjacency(edges: Pick<Edge, 'source' | 'target'>[]): Adjacency {
  const fwd = new Map<string, string[]>()
  const rev = new Map<string, string[]>()
  for (const e of edges) {
    const f = fwd.get(e.source)
    if (f) f.push(e.target); else fwd.set(e.source, [e.target])
    const r = rev.get(e.target)
    if (r) r.push(e.source); else rev.set(e.target, [e.source])
  }
  return { fwd, rev }
}

/** Every node upstream and downstream of `start` (including it): O(V+E). */
export function lineageOf({ fwd, rev }: Adjacency, start: string): Set<string> {
  const seen = new Set<string>([start])
  for (const next of [fwd, rev]) {
    const walked = new Set<string>([start])
    const todo = [start]
    while (todo.length) {
      for (const to of next.get(todo.pop()!) ?? []) if (!walked.has(to)) { walked.add(to); seen.add(to); todo.push(to) }
    }
  }
  return seen
}
