import { SideBar } from '@/components/SideBar'
import { BookA, BookOpen, Braces, CircleHelp, FileText, Info, ListChecks, MessagesSquare, Plus, RotateCcw, Save, Search, SearchX, Sparkles, Table2, X, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { api, type Knowledge } from '../api'
import { toast, toastError, useAction, useAsync } from '../lib'
import type { JobCtx } from '../route'
import { Callout, ErrorBox, Loading, Section } from '../ui'
import { OVERLINE } from '../uiStyle'
import { confirm } from '@/confirm'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Kbd } from '@/components/ui/kbd'
import { Tip } from '@/components/tip'
import { cn } from '@/utils'

type Group = 'brief' | 'glossary' | 'rules' | 'target_schema' | 'examples' | 'qa_log'
const GROUPS: [Group, string, LucideIcon][] = [
  ['brief', 'Ringkasan job', FileText], ['glossary', 'Istilah bisnis', BookA], ['rules', 'Aturan', ListChecks],
  ['target_schema', 'Schema target', Table2], ['examples', 'Contoh spec', Braces], ['qa_log', 'Jawaban Anda', MessagesSquare],
]

function count(k: Knowledge, g: Group): string {
  if (g === 'brief') return k.brief ? '1' : '0'
  if (g === 'glossary') return String(Object.keys(k.glossary).length)
  if (g === 'target_schema') return k.target_schema ? `${Object.keys(k.target_schema).length} kolom` : '0'
  return String((k[g] as unknown[]).length)
}

const OVER = OVERLINE

function EditorHead({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <h1 className="m-0 text-xl leading-tight font-semibold text-t1">{title}</h1>
        {hint && <p className="m-0 mt-1 text-[13px] text-t3">{hint}</p>}
      </div>
      {children}
    </div>
  )
}

export function KnowledgePage({ job, reload }: JobCtx) {
  const k = useAsync(() => api.knowledge(job.id), [job.id, job.pending.length])
  const [group, setGroup] = useState<Group>('glossary')
  const [dirty, setDirty] = useState(false)
  const pick = async (g: Group) => {
    if (g === group) return
    if (dirty && !(await confirm({ title: 'Buang perubahan yang belum disimpan?', description: 'Perubahan di grup ini belum disimpan.', confirmLabel: 'Buang dan pindah', tone: 'danger' }))) return
    setDirty(false)
    setGroup(g)
  }
  const save = async (patch: Parameters<typeof api.patchKnowledge>[1]) => {
    try { await api.patchKnowledge(job.id, patch); toast('knowledge tersimpan'); setDirty(false); k.reload() } catch (e) { toastError(e) }
  }
  return (
    <>
      <SideBar id="knowledge" label="grup pengetahuan" title="Pengetahuan proyek" subtitle={job.id} icon={BookOpen} defaultWidth="sm">
        <div className="flex flex-col gap-1 px-2 pt-2 pb-3">
          {k.data && GROUPS.map(([g, label, Icon]) => {
            const on = group === g
            return (
              <button
                key={g}
                onClick={() => pick(g)}
                aria-current={on ? 'true' : undefined}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-3 rounded-md border border-transparent p-2.5 text-left transition-colors',
                  on ? 'border-border bg-raised' : 'hover:bg-raised/60',
                )}
              >
                <span className={cn('grid size-7 flex-none place-items-center rounded-md', on ? 'bg-link/10 text-link' : 'bg-raised text-t3')}><Icon className="size-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-t1">{label}</span>
                  <span className="block truncate font-mono text-[11px] text-t3">{g}</span>
                </span>
                <Badge variant="neutral" className={cn('h-[18px] px-1.5 font-mono text-[10.5px]', count(k.data!, g) === '0' && 'opacity-40')}>{count(k.data!, g)}</Badge>
              </button>
            )
          })}
        </div>
        <div className="mt-auto p-3">
          <Callout tone="neutral" icon={Info} className="bg-raised/40 p-2.5 text-xs">
            <div className="mb-0.5 font-semibold text-t2">Cara agent memakainya</div>
            <p className="m-0 text-t3"><code className="font-mono text-t2">lookup_knowledge</code> mencocokkan kata dari pertanyaan agent dengan isi di sini. Tidak ada index vektor.</p>
          </Callout>
        </div>
      </SideBar>
      <section className="min-w-0 flex-1 overflow-auto">
        {k.loading && !k.data ? <div className="p-6"><Loading /></div> : k.error ? <div className="p-6"><ErrorBox error={k.error} onRetry={k.reload} /></div> : k.data && (
          <div className="w-full max-w-5xl px-8 py-6">
            {group === 'brief' && <BriefEditor value={k.data.brief} onDirty={setDirty} onSave={(brief) => save({ brief })} />}
            {group === 'glossary' && <MapEditor key="glossary" title="Istilah bisnis" keyLabel="istilah" valLabel="arti" value={k.data.glossary} onDirty={setDirty} onSave={(glossary) => save({ glossary })} />}
            {group === 'target_schema' && <MapEditor key="target_schema" title="Schema target" keyLabel="kolom" valLabel="tipe" mono value={k.data.target_schema ?? {}} onDirty={setDirty} onSave={(m) => save({ target_schema: Object.keys(m).length ? m : null })} />}
            {group === 'rules' && <RulesEditor value={k.data.rules} onDirty={setDirty} onSave={(rules) => save({ rules })} />}
            {group === 'examples' && <ReadOnlyList title="Contoh spec" empty="Belum ada contoh. Contoh dibuat oleh library, tidak diedit dari sini." rows={k.data.examples.map((e) => [e.title, e.spec])} />}
            {group === 'qa_log' && <ReadOnlyList title="Jawaban Anda" empty="Belum ada jawaban. Jawaban pertanyaan agent di Persetujuan masuk ke sini." rows={k.data.qa_log.map((q) => [q.question, q.answer + (q.ref ? `   (ref ${q.ref})` : '')])} />}
          </div>
        )}
      </section>
      <SideBar id="knowledge-right" label="pencarian dan pertanyaan" side="right" title="Pencarian & pertanyaan" icon={Search} defaultWidth="md">
        <Lookup jobId={job.id} k={k.data ?? null} />
        {job.pending.length > 0 && (
          <Section title="Pertanyaan terbuka" bordered={false}>
            <div className="flex flex-col gap-2">
              {job.pending.map((q) => (
                <Callout key={q.id} tone="agent" icon={CircleHelp}>
                  <div className="font-mono text-[11px] text-agent">{q.id}  {q.kind}</div>
                  <p className="m-0 mt-1 text-t1">{q.question}</p>
                  <a href={`#/${encodeURIComponent(job.id)}/approvals`} className="mt-1.5 inline-block text-xs text-link hover:underline" onClick={reload}>Jawab di Persetujuan</a>
                </Callout>
              ))}
            </div>
          </Section>
        )}
      </SideBar>
    </>
  )
}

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
        <p className="m-0 text-[11px] text-t3">Agent tidak akan menemukan konteks untuk kueri ini. Tambahkan istilah atau aturan yang memuat kata tersebut.</p>
      </div>
    )
  }
  const hits = groups.reduce((a, g) => a + g.items.length, 0)
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[11px] text-t3">{hits} hasil diterima agent</p>
      {groups.map((g, i) => (
        <div key={i} className="flex flex-col gap-1">
          {g.title && <div className="font-mono text-[11px] font-semibold text-t3">{g.title}</div>}
          {g.items.map((it, j) => {
            const [term, ...rest] = it.split(' = ')
            return (
              <div key={j} className="rounded-md border bg-canvas px-2.5 py-1.5 text-xs leading-relaxed text-t2">
                {rest.length ? (
                  <><span className="font-mono text-t1"><Highlight text={term} words={words} /></span><span className="text-t3"> = </span><Highlight text={rest.join(' = ')} words={words} /></>
                ) : <Highlight text={it} words={words} />}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

function Lookup({ jobId, k }: { jobId: string; k: Knowledge | null }) {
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
            <span className="text-[11px] text-t3">Coba:</span>
            {ex.map((e) => (
              <button
                key={e}
                type="button"
                onClick={() => { setQ(e); run(e) }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border bg-raised/50 px-2 py-0.5 font-mono text-[11px] text-t2 transition-colors hover:border-link/40 hover:bg-link/10 hover:text-link"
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

type EditorProps<T> = { value: T; onSave: (v: T) => void; onDirty: (d: boolean) => void }

/** Borderless until hover/focus: reads like a table, edits like a form (Linear / Postman style). */
const INLINE = 'w-full min-w-0 rounded-[4px] border border-transparent bg-transparent px-2 py-1.5 text-[13px] text-t1 outline-none transition-colors placeholder:text-t3/70 hover:border-input/70 focus:border-ring focus:bg-canvas focus:ring-[3px] focus:ring-ring/30'

/** Save bar shared by the editors: dirty dot, revert, save, Ctrl+S. */
function SaveBar({ dirty, onSave, onRevert, left, changes }: { dirty: boolean; onSave: () => void; onRevert: () => void; left?: ReactNode; changes?: number }) {
  useEffect(() => {
    if (!dirty) return
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave() } }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [dirty, onSave])
  return (
    <div className="flex items-center gap-2">
      {left}
      <span className="flex-1" />
      {dirty && (
        <span className="inline-flex items-center gap-1.5 text-xs text-warning" role="status">
          <span className="size-1.5 rounded-full bg-warning" />Belum disimpan{changes ? ` · ${changes} perubahan` : ''}
        </span>
      )}
      {dirty && <Button variant="ghost" size="md" className="text-t2" onClick={onRevert}><RotateCcw />Batalkan</Button>}
      <Tip content={dirty ? <>Simpan <Kbd>Ctrl S</Kbd></> : 'Belum ada perubahan'}>
        <span tabIndex={dirty ? undefined : 0}><Button size="md" disabled={!dirty} onClick={onSave}><Save />Simpan</Button></span>
      </Tip>
    </div>
  )
}

function BriefEditor({ value, onSave, onDirty }: EditorProps<string>) {
  const [v, setV] = useState(value)
  useEffect(() => onDirty(v !== value), [v, value, onDirty])
  return (
    <div className="flex flex-col gap-4">
      <EditorHead title="Ringkasan job" hint="Konteks singkat untuk agent: data apa ini, siapa pemakainya, apa yang penting." />
      <Textarea rows={10} value={v} onChange={(e) => setV(e.target.value)} aria-label="Ringkasan job" className="leading-relaxed" />
      <SaveBar dirty={v !== value} onSave={() => onSave(v)} onRevert={() => setV(value)} left={<span className="text-xs text-t3 tabular-nums">{v.length} karakter</span>} />
    </div>
  )
}

type KV = { id: number; k: string; v: string }
let nextId = 0

function MapEditor({ title, keyLabel, valLabel, value, onSave, onDirty, mono }: EditorProps<Record<string, string>> & { title: string; keyLabel: string; valLabel: string; mono?: boolean }) {
  const fromValue = () => Object.entries(value).map(([k, v]) => ({ id: nextId++, k, v }))
  const [rows, setRows] = useState<KV[]>(fromValue)
  const [filter, setFilter] = useState('')
  const toMap = (rs: KV[]) => Object.fromEntries(rs.filter((r) => r.k.trim()).map((r) => [r.k.trim(), r.v]))
  const next = toMap(rows)
  const dirty = JSON.stringify(next) !== JSON.stringify(value)
  const changes = new Set([...Object.keys(value), ...Object.keys(next)].filter((key) => value[key] !== next[key])).size
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  const edit = (id: number, patch: Partial<KV>) => setRows((r) => r.map((x) => x.id === id ? { ...x, ...patch } : x))
  const add = () => { setFilter(''); setRows((r) => [...r, { id: nextId++, k: '', v: '' }]) }
  const shown = rows.filter((r) => !filter || `${r.k} ${r.v}`.toLowerCase().includes(filter.toLowerCase()))
  const dupes = new Set(rows.map((r) => r.k.trim()).filter((key, i, a) => key && a.indexOf(key) !== i))
  const grid = 'grid grid-cols-[minmax(140px,220px)_1fr_36px] items-start gap-2'
  return (
    <div className="flex flex-col gap-4">
      <EditorHead title={title} hint={`${rows.length} ${keyLabel}. Klik sel untuk mengubah.`}>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-t3" />
          <Input className="w-60 pl-8" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Cari ${keyLabel} atau ${valLabel}`} aria-label="Cari" />
        </div>
      </EditorHead>

      <div className="overflow-hidden rounded-lg border bg-surface">
        <div className={cn(grid, 'border-b bg-raised/40 px-3 py-2')}>
          <span className={cn(OVER, 'px-2')}>{keyLabel}</span><span className={cn(OVER, 'px-2')}>{valLabel}</span><span />
        </div>
        {rows.length === 0 && (
          <div className="px-4 py-8 text-center">
            <p className="m-0 text-[13px] text-t2">Belum ada {keyLabel}.</p>
            <Button variant="link" size="md" className="text-link" onClick={add}><Plus />Tambah {keyLabel} pertama</Button>
          </div>
        )}
        <div className="divide-y">
          {shown.map((r) => {
            const changed = value[r.k.trim()] !== r.v || !(r.k.trim() in value)
            return (
              <div key={r.id} className={cn(grid, 'group relative px-3 py-1 transition-colors hover:bg-raised/30', changed && 'before:absolute before:inset-y-1 before:left-0 before:w-0.5 before:rounded-full before:bg-warning/70')}>
                <div>
                  <input className={cn(INLINE, 'font-mono', dupes.has(r.k.trim()) && 'border-error/60')} value={r.k} onChange={(e) => edit(r.id, { k: e.target.value })} aria-label={`${keyLabel} ${r.k}`} placeholder={keyLabel} />
                  {dupes.has(r.k.trim()) && <span className="px-2 text-[11px] text-error">nama ganda; yang terakhir dipakai</span>}
                </div>
                <textarea
                  rows={1}
                  className={cn(INLINE, 'field-sizing-content resize-none leading-relaxed', mono && 'font-mono')}
                  value={r.v}
                  onChange={(e) => edit(r.id, { v: e.target.value })}
                  aria-label={`${valLabel} ${r.k}`}
                  placeholder={valLabel}
                />
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="mt-0.5 size-7 text-t3/40 group-hover:text-t3 hover:bg-error/10 hover:!text-error focus-visible:text-error"
                  aria-label={`hapus ${r.k || 'baris kosong'}`}
                  onClick={() => setRows((x) => x.filter((y) => y.id !== r.id))}
                ><X /></Button>
              </div>
            )
          })}
        </div>
        {filter && shown.length === 0 && rows.length > 0 && <p className="m-0 px-5 py-4 text-xs text-t3">Tidak ada yang cocok dengan "{filter}".</p>}
        {rows.length > 0 && (
          <button type="button" onClick={add} className="flex w-full cursor-pointer items-center gap-2 border-t px-5 py-2.5 text-left text-xs text-t3 transition-colors hover:bg-raised/30 hover:text-t1">
            <Plus className="size-3.5" />Tambah {keyLabel}
          </button>
        )}
      </div>

      <SaveBar dirty={dirty} changes={changes} onSave={() => onSave(next)} onRevert={() => setRows(fromValue())} />
    </div>
  )
}

function RulesEditor({ value, onSave, onDirty }: EditorProps<string[]>) {
  const [rows, setRows] = useState(value)
  const clean = rows.map((r) => r.trim()).filter(Boolean)
  const dirty = JSON.stringify(clean) !== JSON.stringify(value)
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  const add = () => setRows((x) => [...x, ''])
  return (
    <div className="flex flex-col gap-4">
      <EditorHead title="Aturan" hint={'Satu aturan per baris, misalnya "baris berlabel Total selalu subtotal".'} />
      <div className="overflow-hidden rounded-lg border bg-surface">
        {rows.length === 0 && (
          <div className="px-4 py-8 text-center">
            <p className="m-0 text-[13px] text-t2">Belum ada aturan.</p>
            <Button variant="link" size="md" className="text-link" onClick={add}><Plus />Tambah aturan pertama</Button>
          </div>
        )}
        <div className="divide-y">
          {rows.map((r, i) => (
            <div key={i} className="group grid grid-cols-[28px_1fr_36px] items-start gap-2 px-3 py-1 transition-colors hover:bg-raised/30">
              <span className="pt-2 text-right font-mono text-[11px] text-t3">{i + 1}</span>
              <textarea rows={1} className={cn(INLINE, 'field-sizing-content resize-none leading-relaxed')} value={r} onChange={(e) => setRows((x) => x.map((y, j) => j === i ? e.target.value : y))} aria-label={`aturan ${i + 1}`} placeholder="Tulis aturan..." />
              <Button variant="ghost" size="icon-sm" className="mt-0.5 size-7 text-t3/40 group-hover:text-t3 hover:bg-error/10 hover:!text-error focus-visible:text-error" aria-label={`hapus aturan ${i + 1}`} onClick={() => setRows((x) => x.filter((_, j) => j !== i))}><X /></Button>
            </div>
          ))}
        </div>
        {rows.length > 0 && (
          <button type="button" onClick={add} className="flex w-full cursor-pointer items-center gap-2 border-t px-5 py-2.5 text-left text-xs text-t3 transition-colors hover:bg-raised/30 hover:text-t1">
            <Plus className="size-3.5" />Tambah aturan
          </button>
        )}
      </div>
      <SaveBar dirty={dirty} onSave={() => onSave(clean)} onRevert={() => setRows(value)} />
    </div>
  )
}

function ReadOnlyList({ title, rows, empty }: { title: string; rows: [string, string][]; empty: string }) {
  return (
    <div className="flex flex-col gap-4">
      <EditorHead title={title} hint="Hanya dibaca. Dicatat oleh library." />
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-8 text-center text-[13px] text-t3">{empty}</div>
      ) : (
        <div className="overflow-hidden rounded-lg border bg-surface">
          <table className="w-full border-collapse text-[13px]">
            <tbody className="divide-y">
              {rows.map(([a, b], i) => (
                <tr key={i}>
                  <td className="w-[45%] px-4 py-2.5 align-top text-t1">{a}</td>
                  <td className="px-4 py-2.5 align-top font-mono text-xs whitespace-pre-wrap text-t2">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
