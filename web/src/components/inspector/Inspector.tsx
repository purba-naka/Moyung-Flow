import { CheckCircle2, CircleAlert, Copy, Lock, MessageSquareText, Plus, Trash2, TriangleAlert } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import type { FlowNode as ApiNode, RunReport } from '../../api'
import { fmtNum } from '../../lib'
import { Status } from '../../ui'
import { Tabs } from '@/components/TabRow'
import { OVERLINE } from '../../uiStyle'
import { operation } from '../../operations'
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
  /** The form for what can be changed here; without it the settings are only shown. */
  editor?: ReactNode
  actions: { add?: (from: Element) => void; duplicate?: () => void; remove?: () => void }
  onAskCopilot: () => void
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

function NodeDetail({ node, view, report, editor, actions, onAskCopilot, suggestion }: Props & { node: ApiNode; view: FlowNodeType }) {
  const category = view.data.category ?? 'step'
  const status = view.data.status ?? 'idle'
  const check = node.kind === 'check' ? report?.checks.find((c) => c.name === node.label) : undefined
  const blockedBy = report?.blocked?.[node.label]
  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 grid size-7 flex-none place-items-center rounded-control bg-raised text-t1 [&>svg]:size-4"><NodeIcon category={category} subkind={view.data.subkind} /></span>
        <div className="min-w-0 flex-1">
          <div className="text-caption text-t2">{(category === 'step' && operation(node.kind)?.label) || CATEGORY_LABEL[category]}</div>
          <div className="text-title leading-snug font-bold break-words text-t1">{node.label}</div>
          <Status s={status} className="mt-0.5 text-caption">{stateOf(view.data)}</Status>
        </div>
      </div>
      <div className="-mx-2 -my-1 flex flex-wrap gap-0.5" role="toolbar" aria-label={`Tindakan untuk ${node.label}`}>
        {actions.add && <Button variant="ghost" size="md" className="text-t2" onClick={(e) => actions.add!(e.currentTarget)}><Plus />Tambah langkah</Button>}
        {actions.duplicate && <Button variant="ghost" size="md" className="text-t2" onClick={actions.duplicate}><Copy />Gandakan</Button>}
        {actions.remove && <Button variant="ghost" size="md" className="text-t2" onClick={actions.remove}><Trash2 />Hapus</Button>}
        <Button variant="ghost" size="md" className="text-t2" onClick={onAskCopilot}><MessageSquareText />Tanya co-pilot</Button>
      </div>
      {suggestion && <SuggestionCard {...suggestion} />}
      {(blockedBy || check) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {blockedBy && <Badge variant="neutral"><Lock />dilewati karena {blockedBy.join(', ')}</Badge>}
          {check && <Badge variant={check.passed ? 'success' : 'error'}>{check.passed ? <CheckCircle2 /> : <CircleAlert />}{check.passed ? 'lolos' : `gagal, ${fmtNum(check.bad_rows)} baris`}</Badge>}
        </div>
      )}
      {check?.message && <p className="m-0 rounded-control bg-error/10 px-3 py-2 text-body text-error">{check.message}</p>}
      <section aria-label="Konfigurasi" className="flex flex-col gap-3 pt-1">
        <h3 className={OVERLINE}>Konfigurasi</h3>
        {editor ?? <pre className="m-0 font-mono text-xs whitespace-pre-wrap text-t1">{JSON.stringify(node.data, null, 2)}</pre>}
      </section>
    </div>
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
    <section className="rounded-panel bg-warning/10 px-3.5 py-3" aria-label="Saran dari peringatan">
      <h3 className={cn(OVERLINE, 'mb-1.5 flex items-center gap-1.5 text-warning')}><TriangleAlert className="size-3.5" aria-hidden />Saran dari peringatan</h3>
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
