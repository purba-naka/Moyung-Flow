import { CircleAlert, ListPlus } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Callout, Field, NativeSelect } from '@/ui'
import { api } from '../../api'
import { downstreamOf, freeName, renameOutput, renameStep, setOutput, setStep, stable, tablesOf, type Column, type Columns, type SpecShape, type Step } from '../../draft'
import { toastError, useAction } from '../../lib'
import { operation } from '../../operations'
import { AggsField, ColumnSelect, ColumnsField, ConditionField, FillsField, FormulaField, OnField, RenamesField, TypesField, WordsField, strs } from './fields'
import { FIELDS, type FieldDef } from './stepFields'

type Config = Record<string, unknown>
export type EditorProps = {
  jobId: string
  spec: SpecShape
  columns: Columns
  /** What is still wrong here, in words; `detail` is the engine's own message. */
  problem?: { text: string; detail?: string }
  set: (next: SpecShape, tag?: string) => void
  /** The thing being edited got another name. */
  onRenamed: (id: string) => void
}

/** Everything a step does, as a form. Each change goes into the draft at once. */
export default function StepEditor({ step, ...p }: EditorProps & { step: Step }) {
  const { spec, columns, set } = p
  const op = operation(step.node)
  const fields = FIELDS[step.node]
  const put = (k: string, v: unknown) => {
    const config = { ...step.config }
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete config[k]
    else config[k] = v
    set(setStep(spec, { ...step, config }), `${step.id}.${k}`)
  }
  const shown = (fields ?? []).filter((f) => !f.when || f.when(step.config))
  const more = shown.filter((f) => f.more)
  // Unfolded when it holds a choice someone made, so nothing that matters is hidden.
  const usual = op?.start?.([]) ?? {}
  const chosen = more.some((f) => step.config[f.k] !== undefined && stable(step.config[f.k]) !== stable(usual[f.k]))
  const field = (f: FieldDef) => <Setting key={f.k} f={f} step={step} columns={columns} put={put} jobId={p.jobId} spec={spec} />
  return (
    <div className="flex flex-col gap-4">
      {op && <p className="m-0 text-body text-t2">{op.about}</p>}
      <Problem problem={p.problem} />
      <Inputs step={step} spec={spec} set={set} />
      {shown.filter((f) => !f.more).map(field)}
      {!fields && <RawConfig step={step} set={(config) => set(setStep(spec, { ...step, config }), `${step.id}.json`)} />}
      {more.length > 0 && (
        <details className="fold" open={chosen || undefined}>
          <summary className="cursor-pointer text-body text-t2 hover:text-t1">Opsi lain</summary>
          <div className="flex flex-col gap-4 pt-3">{more.map(field)}</div>
        </details>
      )}
      <NameField key={step.id} label="Nama tabel hasil" value={step.id} rename={(to) => { const id = freeName(spec, to, step.id); set(renameStep(spec, step.id, id)); p.onRenamed(`step:${id}`) }} />
    </div>
  )
}

export function OutputEditor({ name, ...p }: EditorProps & { name: string }) {
  const { spec, set } = p
  const out = spec.outputs![name]
  return (
    <div className="flex flex-col gap-4">
      <Problem problem={p.problem} />
      <Field label="Tabel yang ditulis" htmlFor="out-input">
        <NativeSelect id="out-input" value={String(out.input)} onChange={(e) => set(setOutput(spec, name, { ...out, input: e.target.value }))}>
          {[...new Set([String(out.input), ...tablesOf(spec)])].map((t) => <option key={t}>{t}</option>)}
        </NativeSelect>
      </Field>
      <Field label="Jenis file" htmlFor="out-format" hint={out.load ? 'Hanya Parquet yang bisa dimuat ke database.' : 'CSV bisa dibuka di Excel. Dari Hasil, keduanya juga bisa diunduh sebagai Excel.'}>
        <NativeSelect id="out-format" value={String(out.format ?? 'parquet')} disabled={!!out.load} onChange={(e) => set(setOutput(spec, name, { ...out, format: e.target.value }))}>
          <option value="parquet">Parquet</option><option value="csv">CSV</option>
        </NativeSelect>
      </Field>
      <NameField key={name} label="Nama file" value={name} rename={(to) => { const id = freeName(spec, to, name); set(renameOutput(spec, name, id)); p.onRenamed(`out:${id}`) }} />
    </div>
  )
}

function Problem({ problem }: Pick<EditorProps, 'problem'>) {
  if (!problem) return null
  return (
    <Callout tone="warning" icon={CircleAlert} role="status">
      <span className="text-t1">{problem.text}</span>
      {problem.detail && <span className="mt-1 block text-caption break-words text-t2">{problem.detail}</span>}
    </Callout>
  )
}

/** The name is a table name everywhere it is read, so it only changes when the person is done typing. */
function NameField({ label, value, rename }: { label: string; value: string; rename: (to: string) => void }) {
  const [text, setText] = useState(value)
  const done = () => { const t = text.trim(); if (t && t !== value) rename(t); else setText(value) }
  return (
    <Field label={label} htmlFor="step-name" hint="Huruf, angka, dan garis bawah.">
      <Input id="step-name" value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done() }} />
    </Field>
  )
}

/** Which tables the step reads. A table made from this step cannot feed it. */
function Inputs({ step, spec, set }: { step: Step } & Pick<EditorProps, 'spec' | 'set'>) {
  const below = downstreamOf(spec, step.id)
  const free = tablesOf(spec).filter((t) => !below.has(t))
  const save = (inputs: string[]) => set(setStep(spec, { ...step, inputs }))
  if (step.node === 'union') {
    return (
      <Field label="Tabel yang ditumpuk">
        <div className="flex flex-col">
          {[...new Set([...step.inputs, ...free])].map((t) => (
            <label key={t} className="flex min-h-8 cursor-pointer items-center gap-2.5 text-body text-t1 max-md:min-h-11">
              <Checkbox checked={step.inputs.includes(t)} disabled={step.inputs.length === 1 && step.inputs[0] === t} onCheckedChange={() => save(step.inputs.includes(t) ? step.inputs.filter((x) => x !== t) : [...step.inputs, t])} />
              <span className="truncate">{t}</span>
            </label>
          ))}
        </div>
      </Field>
    )
  }
  const pick = (i: number, label: string) => (
    <Field label={label} htmlFor={`in-${i}`}>
      <NativeSelect id={`in-${i}`} value={step.inputs[i] ?? ''} onChange={(e) => { const next = [...step.inputs]; next[i] = e.target.value; save(next.filter(Boolean)) }}>
        {!step.inputs[i] && <option value="">Pilih tabel</option>}
        {[...new Set([...(step.inputs[i] ? [step.inputs[i]] : []), ...free])].map((t) => <option key={t}>{t}</option>)}
      </NativeSelect>
    </Field>
  )
  return step.node === 'join' ? <>{pick(0, 'Tabel pertama')}{pick(1, 'Digabung dengan')}</> : pick(0, 'Dari tabel')
}

function Setting({ f, step, columns, put, jobId, spec }: { f: FieldDef; step: Step; columns: Columns; put: (k: string, v: unknown) => void } & Pick<EditorProps, 'jobId' | 'spec'>) {
  const id = `set-${f.k}`, v = step.config[f.k]
  const cols: Column[] = columns[step.inputs[0]] ?? []
  const save = (x: unknown) => put(f.k, x)
  if (f.kind === 'flag') {
    return (
      <div className="flex flex-col gap-1">
        <label className="flex min-h-6 cursor-pointer items-center gap-2.5 text-body text-t1 max-md:min-h-11">
          <Checkbox checked={v === undefined ? !!f.def : !!v} onCheckedChange={(c) => put(f.k, c === !!f.def ? undefined : c === true)} />{f.label}
        </label>
        {f.hint && <span className="text-xs text-t3">{f.hint}</span>}
      </div>
    )
  }
  const text = v == null ? '' : String(v)
  const control = () => {
    switch (f.kind) {
      case 'number': return <Input id={id} type="number" min={1} value={text} placeholder={f.placeholder} onChange={(e) => save(e.target.value === '' ? undefined : Number(e.target.value))} />
      case 'choice': return (
        <NativeSelect id={id} value={v == null ? String(f.def ?? f.options![0][0]) : text} onChange={(e) => save(e.target.value)}>
          {v != null && !f.options!.some(([o]) => o === text) && <option value={text}>{text}</option>}
          {f.options!.map(([o, words]) => <option key={o} value={o}>{words}</option>)}
        </NativeSelect>
      )
      case 'column': return <ColumnSelect id={id} value={text} columns={cols} onChange={(x) => save(x || undefined)} />
      case 'columns': case 'sort': return <ColumnsField id={id} label={f.label} value={strs(v)} columns={cols} onChange={save} sort={f.kind === 'sort'} />
      case 'words': return <WordsField id={id} value={strs(v)} onChange={save} />
      case 'values': return <ValuesField id={id} value={v} column={String(step.config.column ?? '')} table={step.inputs[0]} onChange={save} jobId={jobId} spec={spec} />
      case 'renames': return <RenamesField value={v} columns={cols} onChange={save} />
      case 'types': return <TypesField value={v} columns={cols} onChange={save} />
      case 'fills': return <FillsField value={v} columns={cols} onChange={save} />
      case 'aggs': return <AggsField value={v} columns={cols} onChange={save} />
      case 'on': return <OnField value={v} left={cols} right={columns[step.inputs[1]] ?? []} onChange={save} />
      case 'suffixes': {
        const [a = '', b = ''] = strs(v)
        const both = (x: string, y: string) => save(x || y ? [x, y] : undefined)
        return <div className="flex gap-1.5"><Input id={id} aria-label="Akhiran tabel pertama" placeholder="_1" value={a} onChange={(e) => both(e.target.value, b)} /><Input aria-label="Akhiran tabel kedua" placeholder="_2" value={b} onChange={(e) => both(a, e.target.value)} /></div>
      }
      case 'condition': return <ConditionField key={step.id} id={id} value={text} columns={cols} onChange={save} />
      case 'formula': return <FormulaField id={id} value={text} columns={cols} onChange={save} placeholder={f.placeholder} />
      default: return <Input id={id} value={text} placeholder={f.placeholder ?? (f.def == null ? undefined : String(f.def))} onChange={(e) => save(e.target.value)} />
    }
  }
  return <Field label={f.label} hint={f.hint} htmlFor={id}>{control()}</Field>
}

/** Values that become columns: typed, or taken from the data. */
function ValuesField({ id, value, column, table, onChange, jobId, spec }: { id: string; value: unknown; column: string; table: string; onChange: (v: unknown[]) => void } & Pick<EditorProps, 'jobId' | 'spec'>) {
  const [busy, act] = useAction()
  const kept = Array.isArray(value) ? value : []
  const fromData = () => act(async () => {
    const name = freeName(spec, 'nilai_unik')
    const steps = [...(spec.steps ?? []), { id: name, node: 'group_by', inputs: [table], config: { by: [column], aggs: [{ name: '__banyak', fn: 'count_rows' }] } }]
    try {
      const got = await api.draftTable(jobId, JSON.stringify({ ...spec, steps }), name)
      onChange(got.rows.map((r) => r[0]).filter((x) => x != null))
    } catch (e) { toastError(e) }
  })
  return (
    <div className="flex flex-col gap-1.5">
      <WordsField id={id} value={kept.map(String)} onChange={(next) => onChange(next.map((x) => kept.find((k) => String(k) === x) ?? x))} />
      <Button variant="ghost" size="sm" className="-ml-2 self-start text-t2" onClick={fromData} disabled={!column || busy}><ListPlus />{busy ? 'Membaca…' : 'Ambil dari data'}</Button>
    </div>
  )
}

/** For an operation this app has no form for yet. */
function RawConfig({ step, set }: { step: Step; set: (c: Config) => void }) {
  const [text, setText] = useState(() => JSON.stringify(step.config, null, 2))
  const [bad, setBad] = useState(false)
  return (
    <Field label="Pengaturan (JSON)" htmlFor="set-raw" error={bad ? 'JSON belum lengkap' : undefined}>
      <Textarea id="set-raw" rows={8} spellCheck={false} className="font-mono text-xs" value={text} onChange={(e) => {
        setText(e.target.value)
        try { set(JSON.parse(e.target.value)); setBad(false) } catch { setBad(true) }
      }} />
    </Field>
  )
}
