import { CircleAlert, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { setConfirmSink, type PendingConfirm } from '@/confirm'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogMedia, AlertDialogTitle,
} from '@/components/ui/alert-dialog'

/** Mount once near the app root. */
export function ConfirmHost() {
  const [cur, setCur] = useState<PendingConfirm | null>(null)
  useEffect(() => {
    setConfirmSink((p) => setCur((old) => { old?.resolve(false); return p }))
    return () => setConfirmSink(null)
  }, [])
  const done = (ok: boolean) => { cur?.resolve(ok); setCur(null) }
  const tone = cur?.tone ?? 'default'
  const Icon = tone === 'danger' ? CircleAlert : TriangleAlert
  return (
    <AlertDialog open={!!cur} onOpenChange={(o) => { if (!o) done(false) }}>
      <AlertDialogContent className="border-input bg-surface sm:max-w-md">
        <AlertDialogHeader>
          {tone !== 'default' && (
            <AlertDialogMedia className={tone === 'danger' ? 'size-10 bg-error/10 text-error' : 'size-10 bg-warning/10 text-warning'}>
              <Icon className="size-5" />
            </AlertDialogMedia>
          )}
          <AlertDialogTitle className="text-[15px]">{cur?.title}</AlertDialogTitle>
          {cur?.description && <AlertDialogDescription className="text-[13px] text-t2">{cur.description}</AlertDialogDescription>}
        </AlertDialogHeader>
        {cur?.details?.length ? (
          <ul className="m-0 list-disc space-y-1 rounded-md border bg-canvas py-2.5 pr-3 pl-7 text-[13px] text-t2">
            {cur.details.map((d) => <li key={d}>{d}</li>)}
          </ul>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel size="md">{cur?.cancelLabel ?? 'Batal'}</AlertDialogCancel>
          <AlertDialogAction size="md" variant={tone === 'danger' ? 'destructive' : 'default'} onClick={() => done(true)}>
            {cur?.confirmLabel ?? 'Lanjutkan'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
