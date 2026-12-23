import { Braces, CheckCircle2, CircleAlert } from 'lucide-react'
import { useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { confirm } from '@/confirm'
import { cn } from '@/utils'
import { api, type Job } from '../../api'
import { toast, useAction, useAsync } from '../../lib'
import { SideBar } from '../SideBar'

/** `draft`: the unsaved pipeline as it is on the canvas; saving here saves that. */
export function JsonEditor({ job, draft, onClose }: { job: Job; draft?: string; onClose: (saved: boolean) => void }) {
  const spec = useAsync(() => api.spec(job.id), [job.id])
  const [text, setText] = useState<string | null>(null)
  const [note, setNote] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, act] = useAction()
  const start = draft ?? spec.data?.text ?? ''
  const value = text ?? start
  const dirty = text !== null && text !== start
  const body = value.trim() || '{"sources": {}, "steps": [], "outputs": {}}'
  const parseError = useMemo(() => {
    if (!value.trim()) return null
    try { JSON.parse(value); return null } catch (e) { return (e as Error).message }
  }, [value])
  const lines = value.split('\n').length

  const close = async () => {
    if (!dirty || await confirm({ title: 'Buang perubahan yang belum disimpan?', description: 'Isi editor akan kembali ke spec yang tersimpan.', confirmLabel: 'Buang perubahan', tone: 'danger' })) onClose(false)
  }
  const check = () => act(async () => {
    try { setResult(await api.validate(job.id, body)) } catch (e) { setResult({ ok: false, text: (e as Error).message }) }
  })
  const save = () => {
    if (parseError || busy) return
    act(async () => {
      try {
        const r = await api.saveSpec(job.id, body, note.trim() || 'ubah spec lewat editor JSON')
        toast(String(r.text ?? 'tersimpan').split('\n')[0])
        onClose(true)
      } catch (e) { setResult({ ok: false, text: (e as Error).message }) }
    })
  }
  const format = () => { try { setText(JSON.stringify(JSON.parse(value), null, 2)) } catch (e) { setResult({ ok: false, text: `JSON tidak valid: ${(e as Error).message}` }) } }
  const onKey = (e: ReactKeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); save() }
    else if (mod && e.key === 'Enter') { e.preventDefault(); check() }
    else if (mod && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); format() }
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close() }}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(e) => { e.preventDefault(); close() }}
        onPointerDownOutside={(e) => e.preventDefault()}
        onKeyDown={onKey}
        className="flex h-[calc(100vh-48px)] w-[calc(100vw-48px)] max-w-none flex-row gap-0 overflow-hidden border-input bg-canvas p-0 sm:max-w-none"
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <DialogHeader className="flex-row items-center gap-2 space-y-0 border-b px-4 py-2.5 text-left">
            <Braces className="size-4 text-t3" />
            <DialogTitle className="text-sm font-semibold">Editor JSON spec</DialogTitle>
            <span className="tabular-nums text-xs text-t2">v{spec.data?.version ?? 0}</span>
            {dirty && <Badge variant="warning" dot>belum disimpan</Badge>}
            {parseError ? <Badge variant="error"><CircleAlert />JSON tidak valid</Badge> : value.trim() ? <Badge variant="success"><CheckCircle2 />JSON valid</Badge> : null}
            <DialogDescription className="ml-auto text-xs text-t3">Untuk bagian spec yang belum punya form</DialogDescription>
          </DialogHeader>
          <div className="relative flex min-h-0 flex-1">
            <textarea
              className="flex-1 resize-none border-0 bg-canvas p-4 font-mono text-body leading-[1.6] text-t1 outline-none"
              spellCheck={false}
              autoFocus
              value={value}
              onChange={(e) => setText(e.target.value)}
              aria-label="Spec JSON"
              aria-invalid={!!parseError}
            />
          </div>
          {parseError && <div className="border-t border-error/30 bg-error/[0.06] px-4 py-1.5 font-mono text-xs text-error" role="status">{parseError}</div>}
          <DialogFooter className="flex-row items-center gap-2 border-t bg-surface px-4 py-2.5 sm:justify-start">
            <Button variant="outline" size="md" onClick={check} disabled={busy}><CheckCircle2 />Validasi <Kbd>Ctrl ↵</Kbd></Button>
            <Button variant="ghost" size="md" className="text-t2" onClick={format} disabled={!!parseError}>Format <Kbd>Ctrl ⇧ F</Kbd></Button>
            <input
              className="h-[1.875rem] w-80 rounded-control border border-input bg-canvas px-2.5 text-xs text-t1 outline-none placeholder:text-t3 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/40"
              value={note} onChange={(e) => setNote(e.target.value)} placeholder="Catatan versi: apa yang diubah dan kenapa" aria-label="Catatan versi"
            />
            <span className="ml-auto tabular-nums text-caption whitespace-nowrap text-t3">{lines} baris</span>
            <Button variant="ghost" size="md" className="text-t2" onClick={close}>Tutup <Kbd>Esc</Kbd></Button>
            <Button size="md" onClick={save} disabled={busy || !!parseError}>
              {busy ? 'Menyimpan...' : `Simpan sebagai v${(spec.data?.version ?? 0) + 1}`} <Kbd>Ctrl S</Kbd>
            </Button>
          </DialogFooter>
        </div>
        <SideBar id="json-validation" label="hasil validasi" title="Hasil validasi" icon={CheckCircle2} defaultWidth="lg" className="order-first">
          <div className="min-h-0 flex-1 overflow-auto p-4">
            {result ? (
              <div className={cn('rounded-lg border p-3', result.ok ? 'border-success/35 bg-success/[0.06]' : 'border-error/35 bg-error/[0.06]')} role={result.ok ? undefined : 'alert'}>
                <div className={cn('mb-2 flex items-center gap-1.5 text-xs font-semibold', result.ok ? 'text-success' : 'text-error')}>
                  {result.ok ? <CheckCircle2 className="size-3.5" /> : <CircleAlert className="size-3.5" />}{result.ok ? 'Lolos' : 'Ditolak moyung'}
                </div>
                <pre className="m-0 font-mono text-xs leading-relaxed whitespace-pre-wrap text-t1">{result.text}</pre>
              </div>
            ) : (
              <p className="m-0 text-xs text-t3">Validasi memeriksa spec terhadap file tanpa menjalankannya. Pesannya langsung dari moyung.</p>
            )}
          </div>
        </SideBar>
      </DialogContent>
    </Dialog>
  )
}
