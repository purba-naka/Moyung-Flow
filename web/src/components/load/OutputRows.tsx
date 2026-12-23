import { api } from '@/api'
import { ExplorerPanel, ExplorerTable, ExplorerVerdict, useExplorer } from '@/components/explore/TableExplorer'

/** The rows of the written file, looked through the same way as an uploaded one. */
export function OutputRows({ jobId, name, run }: { jobId: string; name: string; run?: string }) {
  const ex = useExplorer({ deps: [jobId, name, run], rows: (q) => api.outputSample(jobId, name, q), profile: () => api.outputProfile(jobId, name) })
  return (
    <div className="page-in flex min-h-0 flex-1">
      <section aria-label={`Isi ${name}`} className="flex min-w-0 flex-1 flex-col">
        <p className="m-0 flex min-h-10 flex-none flex-wrap items-center px-4 py-2 text-body sm:px-8"><ExplorerVerdict ex={ex} /></p>
        <ExplorerTable ex={ex} label={`Baris ${name}`} />
      </section>
      <ExplorerPanel ex={ex} id="output-column" />
    </div>
  )
}
