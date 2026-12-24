import { Copy, Plus, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Tip } from '@/components/tip'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import type { FlowNode as ApiNode, RunReport } from '../../api'
import { fmtNum } from '../../lib'
import { Status } from '../../ui'
import { Tabs } from '@/components/TabRow'
import { OVERLINE } from '../../uiStyle'
import { operation } from '../../operations'
import { plain } from '../../plainSpec'
import { checkFinding } from '../../runModel'
import { effect, type Target } from '../../sendModel'
import { exactRule } from '../../specChanges'
import { PROP } from '../flow/Prop'
import { CATEGORY_LABEL, NodeIcon, stateOf, type FlowNodeType } from '../FlowNode'
import { CopilotSlot } from '../copilot/slot'

export type InspectorTab = 'detail' | 'copilot'

type Props = {
  tab: InspectorTab
  onTab: (t: InspectorTab) => void
  node?: ApiNode
  /** The same node as drawn on the canvas: category and state already derived. */
  view?: FlowNodeType
  report: RunReport | null
  /** The uploaded file a source reads now. */
  file?: string
  /** The name as something that can be changed in place; without it the name is only shown. */
  title?: ReactNode
  /** The form for what can be changed here; without it the settings are only shown. */
  editor?: ReactNode
  actions: { add?: (from: Element) => void; duplicate?: () => void; remove?: () => void }
  copilot: ReactNode
  requests: number
  extra?: ReactNode
  /** A fix proposed by a run warning for this node, ready to apply. */
  suggestion?: SuggestionView
}

export type SuggestionView = {
  title: string; impact?: string; label: string; preview: string; error?: string
  onApply: () => Promise<string | null>; onDismiss: () => void
}

/** The right-hand panel: how the selected node is configured, or the co-pilot. Its data is in the panel under the canvas. */
export function Inspector(p: Props) {
  const { node, view, tab } = p
  const [copilotOpened, setCopilotOpened] = useState(tab === 'copilot')
  if (tab === 'copilot' && !copilotOpened) setCopilotOpened(true)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <CopilotSlot.Provider value={slot}>
      <Tabs
        value={tab}
        onChange={p.onTab}
        className="md:[&_[data-slot=tabs-list]]:h-10 md:[&_[role=tab]]:h-7"
        extra={<div className="ml-auto flex items-center gap-0.5"><span ref={setSlot} className={tab === 'copilot' ? 'contents' : 'hidden'} />{p.extra}</div>}
        tabs={[
          ['detail', 'Detail'],
          ['copilot', <>Co-pilot{p.requests > 0 && <Badge variant="agent" className="h-[1.125rem] px-1.5 text-caption">{p.requests}</Badge>}</>],
        ]}
      />
      <div className="min-h-0 flex-1 overflow-auto">
        {copilotOpened && <div className="h-full" hidden={tab !== 'copilot'}>{p.copilot}</div>}
        <div hidden={tab === 'copilot'}>
          {node && view ? <NodeDetail {...p} node={node} view={view} /> : <p className="m-0 p-4 text-body text-t2">Pilih node di kanvas untuk melihat konfigurasinya.</p>}
        </div>
      </div>
    </CopilotSlot.Provider>
  )
}

const Act = ({ label, icon: Icon, onClick }: { label: string; icon: LucideIcon; onClick: (from: Element) => void }) => (
  <Tip content={label}><Button variant="ghost" size="icon-md" className="text-t2" aria-label={label} onClick={(e) => onClick(e.currentTarget)}><Icon /></Button></Tip>
)

/** What the node made in the last run, or why it made nothing: one line under its name. */
function outcome(view: FlowNodeType, check?: { passed: boolean; bad_rows: number }) {
  const d = view.data
  if (check) return check.passed ? 'lolos' : `gagal, ${fmtNum(check.bad_rows)} baris`
  if (d.status !== 'ok' || d.rows == null) return stateOf(d)
  return d.delta && d.inputs !== 2 && d.delta.from !== d.delta.to ? `${fmtNum(d.delta.to)} dari ${fmtNum(d.delta.from)} baris` : `${fmtNum(d.rows)} baris`
}

function NodeDetail({ node, view, report, file, title, editor, actions, suggestion }: Props & { node: ApiNode; view: FlowNodeType }) {
  const category = view.data.category ?? 'step'
  const check = node.kind === 'check' ? report?.checks.find((c) => c.name === node.label) : undefined
  const blockedBy = report?.blocked?.[node.label]
  const op = category === 'step' ? operation(node.kind) : undefined
  const kind = <span className="truncate" tabIndex={op ? 0 : undefined}>{op?.label ?? CATEGORY_LABEL[category]}</span>
  return (
    <div className="side flex flex-col gap-3 px-4 pt-0.5 pb-4">
      <header>
        <div className="flex items-center gap-2">
          <span className="grid size-5 flex-none place-items-center text-t1 [&>svg]:size-4.5"><NodeIcon category={category} subkind={view.data.subkind} /></span>
          <div className="min-w-0 flex-1">{title ?? <div className="text-sm leading-7 font-bold break-words text-t1">{node.label}</div>}</div>
          <div className="-mr-1.5 flex flex-none" role="toolbar" aria-label={`Tindakan untuk ${node.label}`}>
            {actions.add && <Act label="Tambah langkah" icon={Plus} onClick={actions.add} />}
            {actions.duplicate && <Act label="Gandakan" icon={Copy} onClick={actions.duplicate} />}
            {actions.remove && <Act label="Hapus" icon={Trash2} onClick={actions.remove} />}
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 pl-7 text-caption text-t2">
          {op ? <Tip content={op.about}>{kind}</Tip> : kind}
          <Status s={check ? (check.passed ? 'ok' : 'failed') : view.data.status ?? 'idle'} className="text-caption">{outcome(view, check)}</Status>
        </div>
      </header>
      {suggestion && <SuggestionCard {...suggestion} />}
      {blockedBy && <p className="m-0 text-body text-t2">Tidak ditulis karena <b className="font-medium text-error">{blockedBy.join(', ')}</b> gagal.</p>}
      <section aria-label="Konfigurasi">{editor ?? <Settings node={node} file={file} written={report?.outputs.find((o) => `load:${o.name}` === node.id)?.rows} />}</section>
      {check?.message && !check.passed && <p className="m-0 text-body break-words text-error" title={check.message}>{checkFinding(check.message)}</p>}
    </div>
  )
}

/** A node without a form: what it does in a sentence, then only the settings the sentence leaves out. */
function Settings({ node, file, written }: { node: ApiNode; file?: string; written?: number }) {
  const { kind, ...raw } = node.data
  const say = (text: string) => <p className="m-0 text-body text-t1">{text}</p>
  if (node.zone === 'load') return say(effect(node.data as Target, written == null ? 'Semua' : fmtNum(written)))
  if (node.kind === 'check') {
    return (
      <div className="flex flex-col gap-1">
        {say(plain({ section: 'checks', name: node.label, kind: String(kind ?? ''), raw }))}
        <p className="m-0 text-body text-t2">{raw.severity === 'warn' ? 'Kalau gagal, hanya diperingatkan.' : 'Kalau gagal, output yang memakainya tidak ditulis.'}</p>
      </div>
    )
  }
  const { file_role: _role, ...rest } = raw
  const lines: { key: string; label: string; after?: string }[] = exactRule({ kind: String(kind ?? node.kind), raw: node.zone === 'ingest' ? rest : raw })
  if (file) lines.unshift({ key: 'file', label: 'File', after: file })
  if (!lines.length) return say(plain({ section: 'sources', name: node.label, kind: '', raw }))
  return (
    <dl className={cn(PROP, 'm-0 gap-y-1 text-body')}>
      {lines.map((l) => <div key={l.key} className="contents"><dt className="break-words text-t2 first-letter:uppercase">{l.label}</dt><dd className="m-0 min-w-0 break-words text-t1">{l.after}</dd></div>)}
    </dl>
  )
}

function SuggestionCard({ title, impact, label, preview, error, onApply, onDismiss }: SuggestionView) {
  const [busy, setBusy] = useState(false)
  const [fail, setFail] = useState<string | null>(null)
  const apply = async () => {
    setBusy(true)
    setFail(await onApply())
    setBusy(false)
  }
  return (
    <section className="rounded-control bg-warning/10 px-3 py-2" aria-label="Saran dari peringatan">
      <h3 className={cn(OVERLINE, 'mb-1 flex items-center gap-1.5 text-warning')}><TriangleAlert className="size-3.5" aria-hidden />Saran dari peringatan</h3>
      <div className="text-body font-medium text-t1">{title}</div>
      {impact && <div className="mt-0.5 text-xs text-t2">{impact}</div>}
      {preview && <pre className="m-0 mt-2 max-h-40 overflow-auto rounded-md bg-canvas p-2 font-mono text-caption whitespace-pre-wrap text-t1" aria-label="Perubahan yang diusulkan">{preview}</pre>}
      {(error || fail) && <div role="alert" className="mt-2 text-xs text-error">{error ?? fail}</div>}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button size="md" onClick={apply} disabled={busy || !!error}>{busy ? 'Menyimpan...' : label}</Button>
        <Button variant="ghost" size="md" className="text-t2" onClick={onDismiss}>Abaikan</Button>
        <span className="text-caption text-t3">Disimpan sebagai versi spec baru</span>
      </div>
    </section>
  )
}
