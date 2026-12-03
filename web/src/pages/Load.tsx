import { useState } from 'react'
import type { JobCtx } from '../route'
import { PageHeader, Tabs } from '../ui'
import { LoadPanel } from '@/components/load/LoadPanel'
import { MlPanel } from '@/components/load/MlPanel'

export function LoadPage(ctx: JobCtx) {
  const [tab, setTab] = useState<'load' | 'ml'>('load')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader kicker={ctx.job.id} title="Muat data" description="Buat rencana SQL untuk warehouse, catat hasilnya, atau siapkan data untuk ML." className="pb-3" />
      <Tabs value={tab} onChange={setTab} tabs={[['load', 'Muat ke warehouse'], ['ml', 'Persiapan ML']]} />
      <div className="flex min-h-0 flex-1">
        {tab === 'load' ? <LoadPanel {...ctx} /> : <MlPanel {...ctx} />}
      </div>
    </div>
  )
}
