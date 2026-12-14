import { useEffect, useState, type ReactNode } from 'react'
import { Plus, RotateCcw, Save, Search, Undo2, X } from 'lucide-react'
import { PageHeader } from '@/ui'
import { OVERLINE as OVER } from '@/uiStyle'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Kbd } from '@/components/ui/kbd'
import { Tip } from '@/components/tip'
import { cn } from '@/utils'

export function EditorShell({ kicker, title, hint, actions, children }: { kicker: string; title: string; hint?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <PageHeader kicker={kicker} title={title} description={hint} actions={actions} />
      <div className="flex w-full max-w-5xl flex-col gap-4 px-8 py-6">{children}</div>
    </div>
  )
}

function Removed({ label, onUndo }: { label: string; onUndo: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-md border bg-raised/50 px-3 py-2 text-xs text-t2" role="status">
      <span className="min-w-0 flex-1 truncate">{label} dihapus. Belum disimpan.</span>
      <Button variant="outline" size="sm" className="h-7 text-xs" onClick={onUndo}><Undo2 />Urungkan</Button>
    </div>
  )
}

type EditorProps<T> = { value: T; onSave: (v: T) => void; onDirty: (d: boolean) => void }

/** Borderless until hover/focus: reads like a table, edits like a form (Linear / Postman style). */
const INLINE = 'w-full min-w-0 rounded-control border border-transparent bg-transparent px-2 py-1.5 text-body text-t1 outline-none transition-colors placeholder:text-t3/70 hover:border-input/70 focus:border-ring focus:bg-canvas focus:ring-[3px] focus:ring-ring/30'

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

export function BriefEditor({ value, onSave, onDirty }: EditorProps<string>) {
  const [v, setV] = useState(value)
  useEffect(() => onDirty(v !== value), [v, value, onDirty])
  return (
    <EditorShell kicker="brief" title="Ringkasan job" hint="Konteks singkat untuk agent: data apa ini, siapa pemakainya, apa yang penting.">
      <Textarea rows={10} value={v} onChange={(e) => setV(e.target.value)} aria-label="Ringkasan job" className="leading-relaxed" />
      <SaveBar dirty={v !== value} onSave={() => onSave(v)} onRevert={() => setV(value)} left={<span className="text-xs text-t3 tabular-nums">{v.length} karakter</span>} />
    </EditorShell>
  )
}

type KV = { id: number; k: string; v: string }
let nextId = 0

export function MapEditor({ kicker, title, keyLabel, valLabel, value, onSave, onDirty, mono }: EditorProps<Record<string, string>> & { kicker: string; title: string; keyLabel: string; valLabel: string; mono?: boolean }) {
  const fromValue = () => Object.entries(value).map(([k, v]) => ({ id: nextId++, k, v }))
  const [rows, setRows] = useState<KV[]>(fromValue)
  const [filter, setFilter] = useState('')
  const [removed, setRemoved] = useState<{ row: KV; at: number } | null>(null)
  const remove = (r: KV) => { setRemoved({ row: r, at: rows.indexOf(r) }); setRows((x) => x.filter((y) => y.id !== r.id)) }
  const undo = () => { if (removed) setRows((x) => [...x.slice(0, removed.at), removed.row, ...x.slice(removed.at)]); setRemoved(null) }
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
    <EditorShell kicker={kicker} title={title} hint={`${rows.length} ${keyLabel}. Klik sel untuk mengubah.`} actions={
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-t3" />
        <Input className="w-60 pl-8" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Cari ${keyLabel} atau ${valLabel}`} aria-label="Cari" />
      </div>
    }>

      <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
        <div className={cn(grid, 'border-b bg-raised/40 px-3 py-2')}>
          <span className={cn(OVER, 'px-2')}>{keyLabel}</span><span className={cn(OVER, 'px-2')}>{valLabel}</span><span />
        </div>
        {rows.length === 0 && (
          <div className="px-4 py-8 text-center">
            <p className="m-0 text-body text-t2">Belum ada {keyLabel}.</p>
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
                  {dupes.has(r.k.trim()) && <span className="px-2 text-caption text-error">nama ganda; yang terakhir dipakai</span>}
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
                  className="mt-0.5 size-7 text-t3 group-hover:text-t2 hover:bg-error/10 hover:!text-error focus-visible:text-error"
                  aria-label={`hapus ${r.k || 'baris kosong'}`}
                  onClick={() => remove(r)}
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

      {removed && <Removed label={`${keyLabel} "${removed.row.k || 'kosong'}"`} onUndo={undo} />}
      <SaveBar dirty={dirty} changes={changes} onSave={() => { setRemoved(null); onSave(next) }} onRevert={() => { setRemoved(null); setRows(fromValue()) }} />
    </EditorShell>
  )
}

export function RulesEditor({ value, onSave, onDirty }: EditorProps<string[]>) {
  const [rows, setRows] = useState(value)
  const clean = rows.map((r) => r.trim()).filter(Boolean)
  const dirty = JSON.stringify(clean) !== JSON.stringify(value)
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  const add = () => setRows((x) => [...x, ''])
  const [removed, setRemoved] = useState<{ text: string; at: number } | null>(null)
  const undo = () => { if (removed) setRows((x) => [...x.slice(0, removed.at), removed.text, ...x.slice(removed.at)]); setRemoved(null) }
  return (
    <EditorShell kicker="rules" title="Aturan" hint={'Satu aturan per baris, misalnya "baris berlabel Total selalu subtotal".'}>
      <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
        {rows.length === 0 && (
          <div className="px-4 py-8 text-center">
            <p className="m-0 text-body text-t2">Belum ada aturan.</p>
            <Button variant="link" size="md" className="text-link" onClick={add}><Plus />Tambah aturan pertama</Button>
          </div>
        )}
        <div className="divide-y">
          {rows.map((r, i) => (
            <div key={i} className="group grid grid-cols-[28px_1fr_36px] items-start gap-2 px-3 py-1 transition-colors hover:bg-raised/30">
              <span className="pt-2 text-right font-mono text-caption text-t3">{i + 1}</span>
              <textarea rows={1} className={cn(INLINE, 'field-sizing-content resize-none leading-relaxed')} value={r} onChange={(e) => setRows((x) => x.map((y, j) => j === i ? e.target.value : y))} aria-label={`aturan ${i + 1}`} placeholder="Tulis aturan..." />
              <Button variant="ghost" size="icon-sm" className="mt-0.5 size-7 text-t3 group-hover:text-t2 hover:bg-error/10 hover:!text-error focus-visible:text-error" aria-label={`hapus aturan ${i + 1}`} onClick={() => { setRemoved({ text: r, at: i }); setRows((x) => x.filter((_, j) => j !== i)) }}><X /></Button>
            </div>
          ))}
        </div>
        {rows.length > 0 && (
          <button type="button" onClick={add} className="flex w-full cursor-pointer items-center gap-2 border-t px-5 py-2.5 text-left text-xs text-t3 transition-colors hover:bg-raised/30 hover:text-t1">
            <Plus className="size-3.5" />Tambah aturan
          </button>
        )}
      </div>
      {removed && <Removed label={`Aturan ${removed.at + 1}`} onUndo={undo} />}
      <SaveBar dirty={dirty} onSave={() => { setRemoved(null); onSave(clean) }} onRevert={() => { setRemoved(null); setRows(value) }} />
    </EditorShell>
  )
}

export function ReadOnlyList({ kicker, title, rows, empty }: { kicker: string; title: string; rows: [string, string][]; empty: string }) {
  return (
    <EditorShell kicker={kicker} title={title} hint="Hanya dibaca. Dicatat oleh library.">
      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed px-4 py-8 text-center text-body text-t3">{empty}</div>
      ) : (
        <div className="overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]">
          <table className="w-full border-collapse text-body">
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
    </EditorShell>
  )
}
