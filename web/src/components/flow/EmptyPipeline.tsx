import { Braces, Check, FileUp, MessageSquareText, Plus, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/utils'
import { api, type Job } from '../../api'
import { useAsync } from '../../lib'
import { SourcePicker } from './SourcePicker'

const STEPS = ['Unggah sumber data.', 'Eksplorasi dan pahami struktur data.', 'Susun transformasi.', 'Validasi dan jalankan.']

/** First-pipeline guide: the next step depends on what the project already has. */
export function EmptyPipeline({ job, onSource, onUpload, onCopilot, onJson }: { job: Job; onSource: (name: string, source: Record<string, unknown>) => void; onUpload: () => void; onCopilot: () => void; onJson: () => void }) {
  const files = job.files.length
  const settings = useAsync(() => api.settings(), [])
  const aiProblem = settings.data && (settings.data.problems ?? []).length > 0
  const done = files > 0 ? 1 : 0
  return (
    <div className="flex h-full items-center justify-center overflow-auto p-6">
      <section className="w-full max-w-[32.5rem]" aria-labelledby="empty-pipeline-title">
        <h2 id="empty-pipeline-title" className="m-0 text-lg font-semibold text-t1">Bangun pipeline pertama Anda</h2>
        <p className="mt-1 mb-4 text-body text-t2">
          {files > 0 ? `${files} file sudah diunggah. Susun langkah pertama secara manual atau dengan bantuan Co-pilot.` : 'Proyek ini belum punya data. Mulai dengan mengunggah file sumber.'}
        </p>
        <ol className="m-0 mb-5 list-none divide-y paper p-0">
          {STEPS.map((s, i) => (
            <li key={s} className={cn('flex items-center gap-3 px-3 py-2 text-body', i === done ? 'text-t1' : 'text-t2')} aria-current={i === done ? 'step' : undefined}>
              <span className={cn('grid size-5 flex-none place-items-center rounded-full border tabular-nums text-caption',
                i < done ? 'border-success bg-success/10 text-success' : i === done ? 'border-[var(--primary)] text-[var(--primary)]' : 'border-border-strong text-t3')}>
                {i < done ? <Check className="size-3" aria-label="selesai" /> : i + 1}
              </span>
              {s}
            </li>
          ))}
        </ol>
        {files === 0 ? (
          <div className="flex flex-wrap gap-2">
            <Button size="md" onClick={onUpload}><FileUp />Unggah data</Button>
            <Button variant="ghost" size="md" className="text-t2" onClick={onJson}><Braces />Tulis spec sebagai JSON</Button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <SourcePicker job={job} onAdd={onSource}><Button size="md"><Plus />Susun sendiri</Button></SourcePicker>
            <Button variant="outline" size="md" onClick={onCopilot}><MessageSquareText />Susun dengan Co-pilot</Button>
            <Button variant="ghost" size="md" className="text-t2" onClick={onUpload}>Periksa data</Button>
            <Button variant="ghost" size="md" className="text-t2" onClick={onJson}><Braces />Tulis spec sebagai JSON</Button>
          </div>
        )}
        {aiProblem && (
          <p className="mt-4 flex items-start gap-2 text-caption text-t2">
            <TriangleAlert className="mt-0.5 size-3.5 flex-none text-warning" aria-hidden />
            <span>Co-pilot mungkin tidak berjalan: konfigurasi model bermasalah. <a href="#/settings">Buka Pengaturan</a>. Edit JSON tetap bisa dipakai tanpa AI.</span>
          </p>
        )}
      </section>
    </div>
  )
}
