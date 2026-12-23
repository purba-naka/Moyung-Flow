import { Settings, Table2 } from 'lucide-react'
import type { Ref } from 'react'
import type { Job } from '../../api'
import type { Tab } from '../../route'
import { WorkflowStatus } from '../flow/WorkflowStatus'
import { ProjectSwitcher } from './ProjectSwitcher'

/** One thin line above every project page: which project, which version, how it last went, and the page's own actions. */
export function TopLine({ id, job, tab, slotRef }: { id: string; job?: Job; tab: Tab; slotRef: Ref<HTMLDivElement> }) {
  return (
    <header className="flex min-h-11 flex-none items-center gap-1 border-b bg-surface px-2 max-md:flex-wrap">
      <ProjectSwitcher current={id} />
      {job && <WorkflowStatus job={job} quiet={tab === 'runs'} />}
      {/* Always mounted: a page kept alive in the background still owns what it put here. */}
      <div ref={slotRef} hidden={tab !== 'flow'} className="ml-auto flex-none max-md:w-full" />
      <a href="#/settings" aria-label="Pengaturan" className="tap ml-auto hidden size-11 items-center justify-center text-t2 max-md:inline-flex max-md:[order:-1] max-md:ml-0"><Settings className="size-4" aria-hidden /></a>
    </header>
  )
}

/** Phones, outside a project. */
export function HomeLine({ settings }: { settings?: boolean }) {
  const cls = 'tap inline-flex h-11 items-center gap-2 px-3 text-body font-semibold text-t1 no-underline hover:no-underline'
  return (
    <header className="flex flex-none items-center border-b bg-sidebar">
      <a className={cls} href="#" aria-current={settings ? undefined : 'page'}><Table2 className="size-4" aria-hidden />Proyek</a>
      <a className={`${cls} ml-auto font-normal`} href="#/settings" aria-current={settings ? 'page' : undefined}><Settings className="size-4" aria-hidden />Pengaturan</a>
    </header>
  )
}
