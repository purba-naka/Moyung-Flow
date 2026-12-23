import { Check, Columns3, Search, TableProperties, TriangleAlert, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { FileRows, Profile } from '@/api'
import { tableIssues, totalRow, type Issue, type RowQuery } from '@/columnFacts'
import { SideBar } from '@/components/SideBar'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { fmtNum, useAsync, useNarrow } from '@/lib'
import { ErrorBox, Loading, NativeSelect } from '@/ui'
import { ColumnPanel } from './ColumnPanel'
import { NEW_VIEW, SourceGrid, type GridColumn, type GridView } from './SourceGrid'

const CHOICES: [RowQuery['strategy'], string][] = [
  ['head_tail', 'Awal dan akhir'], ['head', 'Dari awal'], ['tail', 'Dari akhir'], ['random', 'Acak'], ['duplicates', 'Baris ganda'], ['where', 'Dengan syarat'],
]
const SIZES = [20, 50, 100, 200]
const START: RowQuery = { strategy: 'head_tail' }

type Ask = { strategy: string; n: number; column?: string; where?: string }

/** One table to look through: an uploaded file or a file the pipeline wrote. `quiet` holds back notes about columns. */
export function useExplorer({ deps, rows: load, profile: loadProfile, quiet }: {
  deps: unknown[]; rows: (q: Ask) => Promise<FileRows>; profile: () => Promise<Profile>; quiet?: boolean
}) {
  const [query, setQuery] = useState<RowQuery>(START)
  const [n, setN] = useState(50)
  const [find, setFind] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [view, setView] = useState<GridView>(NEW_VIEW)
  const narrow = useNarrow()

  const waiting = query.strategy === 'where' && !query.where
  const res = useAsync(async () => (waiting ? null : load({ strategy: query.strategy, n, column: query.column, where: query.where })), [...deps, waiting ? 'wait' : query, n])
  const tail = useAsync(() => load({ strategy: 'tail', n: 5 }), deps)
  const profile = useAsync(loadProfile, deps)

  const p0 = profile.data
  const issues = useMemo(() => (quiet || !p0 ? [] : [...tableIssues(p0), ...totalRow(tail.data)]), [quiet, p0, tail.data])
  const heads = res.data?.columns ?? p0?.columns
  const columns = useMemo<GridColumn[]>(() => {
    const prof = new Map((p0?.columns ?? []).map((c) => [c.name, { ...c, rows: p0!.rows }]))
    return (heads ?? []).map((c, i) => ({ id: `c${i}`, name: c.name, type: c.type, profile: prof.get(c.name), issues: issues.filter((x) => x.column === c.name).map((x) => x.text) }))
  }, [heads, p0, issues])
  const rows = useMemo(() => {
    const t = find.trim().toLowerCase()
    return (res.data?.rows ?? []).map((cells, i) => ({ n: res.data!.positions[i] ?? i + 1, cells })).filter((r) => !t || r.cells.some((v) => String(v ?? '').toLowerCase().includes(t)))
  }, [res.data, find])

  const show = (q: RowQuery) => { setQuery(q); setFind(''); setView((v) => ({ ...v, sorting: [] })) }
  const open = (i: Issue) => { const id = columns.find((c) => c.name === i.column)?.id; if (id && !(narrow && i.query)) setSelected(id); if (i.query) show(i.query) }
  const setVisible = (id: string, on: boolean) => { setView((v) => ({ ...v, columnVisibility: { ...v.columnVisibility, [id]: on } })); if (!on && id === selected) setSelected(null) }
  const pin = (id: string) => setView((v) => { const now = v.columnPinning.start ?? []; return { ...v, columnPinning: { ...v.columnPinning, start: now.includes(id) ? now.filter((x) => x !== id) : [...now, id] } } })
  const total = res.data?.total ?? p0?.rows
  return {
    query, setQuery, n, setN, find, setFind, selected, setSelected, view, setView, narrow, waiting, res, profile, issues, quiet, columns, rows, show, open, setVisible, pin,
    facts: total != null && columns.length > 0 ? `${fmtNum(total)} baris, ${columns.length} kolom` : undefined,
  }
}
type Explorer = ReturnType<typeof useExplorer>

function scope(matched: number, shown: number, total: number, visible: number, searching: boolean, q: RowQuery) {
  if (searching) return `${fmtNum(visible)} dari ${fmtNum(shown)} baris yang tampil`
  if (['duplicates', 'nulls', 'where'].includes(q.strategy)) return shown < matched ? `${fmtNum(shown)} dari ${fmtNum(matched)} baris yang cocok` : `${fmtNum(matched)} dari ${fmtNum(total)} baris cocok`
  return shown < total ? `dari ${fmtNum(total)} baris` : 'semua baris'
}

/** The answer to "is this table fine?", with each problem one click from its rows. */
export function ExplorerVerdict({ ex }: { ex: Explorer }) {
  const [all, setAll] = useState(false)
  const { issues, profile, res, quiet } = ex
  if (profile.error && res.data) return <span className="text-warning">Ringkasan kolom gagal dihitung. <Button variant="link" size="sm" className="h-auto p-0 text-body" onClick={profile.reload}>Coba lagi</Button></span>
  if (quiet || !profile.data) return null
  if (!issues.length) return <span className="inline-flex items-center gap-1.5 text-success"><Check className="size-4" aria-hidden />Tidak ada yang perlu dicek</span>
  const shown = all ? issues : issues.slice(0, 3)
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <span className="inline-flex items-center gap-1.5 font-medium text-warning"><TriangleAlert className="size-4" aria-hidden />{issues.length} hal perlu dicek:</span>
      {shown.map((i) => (
        <button key={`${i.column}:${i.text}`} type="button" onClick={() => ex.open(i)} className="tap cursor-pointer border-0 bg-transparent p-0 text-left text-body text-link underline-offset-4 hover:underline">
          {i.column ? `${i.column}: ${i.text}` : i.text}
        </button>
      ))}
      {issues.length > 3 && <button type="button" onClick={() => setAll(!all)} className="tap cursor-pointer border-0 bg-transparent p-0 text-body text-t2 hover:text-t1">{all ? 'Ringkas' : `${issues.length - 3} lagi`}</button>}
    </span>
  )
}

/** Which rows, and the rows. */
export function ExplorerTable({ ex, label }: { ex: Explorer; label: string }) {
  const { query, n, find, view, res, profile, columns, rows, waiting } = ex
  const hidden = columns.filter((c) => view.columnVisibility[c.id] === false)
  const error = res.error ?? profile.error
  if (error && !res.data) return <ErrorBox error={error} onRetry={() => { res.reload(); profile.reload() }} />
  return (
    <>
      <div role="group" aria-label="Baris yang ditampilkan" className="flex flex-wrap items-center gap-2 px-4 pb-2.5 sm:px-6">
        {query.label ? (
          <span className="inline-flex h-[var(--control-h)] min-w-0 items-center gap-1 border border-t1 bg-surface pl-2.5 text-body text-t1 max-md:h-11">
            <span className="truncate">Hanya {query.label}</span>
            <Button variant="ghost" size="icon-sm" aria-label="Tampilkan semua baris lagi" onClick={() => ex.show(START)}><X /></Button>
          </span>
        ) : (
          <NativeSelect aria-label="Baris mana" className="h-[var(--control-h)] w-auto bg-surface max-md:h-11" value={query.strategy} onChange={(e) => ex.show({ strategy: e.target.value as RowQuery['strategy'] })}>
            {CHOICES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </NativeSelect>
        )}
        {query.strategy === 'where' && !query.label && <Condition onApply={(where) => ex.setQuery({ strategy: 'where', where })} />}
        <NativeSelect aria-label="Berapa baris" className="h-[var(--control-h)] w-auto bg-surface max-md:h-11" value={n} onChange={(e) => ex.setN(Number(e.target.value))}>
          {SIZES.map((k) => <option key={k} value={k}>{k} baris</option>)}
        </NativeSelect>
        <span className="text-body text-t2" role="status">{res.data ? scope(res.data.matched, res.data.rows.length, res.data.total, rows.length, !!find.trim(), query) : ''}</span>
        <span className="ml-auto flex items-center gap-2 max-md:ml-0 max-md:w-full">
          <span className="relative w-52 max-md:flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-t3" aria-hidden />
            <Input value={find} onChange={(e) => ex.setFind(e.target.value)} placeholder="Cari di baris ini" aria-label="Cari di baris yang tampil" className="h-[var(--control-h)] bg-surface pl-8 text-body max-md:h-11" />
          </span>
          <Popover>
            <PopoverTrigger asChild><Button variant="outline" size="md"><Columns3 />Kolom{hidden.length > 0 && ` (${hidden.length} disembunyikan)`}</Button></PopoverTrigger>
            <PopoverContent align="end" className="max-h-96 w-64 overflow-auto rounded-control p-2">
              <fieldset className="m-0 border-0 p-0"><legend className="sr-only">Kolom yang tampil</legend>
                {columns.map((c) => (
                  <label key={c.id} className="flex min-h-8 cursor-pointer items-center gap-2 px-2 text-body text-t1 hover:bg-raised max-md:min-h-11">
                    <Checkbox checked={view.columnVisibility[c.id] !== false} onCheckedChange={(v) => ex.setVisible(c.id, v === true)} /><span className="min-w-0 truncate">{c.name}</span>
                  </label>
                ))}
              </fieldset>
              {hidden.length > 0 && <Button variant="ghost" size="md" className="mt-1 w-full" onClick={() => ex.setView((v) => ({ ...v, columnVisibility: {} }))}>Tampilkan semua</Button>}
            </PopoverContent>
          </Popover>
        </span>
      </div>
      {res.error ? <ErrorBox error={res.error} onRetry={res.reload} />
        : waiting ? <p className="m-0 border-t px-4 py-6 text-body text-t2 sm:px-6">Tulis syarat seperti <code className="font-mono">"Qty" &lt; 0</code>, lalu tekan Terapkan.</p>
        : !res.data ? <Loading />
        : <SourceGrid columns={columns} rows={rows} selected={ex.selected} onSelect={(id) => ex.setSelected((s) => (s === id ? null : id))} view={view} onView={ex.setView} label={label} />}
    </>
  )
}

/** The column whose heading was clicked, on the right. */
export function ExplorerPanel({ ex, id }: { ex: Explorer; id: string }) {
  const c = ex.columns.find((x) => x.id === ex.selected)
  return (
    <SideBar id={id} label="ringkasan kolom" ariaLabel="Ringkasan kolom" side="right" icon={TableProperties} defaultWidth="md" open={!!c?.profile} onOpenChange={(o) => { if (!o) ex.setSelected(null) }}>
      {c?.profile && (
        <ColumnPanel key={c.id} c={c.profile} rows={ex.profile.data!.rows} pinned={(ex.view.columnPinning.start ?? []).includes(c.id)} onPin={() => ex.pin(c.id)} onHide={() => ex.setVisible(c.id, false)}
          onShow={(q) => { ex.show(q); if (ex.narrow) ex.setSelected(null) }} onClose={() => ex.setSelected(null)} />
      )}
    </SideBar>
  )
}

/** Sent on Enter or Terapkan, not on every keystroke: each one is a query. */
function Condition({ onApply }: { onApply: (v: string) => void }) {
  const [draft, setDraft] = useState('')
  return (
    <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onApply(draft.trim()) }}>
      <Input aria-label="Syarat" className="h-[var(--control-h)] w-56 bg-surface font-mono text-body max-md:h-11" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={'"Qty" < 0'} autoFocus />
      <Button type="submit" variant="outline" size="md" disabled={!draft.trim()}>Terapkan</Button>
    </form>
  )
}
