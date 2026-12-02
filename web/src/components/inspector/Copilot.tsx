import { CircleAlert, Clock, Play, SendHorizontal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type ChatMsg } from '../../api'
import { Markdown } from '../Markdown'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { Loading } from '../../ui'
import { toastError, useAsync } from '../../lib'
import type { JobCtx } from '../../route'
import { cn } from '@/utils'

export function Copilot({ job, reload, seed }: { job: JobCtx['job']; reload: () => void; seed?: { text: string; n: number } | null }) {
  const log = useAsync(() => api.chatLog(job.id), [job.id])
  const [draft, setDraft] = useState(seed?.text ?? '')
  const seeded = useRef(seed?.n)
  useEffect(() => {
    if (seed && seed.n !== seeded.current) { seeded.current = seed.n; setDraft(seed.text) }
  }, [seed])
  const [busy, setBusy] = useState(false)
  const [local, setLocal] = useState<ChatMsg[]>([])
  const msgs = [...(log.data ?? []), ...local]
  const scroller = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
  }, [msgs.length, busy])
  const send = async (e: FormEvent) => {
    e.preventDefault()
    const text = draft.trim()
    if (!text || busy) return
    setDraft('')
    setLocal([{ role: 'user', content: text }])
    setBusy(true)
    try {
      await api.chat(job.id, text)
    } catch (x) { toastError(x) } finally {
      setBusy(false)
      setLocal([])
      log.reload()
      reload()
    }
  }
  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4" aria-live="polite" ref={scroller}>
        {log.loading && !log.data ? <Loading /> : msgs.length === 0 ? (
          <p className="m-0 text-xs text-t3">Co-pilot memakai tool moyung untuk membaca file, menulis spec, dan memvalidasi. Ia tidak menjalankan pipeline; ia meminta run dan Anda yang menekan Run.</p>
        ) : msgs.map((m, i) => (
          <div key={i} className={cn('flex flex-col gap-1', m.role === 'user' ? 'items-end' : 'items-start')}>
            <div className={cn('max-w-[90%] rounded-lg px-3 py-2 text-[13px] leading-relaxed text-t1', m.role === 'user' ? 'self-end bg-link/15 whitespace-pre-wrap' : 'self-start bg-raised')}>
              {m.role === 'user' ? m.content : m.content ? <Markdown text={m.content} /> : `(berhenti: ${m.stopped ?? 'tanpa teks'})`}
            </div>
            {m.trace && m.trace.length > 0 && (
              <details className="w-full font-mono text-[11px] text-t3">
                <summary className="cursor-pointer select-none hover:text-t2">{m.trace.length} panggilan tool{m.tokens ? `, ${m.tokens.toLocaleString('id-ID')} token` : ''}</summary>
                <div className="mt-1 flex flex-col gap-0.5 border-l pl-2">
                  {m.trace.map((t, k) => <div key={k} className="truncate"><span className={t.agent.startsWith('sub:') ? 'text-agent' : ''}>{t.agent}</span> · {t.tool} · <span>{t.result.split('\n')[0].slice(0, 80)}</span></div>)}
                </div>
              </details>
            )}
            {m.stopped === 'ask_human' && <Badge variant="warning"><Clock />Agent menunggu jawaban Anda di Persetujuan.</Badge>}
            {m.stopped === 'request_run' && <Badge variant="agent"><Play />Agent meminta run. Konfirmasi di kanvas Alur.</Badge>}
            {m.stopped === 'error' && <Badge variant="error"><CircleAlert />LLM gagal dipanggil.</Badge>}
          </div>
        ))}
        {busy && <div className="self-start rounded-lg bg-raised px-3 py-2 text-[13px] text-t3">Agent bekerja...</div>}
      </div>
      <form className="relative border-t p-3" onSubmit={send}>
        <Textarea
          className="min-h-[76px] resize-none pr-11 text-[13px]"
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e) }}
          placeholder="Tanya atau minta perubahan. Enter kirim, Shift+Enter baris baru."
          aria-label="Pesan untuk co-pilot"
          disabled={busy}
        />
        <Button type="submit" size="icon-md" className="absolute right-5 bottom-5" disabled={busy || !draft.trim()} aria-label="Kirim"><SendHorizontal /></Button>
      </form>
    </div>
  )
}
