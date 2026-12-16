import {
  ArrowRight, Check, CircleAlert, Clock, FolderSync, Play, Power, RefreshCw, ShieldCheck,
  Settings2,
} from 'lucide-react'
import { useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { api } from '../api'
import { fmtRel, fmtTime, toast, useAction, useAsync, useNow } from '../lib'
import type { JobCtx } from '../route'
import { Callout, Empty, ErrorBox, Field, Kpi, KpiStrip, Loading, PageHeader, Section } from '../ui'
import { SideBar } from '@/components/SideBar'
import { confirm } from '@/confirm'
import { Tip } from '@/components/tip'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/utils'
import { TERM } from '../labels'
import { useRowCap } from '@/components/discovery/cap'

const RULES: [string, string][] = [
  ['File baru', 'add_file dengan role di atas'],
  ['Hash sama', 'dilewati'],
  ['Ekstensi lain', 'ditolak dan dicatat'],
  ['Rebind exact / shifted', 'buat permintaan eksekusi'],
  ['Rebind drift', 'masuk Persetujuan, eksekusi ditahan'],
]

type Filter = 'all' | 'drift' | 'refused'
type Entry = Awaited<ReturnType<typeof api.scanLog>>[number]

const code = (s: string) => <code className="rounded-sm bg-raised px-1 py-px font-mono text-caption text-t1">{s}</code>

/**
 * moyung/watch messages are English and technical. Known shapes get an Indonesian sentence with the
 * technical part as inline code; anything else is shown as-is. The original is always in the tooltip.
 */
function Detail({ text, runRequested }: { text: string; runRequested?: boolean }) {
  let rest = text
  let replaced = false
  if (rest.endsWith('; replaced by a later file in this scan')) { replaced = true; rest = rest.slice(0, -'; replaced by a later file in this scan'.length) }
  let body: ReactNode
  let m: RegExpExecArray | null
  if ((m = /^extension not in (.+)$/.exec(rest))) {
    body = <span className="inline-flex flex-wrap items-center gap-1">Ekstensi tidak diterima. Yang diterima: {m[1].split(/,\s*/).map((x) => <span key={x}>{code(x)}</span>)}</span>
  } else if (/^rebind: needs repair/.test(rest)) {
    body = <>Bentuk file berubah (drift); perlu ditinjau sebelum run. {code('rebind: needs repair')}</>
  } else if ((m = /^rebind: (exact|shifted)\b(.*)$/.exec(rest))) {
    body = <>{m[1] === 'exact' ? 'Bentuk sama persis dengan file sebelumnya' : 'Bentuk sama, posisi tabel bergeser'} {code(`rebind: ${m[1]}`)}{m[2] && <span className="text-t3">{m[2]}</span>}</>
  } else if (rest === 'no spec yet') {
    body = 'File dicatat; belum ada spec untuk dijalankan.'
  } else {
    body = <span className="font-mono text-caption">{rest}</span>
  }
  return (
    <Tip content={<span className="font-mono text-caption">{text}</span>}>
      <span tabIndex={0} className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs leading-relaxed text-t2">
        {body}
        {replaced && <span className="text-t3">· digantikan file berikutnya di scan ini</span>}
        {runRequested && <Badge variant="agent" className="h-[18px] px-1.5 text-micro"><Play />eksekusi diminta</Badge>}
      </span>
    </Tip>
  )
}

const RESULT: Record<string, { label: string; variant: 'success' | 'warning' | 'error' }> = {
  ok: { label: 'ok', variant: 'success' }, drift: { label: 'drift', variant: 'warning' }, refused: { label: 'ditolak', variant: 'error' },
}

export function AutomationPage({ job, reload }: JobCtx) {
  const log = useAsync(async () => ({ entries: await api.scanLog(job.id), now: Date.now() }), [job.id, job.watch?.last_scan])
  const settings = useAsync(() => api.settings(), [])
  const allowed = settings.data?.watch_extensions ?? []
  const w = job.watch
  const now = useNow()
  const [folder, setFolder] = useState(w?.folder ?? '')
  const [role, setRole] = useState(w?.role ?? '')
  // null = every allowed extension (saved as []); otherwise the explicit selection.
  const [picked, setPicked] = useState<string[] | null>(w?.extensions?.length ? w.extensions : null)
  const [err, setErr] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, act] = useAction()
  const [scanning, actScan] = useAction()
  const checked = picked ?? allowed
  const noneChecked = allowed.length > 0 && checked.length === 0
  const toggle = (x: string) => setPicked(checked.includes(x) ? checked.filter((y) => y !== x) : [...checked, x])

  const save = (e: FormEvent) => {
    e.preventDefault()
    setErr('')
    if (noneChecked) { setErr('Pilih minimal satu ekstensi.'); return }
    const exts = picked && picked.length < allowed.length ? picked : []
    act(async () => {
      try { await api.setWatchFull(job.id, folder.trim(), role.trim(), exts); toast(`${TERM.watchFolder} disimpan`); reload() } catch (x) { setErr((x as Error).message) }
    })
  }
  const scan = () => actScan(async () => {
    const r = await api.scan(job.id)
    toast(r.picked.length ? `${r.picked.length} file dipungut` : 'tidak ada file baru')
    reload(); log.reload()
  })
  const stop = async () => {
    if (!(await confirm({
      title: 'Hentikan pemantauan folder ini?',
      description: 'File baru di folder tidak akan dipungut lagi sampai Anda menyimpan konfigurasi lagi.',
      confirmLabel: 'Hentikan',
      tone: 'danger',
    }))) return
    act(async () => { await api.stopWatch(job.id); toast('berhenti memantau'); reload() })
  }
  const roles = [...new Set(job.files.map((f) => f.filename))]
  const entries = useMemo(() => log.data?.entries ?? [], [log.data])
  const { week, counts } = useMemo(() => ({
    week: entries.filter((e) => (log.data?.now ?? 0) - new Date(e.at).getTime() < 7 * 864e5),
    counts: { all: entries.length, drift: entries.filter((e) => e.result === 'drift').length, refused: entries.filter((e) => e.result === 'refused').length } as Record<Filter, number>,
  }), [entries, log.data?.now])
  const shown = useMemo(() => filter === 'all' ? entries : entries.filter((e) => e.result === filter), [entries, filter])
  const { visible, more } = useRowCap(shown)

  return (
    <>
      <SideBar id="automation" label="panel konfigurasi" title="Konfigurasi" icon={Settings2} defaultWidth="lg"
        actions={<Badge variant={w ? 'success' : 'neutral'} dot>{w ? 'memantau' : 'tidak memantau'}</Badge>}>
        <Section title="Cara kerja">
          <ol className="m-0 flex list-none flex-col gap-2 p-0 text-body">
            {[
              ['Ketika', 'file baru ditemukan di folder yang dipantau,'],
              ['Kemudian', 'file itu ditambahkan sebagai sumber proyek dengan role di bawah,'],
              ['Selanjutnya', 'dibuat permintaan eksekusi bila strukturnya cocok. Perubahan struktur masuk Persetujuan.'],
            ].map(([k, v], i) => (
              <li key={k} className="flex gap-2.5">
                <span className="grid size-5 flex-none place-items-center rounded-full border border-border-strong font-mono text-caption text-t2">{i + 1}</span>
                <span className="text-t2"><span className="font-medium text-t1">{k}</span> {v}</span>
              </li>
            ))}
          </ol>
        </Section>
        <Section title={TERM.trigger}>
          <form className="flex flex-col gap-4" onSubmit={save}>
            <Field label="Folder dipantau" htmlFor="watch-folder" hint="Hanya dibaca. File di folder ini tidak pernah diubah atau dihapus.">
              <Input id="watch-folder" className="font-mono" value={folder} onChange={(e) => setFolder(e.target.value)} placeholder="D:\laporan\masuk" required />
            </Field>
            <div className="flex items-start gap-3">
              <Field className="flex-1" label="Role file" htmlFor="watch-role" hint="File baru menggantikan file dengan role ini.">
                <Input id="watch-role" className="font-mono" value={role} onChange={(e) => setRole(e.target.value)} required list="roles" />
                <datalist id="roles">{roles.map((r) => <option key={r} value={r} />)}</datalist>
              </Field>
              <Field className="flex-1" label="Interval" hint="Satu nilai untuk semua job, dari server.">
                <div className="flex h-8 items-center gap-1.5 font-mono text-body text-t1"><Clock className="size-3.5 text-t3" />{settings.data?.workspace.watch_interval_s ? `${settings.data.workspace.watch_interval_s} detik` : 'mati'}</div>
              </Field>
            </div>
            <Field
              label={<span className="flex items-center gap-2">Ekstensi yang diterima<span className="font-mono text-caption font-normal text-t3">{checked.length}/{allowed.length}</span></span>}
              error={noneChecked ? 'Pilih minimal satu ekstensi.' : undefined}
              hint="Semua aktif = semua format tabel moyung."
            >
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ekstensi yang diterima">
                {allowed.map((x) => {
                  const on = checked.includes(x)
                  return (
                    <button
                      key={x}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(x)}
                      className={cn(
                        'inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2.5 font-mono text-xs transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none',
                        on ? 'border-link/40 bg-link/10 text-link hover:bg-link/15' : 'border-dashed border-input text-t3 hover:border-t3 hover:text-t2',
                      )}
                    >
                      {on && <Check className="size-3" />}{x}
                    </button>
                  )
                })}
                {allowed.length > 0 && checked.length < allowed.length && (
                  <button type="button" onClick={() => setPicked(null)} className="h-7 cursor-pointer px-1.5 text-xs text-t3 hover:text-link">Pilih semua</button>
                )}
              </div>
            </Field>
            {err && <Callout tone="error" icon={CircleAlert} role="alert">{err}</Callout>}
            <div className="flex items-center gap-2 pt-1">
              <Button size="md" type="submit" disabled={busy || noneChecked}>Simpan</Button>
              {w && (
                <Button size="md" variant="outline" type="button" onClick={stop} disabled={busy}
                  className="ml-auto border-error/35 bg-transparent text-error/90 hover:bg-error/10 hover:text-error dark:bg-transparent">
                  <Power />Hentikan pantau
                </Button>
              )}
            </div>
          </form>
        </Section>
        <Section title="Aturan" bordered={false}>
          <details>
          <summary className="cursor-pointer text-caption text-t2 hover:text-t1">Aturan teknis per kejadian</summary>
          <dl className="m-0 mt-1.5 flex flex-col gap-0.5 text-body">
            {RULES.map(([when, then]) => (
              <div key={when} className="flex items-center gap-2 rounded-md px-2 py-1">
                <dt className="w-[170px] flex-none text-t1">{when}</dt>
                <ArrowRight className="size-3.5 flex-none text-t3" aria-hidden />
                <dd className="m-0 text-xs text-t2">{then}</dd>
              </div>
            ))}
          </dl>
          </details>
          <div className="mt-2 flex items-start gap-2.5 rounded-md border border-link/25 bg-link/[0.06] px-3 py-2.5">
            <ShieldCheck className="mt-0.5 size-4 flex-none text-link" />
            <div className="min-w-0">
              <div className="text-body font-medium text-t1">Eksekusi otomatis: tidak pernah</div>
              <p className="m-0 mt-0.5 text-xs text-t2">Folder pantauan tidak bisa memulai pipeline sendiri. Ia hanya membuat permintaan eksekusi; Anda yang menekan Jalankan.</p>
            </div>
          </div>
        </Section>
      </SideBar>

      <section className="min-w-0 flex-1 overflow-auto">
        <PageHeader
          title="Aktivitas"
          description="Setiap file yang ditemukan di folder pantauan dan apa yang dilakukan terhadapnya."
          actions={
            <Tip content={!w ? 'Simpan folder dulu' : `Pindai otomatis tiap ${settings.data?.workspace.watch_interval_s ?? '-'} detik`}>
              <span tabIndex={!w ? 0 : undefined}>
                <Button size="md" variant="outline" onClick={scan} disabled={!w || scanning}>
                  <RefreshCw className={cn(scanning && 'animate-spin')} />{scanning ? 'Memindai...' : TERM.scanNow}
                </Button>
              </span>
            </Tip>
          }
        />
        {(w || entries.length > 0) && (
          <KpiStrip label="Ringkasan pantauan">
            <Kpi value={w?.last_scan ? fmtRel(w.last_scan, now) : '-'} label="pindai terakhir" hint={w?.last_scan ? fmtTime(w.last_scan) : undefined} />
            <Kpi value={String(week.filter((e) => e.result !== 'refused').length)} label="file dipungut, 7 hari" />
            <Kpi value={String(week.filter((e) => e.result === 'drift').length)} label="drift, 7 hari"
              tone={week.some((e) => e.result === 'drift') ? 'warning' : 'neutral'} />
            <Kpi value={String(week.filter((e) => e.run_requested).length)} label="eksekusi diminta, 7 hari" />
          </KpiStrip>
        )}

        <div className="px-6 pt-6 pb-6">
          <div className="mb-2.5 flex items-center gap-2">
            <h2 className="m-0 text-caption font-semibold tracking-wider text-t3 uppercase">Log pemindaian</h2>
            <div className="ml-auto inline-flex rounded-md border bg-surface p-0.5" role="group" aria-label="Filter hasil">
              {([['all', 'Semua'], ['drift', 'Drift'], ['refused', 'Ditolak']] as [Filter, string][]).map(([f, label]) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={filter === f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-control px-2 text-xs transition-colors',
                    filter === f ? 'bg-raised text-t1' : 'text-t3 hover:text-t2',
                  )}
                >
                  {label}<span className="font-mono text-micro text-t3 tabular-nums">{counts[f]}</span>
                </button>
              ))}
            </div>
          </div>
          {!!log.error && log.data && (
            <Callout tone="error" role="alert" className="mb-3 py-2 text-xs">Gagal menyegarkan log; yang tampil mungkin sudah usang. <Button variant="link" size="sm" className="h-auto p-0" onClick={log.reload}>Coba lagi</Button></Callout>
          )}
          {log.loading && !log.data ? <Loading /> : log.error && !log.data ? <ErrorBox error={log.error} onRetry={log.reload} /> : entries.length === 0 ? (
            <Empty center icon={FolderSync} title="Belum ada pemindaian">Simpan folder, lalu tekan {TERM.scanNow} atau tunggu interval server.</Empty>
          ) : (
            <div className="overflow-hidden rounded-panel border bg-surface">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent"><TableHead>waktu</TableHead><TableHead>file</TableHead><TableHead>hasil</TableHead><TableHead>keterangan</TableHead><TableHead /></TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map((e: Entry, i) => (
                    <TableRow key={`${e.at}-${e.file}-${i}`}>
                      <TableCell className="align-top">
                        <Tip content={fmtTime(e.at)}><span tabIndex={0} className="font-mono text-xs text-t3">{fmtRel(e.at, now)}</span></Tip>
                      </TableCell>
                      <TableCell className="align-top font-mono text-xs text-t1">{e.file}</TableCell>
                      <TableCell className="align-top"><Badge variant={RESULT[e.result]?.variant ?? 'neutral'} dot>{RESULT[e.result]?.label ?? e.result}</Badge></TableCell>
                      <TableCell className="whitespace-normal align-top"><Detail text={e.detail} runRequested={e.run_requested} /></TableCell>
                      <TableCell className="w-24 text-right align-top">
                        {e.result === 'drift' && (
                          <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" asChild>
                            <a className="tap inline-flex items-center gap-1" href={`#/${encodeURIComponent(job.id)}/approvals`}>Tinjau<ArrowRight className="size-3" /></a>
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {shown.length === 0 && (
                    <TableRow className="hover:bg-transparent"><TableCell colSpan={5} className="py-6 text-center text-xs text-t3">Tidak ada entri dengan hasil ini.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
              {more}
            </div>
          )}
        </div>
      </section>
    </>
  )
}
