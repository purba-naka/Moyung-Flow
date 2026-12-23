import { useState } from 'react'
import { Search, SearchX, Sparkles } from 'lucide-react'
import { api, type Knowledge } from '@/api'
import { useAction } from '@/lib'
import { Section } from '@/ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

/** Example queries built from this job's own knowledge, so a click always shows a real match. */
function examples(k: Knowledge | null): string[] {
  if (!k) return []
  const keys = Object.keys(k.glossary)
  const out: string[] = []
  if (keys.length >= 2) out.push(keys.slice(0, 2).join(' ').toLowerCase())
  else if (keys.length) out.push(keys[0].toLowerCase())
  const ruleWord = k.rules.join(' ').match(/\b[a-zA-Z]{5,}\b/)?.[0]
  if (ruleWord && !out.some((q) => q.includes(ruleWord.toLowerCase()))) out.push(ruleWord.toLowerCase())
  return out.slice(0, 2)
}

/** Wrap every query word (>= 2 chars) found in `text` with a subtle highlight. */
function Highlight({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return <>{text.split(re).map((p, i) => i % 2 ? <mark key={i} className="rounded-sm bg-warning/20 px-0.5 text-warning">{p}</mark> : p)}</>
}

/** lookup_knowledge returns "section:\n  - item" blocks; render them as groups. */
function LookupResult({ text, query }: { text: string; query: string }) {
  const words = [...new Set(query.toLowerCase().split(/\s+/).filter((w) => w.length >= 2))]
  const groups: { title: string; items: string[] }[] = []
  const nothingFound = /^nothing about /i.test(text.trim())
  for (const line of nothingFound ? [] : text.split('\n')) {
    if (!line.trim()) continue
    const head = /^(\S[^:]*):\s*$/.exec(line)
    if (head) groups.push({ title: head[1], items: [] })
    else if (groups.length) groups[groups.length - 1].items.push(line.trim().replace(/^-\s*/, ''))
    else groups.push({ title: '', items: [line.trim()] })
  }
  if (!groups.length) {
    return (
      <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-center">
        <SearchX className="size-5 text-t3" />
        <p className="m-0 text-xs text-t2">Tidak ada yang cocok.</p>
        <p className="m-0 text-caption text-t3">Agent tidak akan menemukan konteks untuk kueri ini. Tambahkan istilah atau aturan yang memuat kata tersebut.</p>
      </div>
    )
  }
  const hits = groups.reduce((a, g) => a + g.items.length, 0)
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-caption text-t3">{hits} hasil diterima agent</p>
      {groups.map((g, i) => (
        <div key={i} className="flex flex-col gap-1">
          {g.title && <div className="tabular-nums text-caption font-semibold text-t3">{g.title}</div>}
          {g.items.map((it, j) => {
            const [term, ...rest] = it.split(' = ')
            return (
              <div key={j} className="rounded-md border bg-canvas px-2.5 py-1.5 text-xs leading-relaxed text-t2">
                {rest.length ? (
                  <><span className="tabular-nums text-t1"><Highlight text={term} words={words} /></span><span className="text-t3"> = </span><Highlight text={rest.join(' = ')} words={words} /></>
                ) : <Highlight text={it} words={words} />}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

export function Lookup({ jobId, k }: { jobId: string; k: Knowledge | null }) {
  const [q, setQ] = useState('')
  const [res, setRes] = useState<{ text: string; query: string } | null>(null)
  const [busy, act] = useAction()
  const run = (query = q) => {
    if (!query.trim()) return
    act(async () => {
      const r = await api.tool(jobId, 'lookup_knowledge', { query })
      setRes({ text: String(r.text ?? r.error ?? ''), query })
    })
  }
  const ex = examples(k)
  return (
    <Section title="Uji pencarian">
      <div className="flex flex-col gap-2.5">
        <p className="m-0 text-xs text-t3">Apa yang didapat agent untuk satu kueri.</p>
        <form onSubmit={(e) => { e.preventDefault(); run() }} className="flex items-center gap-2">
          <Input className="font-mono" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ketik kata kunci..." aria-label="Kueri" />
          <Button size="md" variant="outline" type="submit" disabled={busy || !q.trim()}><Search />{busy ? 'Mencari...' : 'Cari'}</Button>
        </form>
        {ex.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-caption text-t3">Coba:</span>
            {ex.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => { setQ(e); run(e) }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border bg-raised/50 px-2 py-0.5 tabular-nums text-caption text-t2 transition-colors hover:border-link/40 hover:bg-link/10 hover:text-link"
              >
                <Sparkles className="size-3" />{e}
              </button>
            ))}
          </div>
        )}
        <div className="mt-1">
          {res === null ? (
            <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed px-4 py-6 text-center">
              <Search className="size-5 text-t3" />
              <p className="m-0 text-xs text-t3">Hasil pencocokan kata kunci yang diterima agent akan muncul di sini.</p>
            </div>
          ) : <LookupResult text={res.text} query={res.query} />}
        </div>
      </div>
    </Section>
  )
}
