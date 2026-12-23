import { useId, useState } from 'react'
import type { DataQuestion } from '@/api'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { fmtNum } from '@/lib'
import { words } from '@/plainSpec'

const AT_ONCE = 3

const ask = (q: DataQuestion) =>
  q.kind === 'code' ? `${q.term} itu apa?` : q.kind === 'sign' ? `Apa artinya kalau ${q.column} ${q.sign === '0' ? 'bernilai 0' : 'minus'}?` : `Kolom ${q.term} berisi apa?`
const seenIn = (q: DataQuestion) =>
  q.kind === 'code' ? `Ada di ${fmtNum(q.rows ?? 0)} baris kolom ${q.column}, ${q.file}`
    : `${q.seen?.length ? `Isinya seperti ${words(q.seen)}, di ` : 'Di '}${q.file}`
const example = (q: DataQuestion) => (q.kind === 'sign' ? 'misalnya: barang dikembalikan' : q.kind === 'code' ? 'misalnya: nama pabrik lengkapnya' : 'misalnya: kantor cabang')

/** What only the person knows, asked from their own files. An answer becomes a term or a rule. */
export function Questions({ list, onAnswer, onSkip }: { list: DataQuestion[]; onAnswer: (q: DataQuestion, answer: string) => void; onSkip: (q: DataQuestion) => void }) {
  if (!list.length) return null
  return (
    <section aria-labelledby="from-data" className="border-b border-border-strong px-4 py-4 sm:px-5">
      <h2 id="from-data" className="m-0 text-title font-bold text-t1">Bantu Co-pilot mengerti data ini</h2>
      <p className="m-0 mt-0.5 text-body text-t2">Hanya Anda yang tahu jawabannya. Jawab yang penting saja.</p>
      <ul className="m-0 mt-2 list-none p-0">
        {list.slice(0, AT_ONCE).map((q) => <Question key={q.key} q={q} onAnswer={onAnswer} onSkip={onSkip} />)}
      </ul>
      {list.length > AT_ONCE && <p className="m-0 mt-1 text-caption text-t3">{list.length - AT_ONCE} pertanyaan lagi setelah ini.</p>}
    </section>
  )
}

function Question({ q, onAnswer, onSkip }: { q: DataQuestion; onAnswer: (q: DataQuestion, answer: string) => void; onSkip: (q: DataQuestion) => void }) {
  const [v, setV] = useState('')
  const id = useId()
  return (
    <li className="border-t py-2.5 first:border-t-0">
      <form className="grid items-center gap-x-4 gap-y-2 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" onSubmit={(e) => { e.preventDefault(); if (v.trim()) onAnswer(q, v.trim()) }}>
        <div className="min-w-0">
          <label htmlFor={id} className="block font-medium break-words text-t1">{ask(q)}</label>
          <span id={`${id}-seen`} className="block text-caption break-words text-t2">{seenIn(q)}</span>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <Input id={id} aria-describedby={`${id}-seen`} value={v} onChange={(e) => setV(e.target.value)} placeholder={example(q)} className="h-[var(--control-h)] min-w-0 flex-1 bg-canvas text-body max-md:h-11" />
          {v.trim() ? <Button type="submit" size="md">Simpan</Button> : <Button type="button" variant="ghost" size="md" className="text-t2" aria-label={`Lewati: ${ask(q)}`} onClick={() => onSkip(q)}>Lewati</Button>}
        </div>
      </form>
    </li>
  )
}
