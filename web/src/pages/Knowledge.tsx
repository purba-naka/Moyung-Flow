import { SideBar } from '@/components/SideBar'
import { BookA, BookOpen, Braces, CircleHelp, FileText, Info, ListChecks, MessagesSquare, Search, Table2, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { api, type Knowledge } from '../api'
import { toast, toastError, useAsync } from '../lib'
import type { JobCtx } from '../route'
import { Callout, ErrorBox, Loading, Section } from '../ui'
import { confirm } from '@/confirm'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/utils'
import { BriefEditor, MapEditor, ReadOnlyList, RulesEditor } from '@/components/knowledge/editors'
import { Lookup } from '@/components/knowledge/Lookup'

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
    try { await api.patchKnowledge(job.id, patch); toast('pengetahuan tersimpan'); setDirty(false); k.reload() } catch (e) { toastError(e) }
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
                  <span className="block truncate text-body font-medium text-t1">{label}</span>
                  <span className="block truncate font-mono text-caption text-t3">{g}</span>
                </span>
                <Badge variant="neutral" className={cn('h-[18px] px-1.5 font-mono text-micro', count(k.data!, g) === '0' && 'opacity-40')}>{count(k.data!, g)}</Badge>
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
          <>
            {group === 'brief' && <BriefEditor value={k.data.brief} onDirty={setDirty} onSave={(brief) => save({ brief })} />}
            {group === 'glossary' && <MapEditor key="glossary" kicker="glossary" title="Istilah bisnis" keyLabel="istilah" valLabel="arti" value={k.data.glossary} onDirty={setDirty} onSave={(glossary) => save({ glossary })} />}
            {group === 'target_schema' && <MapEditor key="target_schema" kicker="target_schema" title="Schema target" keyLabel="kolom" valLabel="tipe" mono value={k.data.target_schema ?? {}} onDirty={setDirty} onSave={(m) => save({ target_schema: Object.keys(m).length ? m : null })} />}
            {group === 'rules' && <RulesEditor value={k.data.rules} onDirty={setDirty} onSave={(rules) => save({ rules })} />}
            {group === 'examples' && <ReadOnlyList kicker="examples" title="Contoh spec" empty="Belum ada contoh. Contoh dibuat oleh library, tidak diedit dari sini." rows={k.data.examples.map((e) => [e.title, e.spec])} />}
            {group === 'qa_log' && <ReadOnlyList kicker="qa_log" title="Jawaban Anda" empty="Belum ada jawaban. Jawaban pertanyaan agent di Persetujuan masuk ke sini." rows={k.data.qa_log.map((q) => [q.question, q.answer + (q.ref ? `   (ref ${q.ref})` : '')])} />}
          </>
        )}
      </section>
      <SideBar id="knowledge-right" label="pencarian dan pertanyaan" side="right" title="Pencarian & pertanyaan" icon={Search} defaultWidth="md">
        <Lookup jobId={job.id} k={k.data ?? null} />
        {job.pending.length > 0 && (
          <Section title="Pertanyaan terbuka" bordered={false}>
            <div className="flex flex-col gap-2">
              {job.pending.map((q) => (
                <Callout key={q.id} tone="agent" icon={CircleHelp}>
                  <div className="font-mono text-caption text-agent">{q.id}  {q.kind}</div>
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
