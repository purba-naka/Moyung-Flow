import { Check, ChevronRight, Copy, Download, WrapText } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { toast } from '@/lib'
import { Button } from '@/components/ui/button'
import { Tip } from '@/components/tip'
import { cn } from '@/utils'

/** A top-level block of moyung's run text: an unindented title line and its indented body. */
type LogSection = { title: string; body: string[]; history: boolean }

function splitSections(text: string): LogSection[] {
  const out: LogSection[] = []
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (!line.trim()) continue
    if (!/^\s/.test(line) || !out.length) out.push({ title: line, body: [], history: /^earlier runs\b/i.test(line) })
    else out[out.length - 1].body.push(line)
  }
  return out
}

/* Light highlighting. Order matters: the first matching rule wins for a token. */
const RULES: [RegExp, string][] = [
  [/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:[+-]\d{2}:\d{2}|Z)?$/, 'text-t3/70'],          // ISO timestamp
  [/^(?:[0-9a-f]{8,64}|drift:[0-9a-f]+)$/i, 'text-t3/70'],                      // hashes
  [/^[\w.-]+@[0-9a-f]{6,}$/i, 'text-t3'],                                        // file@hash
  [/^(?:ok|pass|passed|lolos)$/i, 'text-success'],
  [/^(?:failed|fail|error|errors|lost|refused|blocked)$/i, 'text-error'],
  [/^(?:verify|partial|explained|warn|warning|drift|excluded|skipped)$/i, 'text-warning'],
  [/^(?:run|check|wrote|values)$/i, 'text-link'],
  [/^-?\d+(?:\.\d+)?s?$/, 'text-agent'],                                         // numbers / seconds
]

function highlight(line: string): ReactNode[] {
  // Keep separators (spaces, |, :, ->, commas, parens, =) as their own tokens so layout is exact.
  const parts = line.split(/(\s+|\||->|→|:(?=\s|$)|,|\(|\)|=)/)
  return parts.map((p, i) => {
    if (!p) return null
    if (p === '|' || p === '->' || p === '→') return <span key={i} className="text-t3/60">{p}</span>
    const rule = RULES.find(([re]) => re.test(p))
    return rule ? <span key={i} className={rule[1]}>{p}</span> : p
  })
}

export function RunLog({ text, filename }: { text: string; filename: string }) {
  const [wrap, setWrap] = useState(true)
  const [copied, setCopied] = useState(false)
  const sections = useMemo(() => splitSections(text), [text])
  const [openHistory, setOpenHistory] = useState(false)

  const copy = () => navigator.clipboard?.writeText(text).then(() => {
    setCopied(true); toast('Laporan disalin'); window.setTimeout(() => setCopied(false), 1500)
  }, () => toast('Gagal menyalin', { error: true }))
  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: filename })
    a.click()
    URL.revokeObjectURL(url)
  }

  const pre = cn('m-0 px-3 font-mono text-xs leading-relaxed text-t2', wrap ? 'whitespace-pre-wrap [overflow-wrap:anywhere]' : 'overflow-x-auto whitespace-pre')

  return (
    <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border bg-canvas shadow-[var(--shadow-card)]">
      <div className="flex items-center gap-1 border-b bg-surface px-2 py-1">
        <span className="px-1 font-mono text-caption text-t3">{filename}</span>
        <span className="flex-1" />
        <Tip content={wrap ? 'Matikan wrap' : 'Wrap baris panjang'}>
          <Button variant="ghost" size="icon-sm" className="size-7 text-t2 aria-pressed:bg-raised aria-pressed:text-t1" aria-pressed={wrap} aria-label="Wrap text" onClick={() => setWrap((w) => !w)}><WrapText /></Button>
        </Tip>
        <Tip content={copied ? 'Tersalin' : 'Salin laporan'}>
          <Button variant="ghost" size="icon-sm" className="size-7 text-t2" aria-label="Salin laporan" onClick={copy}>{copied ? <Check className="text-success" /> : <Copy />}</Button>
        </Tip>
        <Tip content="Unduh .txt">
          <Button variant="ghost" size="icon-sm" className="size-7 text-t2" aria-label="Unduh laporan" onClick={download}><Download /></Button>
        </Tip>
      </div>
      <div className="flex flex-col py-2">
        {sections.map((s, i) => s.history ? (
          <div key={i} className="mt-1 border-t pt-1">
            <button
              type="button"
              onClick={() => setOpenHistory((o) => !o)}
              aria-expanded={openHistory}
              className="flex w-full cursor-pointer items-center gap-1.5 px-3 py-1 text-left font-mono text-xs text-t3 hover:text-t2"
            >
              <ChevronRight className={cn('size-3.5 transition-transform', openHistory && 'rotate-90')} />
              <span className="truncate">run sebelumnya ({s.body.length}) — sama dengan Riwayat eksekusi di kiri</span>
            </button>
            {openHistory && <pre className={cn(pre, 'pt-1')}>{[s.title, ...s.body].map((l, k) => <div key={k}>{highlight(l)}</div>)}</pre>}
          </div>
        ) : (
          <pre key={i} className={cn(pre, i > 0 && 'mt-2')}>
            {[s.title, ...s.body].map((l, k) => <div key={k} className={k === 0 ? 'font-semibold text-t1' : undefined}>{highlight(l)}</div>)}
          </pre>
        ))}
      </div>
    </div>
  )
}
