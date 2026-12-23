import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { CircleAlert, TriangleAlert, X } from 'lucide-react'
import type { JsonSchema, NodeInfo } from '../api'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Callout, Field, NativeSelect } from '@/ui'

export interface Step { id: string; node: string; inputs: string[]; config: Record<string, unknown> }

type Kind = 'string' | 'number' | 'integer' | 'boolean' | 'enum' | 'list' | 'json'

function resolve(s: JsonSchema, root: JsonSchema): JsonSchema {
  if (s.$ref) {
    const name = s.$ref.split('/').pop() ?? ''
    return root.$defs?.[name] ?? s
  }
  if (s.anyOf) {
    const real = s.anyOf.filter((x) => x.type !== 'null')
    if (real.length === 1) return { ...resolve(real[0], root), default: s.default, description: s.description }
  }
  return s
}

function kindOf(s: JsonSchema): Kind {
  if (s.enum) return 'enum'
  if (s.type === 'boolean') return 'boolean'
  if (s.type === 'integer') return 'integer'
  if (s.type === 'number') return 'number'
  if (s.type === 'string') return 'string'
  if (s.type === 'array' && s.items && ['string', 'number', 'integer'].includes(s.items.type ?? '')) return 'list'
  return 'json'
}

/** Resolved property list per schema object; catalog schemas are stable for a load, so a form remount reuses it. */
const RESOLVED = new WeakMap<JsonSchema, [string, JsonSchema, JsonSchema][]>()
function resolvedProps(schema: JsonSchema) {
  let r = RESOLVED.get(schema)
  if (!r) { r = Object.entries(schema.properties ?? {}).map(([k, s0]) => [k, s0, resolve(s0, schema)]); RESOLVED.set(schema, r) }
  return r
}

/** A form for one step's config, built from the node's pydantic JSON schema. Fields it cannot
 * draw as a control (objects, lists of objects) are edited as JSON. Saving goes through moyung's
 * edit_spec, so every rule moyung checks still applies. */
export function NodeForm({ step, info, onSave, onDirtyChange }: {
  step: Step; info: NodeInfo; onSave: (s: Step, note: string) => Promise<string | null>; onDirtyChange?: (dirty: boolean) => void
}) {
  const props = useMemo(() => resolvedProps(info.schema), [info.schema])
  const required = new Set(info.schema.required ?? [])
  /** The step the edits started from; differs from `step` when the spec moved on underneath. */
  const [base, setBase] = useState<Step>(step)
  const [config, setConfig] = useState<Record<string, unknown>>(step.config)
  const [inputs, setInputs] = useState<string[]>(step.inputs)
  const [raw, setRaw] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const dirty = JSON.stringify(config) !== JSON.stringify(base.config) || JSON.stringify(inputs) !== JSON.stringify(base.inputs) || Object.keys(raw).length > 0
  const reset = (s: Step) => { setBase(s); setConfig(s.config); setInputs(s.inputs); setRaw({}); setErr(null) }

  const sig = (s: Step) => JSON.stringify([s.id, s.node, s.inputs, s.config])
  const [seen, setSeen] = useState(() => sig(step))
  if (sig(step) !== seen) {
    setSeen(sig(step))
    if (!dirty) reset(step)
  }
  const stale = dirty && sig(step) !== sig(base)

  useEffect(() => { onDirtyChange?.(dirty) }, [dirty, onDirtyChange])
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const set = (k: string, v: unknown) => setConfig((c) => {
    const next = { ...c }
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0 && !required.has(k))) delete next[k]
    else next[k] = v
    return next
  })

  const save = async () => {
    const merged = { ...config }
    for (const [k, text] of Object.entries(raw)) {
      if (!text.trim()) { delete merged[k]; continue }
      try { merged[k] = JSON.parse(text) } catch { setErr(`${k}: JSON tidak valid`); return }
    }
    setBusy(true)
    const saved = { ...step, inputs, config: merged }
    const e = await onSave(saved, note.trim() || `ubah ${step.node} ${step.id} dari inspector`)
    setBusy(false)
    if (e) setErr(e)
    else { reset(saved); setNote('') }
  }

  const fid = (k: string) => `nf-${step.id}-${k}`
  return (
    <div className="flex flex-col gap-3.5">
      <div className="text-xs whitespace-pre-wrap text-t3">{info.doc.split('\n')[0]}</div>
      <Field label="inputs" htmlFor={fid('_inputs')} hint={`Tabel yang dibaca step ini (${info.min_inputs}${info.max_inputs === info.min_inputs ? '' : info.max_inputs == null ? '+' : `-${info.max_inputs}`}).`}>
        <ListInput id={fid('_inputs')} value={inputs} onChange={setInputs} />
      </Field>
      {props.map(([name, s0, s]) => {
        const kind = kindOf(s)
        const v = config[name]
        const label = <span className="tabular-nums">{name}{required.has(name) ? ' *' : ''}</span>
        const hint = s0.description ?? s.description
        const id = fid(name)
        if (kind === 'boolean') {
          return (
            <div key={name} className="flex items-center gap-2">
              <Checkbox id={id} checked={v === undefined ? Boolean(s.default) : Boolean(v)} onCheckedChange={(c) => set(name, c === true)} />
              <Label htmlFor={id} className="tabular-nums text-body">{name}</Label>
              {s.default !== undefined && <span className="tabular-nums text-caption text-t3">default {String(s.default)}</span>}
            </div>
          )
        }
        return (
          <Field key={name} label={label} hint={hint} htmlFor={id}>
            {kind === 'enum' ? (
              <NativeSelect id={id} className="tabular-nums" value={v == null ? '' : String(v)} onChange={(e) => set(name, (s.enum ?? []).find((o) => String(o) === e.target.value))}>
                <option value="">{s.default != null ? `(default ${String(s.default)})` : '(kosong)'}</option>
                {(s.enum ?? []).map((o) => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
              </NativeSelect>
            ) : kind === 'list' ? (
              <ListInput id={id} value={Array.isArray(v) ? v.map(String) : []} onChange={(xs) => set(name, s.items?.type === 'string' ? xs : xs.map(Number))} />
            ) : kind === 'json' ? (
              <Textarea id={id} className="font-mono text-xs" rows={3} spellCheck={false}
                value={raw[name] ?? (v === undefined ? '' : JSON.stringify(v))}
                onChange={(e) => setRaw((r) => ({ ...r, [name]: e.target.value }))}
                placeholder={s.default !== undefined ? JSON.stringify(s.default) : 'JSON'} />
            ) : (
              <Input id={id} className="font-mono" type={kind === 'string' ? 'text' : 'number'} value={v == null ? '' : String(v)}
                placeholder={s.default != null ? `default ${String(s.default)}` : ''}
                onChange={(e) => set(name, kind === 'string' ? e.target.value : e.target.value === '' ? undefined : Number(e.target.value))} />
            )}
          </Field>
        )
      })}
      <Field label="Catatan versi" hint="moyung menyimpan setiap perubahan sebagai versi baru dengan catatan." htmlFor={fid('_note')}>
        <Input id={fid('_note')} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Apa yang diubah dan kenapa" />
      </Field>
      {stale && (
        <Callout tone="warning" icon={TriangleAlert} role="status">
          <div className="text-xs text-t1">Step ini diubah di spec (mis. oleh co-pilot) sejak Anda mulai mengedit. Perubahan Anda masih di sini; menyimpan akan menimpa versi terbaru.</div>
          <Button variant="outline" size="sm" className="mt-2" onClick={() => reset(step)}>Muat versi terbaru</Button>
        </Callout>
      )}
      {err && (
        <Callout tone="error" icon={CircleAlert} role="alert">
          <pre className="m-0 font-mono text-xs whitespace-pre-wrap text-t1">{err}</pre>
        </Callout>
      )}
      <div className="flex items-center gap-2">
        <Button size="md" onClick={save} disabled={!dirty || busy}>{busy ? 'Menyimpan...' : 'Simpan versi baru'}</Button>
        <Button variant="ghost" size="md" className="text-t2" onClick={() => reset(step)} disabled={!dirty}>Batal</Button>
      </div>
    </div>
  )
}

export function ListInput({ value, onChange, placeholder = 'ketik lalu Enter', id }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; id?: string }) {
  const [draft, setDraft] = useState('')
  const add = () => { const t = draft.trim(); if (t && !value.includes(t)) onChange([...value, t]); setDraft('') }
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add() }
    if (e.key === 'Backspace' && !draft && value.length) onChange(value.slice(0, -1))
  }
  return (
    <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-control border border-input bg-canvas px-1.5 py-1 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/40">
      {value.map((x) => (
        <span key={x} className="inline-flex items-center gap-1 rounded bg-raised py-0.5 pr-0.5 pl-1.5 tabular-nums text-xs text-t1">
          {x}
          <button type="button" className="inline-flex size-4 items-center justify-center rounded-sm text-t3 hover:bg-canvas hover:text-t1" aria-label={`hapus ${x}`} onClick={() => onChange(value.filter((y) => y !== x))}><X className="size-3" /></button>
        </span>
      ))}
      <input id={id} className="min-w-20 flex-1 border-0 bg-transparent px-1 font-mono text-body text-t1 outline-none placeholder:text-t3" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={key} onBlur={add} placeholder={value.length ? '' : placeholder} />
    </div>
  )
}
