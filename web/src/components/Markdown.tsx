import type { ReactNode } from 'react'

/** The small part of markdown agents write: **bold**, `code`, "- " lists and blank-line
 * paragraphs. Text only; no HTML is ever parsed, so a reply cannot inject markup. */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g
  let last = 0
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const tok = m[0]
    out.push(tok.startsWith('**')
      ? <strong key={m.index}>{tok.slice(2, -2)}</strong>
      : <code key={m.index} className="rounded-sm bg-raised px-1 py-px font-mono text-xs">{tok.slice(1, -1)}</code>)
    last = m.index + tok.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = []
  let list: string[] = []
  let para: string[] = []
  const flush = () => {
    if (para.length) out.push(<p key={out.length} style={{ margin: out.length ? '6px 0 0' : 0 }}>{para.map((l, k) => <span key={k}>{k > 0 && <br />}{inline(l)}</span>)}</p>)
    if (list.length) out.push(<ul key={out.length} style={{ margin: '4px 0', paddingLeft: 18 }}>{list.map((l, k) => <li key={k}>{inline(l)}</li>)}</ul>)
    para = []
    list = []
  }
  for (const line of text.split('\n')) {
    const item = /^\s*[-*] (.*)$/.exec(line)
    if (item) {
      if (para.length) flush()
      list.push(item[1])
    } else if (!line.trim()) {
      flush()
    } else {
      if (list.length) flush()
      para.push(line)
    }
  }
  flush()
  return <>{out}</>
}
