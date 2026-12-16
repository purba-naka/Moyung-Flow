import { useState } from 'react'
import type { JobCtx } from '../route'
import { PageHeader, Tabs } from '../ui'
import { LoadPanel } from '@/components/load/LoadPanel'
import { MlPanel } from '@/components/load/MlPanel'
import { OutputsPanel } from '@/components/load/OutputsPanel'

type Tab = 'outputs' | 'load' | 'ml'

export function LoadPage(ctx: JobCtx) {
  // A pending load decision or an existing plan means the user is here for the warehouse.
  const loadWork = ctx.gates.some((g) => g.checkpoint === 'before_load') || !!ctx.job.planned || ctx.job.loads.length > 0
  const [tab, setTab] = useState<Tab>(loadWork ? 'load' : 'outputs')
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PageHeader title="Muat & ML" description="Lihat hasil data, buat rencana SQL untuk warehouse dan catat hasilnya, atau siapkan data untuk ML." className="border-b-0 pb-2" />
      <Tabs value={tab} onChange={setTab} tabs={[['outputs', 'Hasil data'], ['load', 'Muat ke warehouse'], ['ml', 'Persiapan ML']]} page />
      <div className="flex min-h-0 flex-1">
        {tab === 'outputs' ? <OutputsPanel {...ctx} /> : tab === 'load' ? <LoadPanel {...ctx} /> : <MlPanel {...ctx} />}
      </div>
    </div>
  )
}
