import {
  BookOpen, FileOutput, FileSearch, FolderSync, History, Moon, PanelLeftClose, PanelLeftOpen, Settings, ShieldCheck, Sun, Table2, Workflow, type LucideIcon,
} from 'lucide-react'
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { Tip } from '@/components/tip'
import { cn } from '@/utils'
import { useStoredFlag } from '../../lib'
import { TABS, TAB_GROUPS, type Tab } from '../../route'
import { useTheme } from '../../theme'

const TAB_ICON: Record<Tab, LucideIcon> = {
  flow: Workflow, discovery: FileSearch, runs: History, approvals: ShieldCheck,
  knowledge: BookOpen, automation: FolderSync, load: FileOutput,
}
const LABEL = Object.fromEntries(TABS) as Record<Tab, string>
/** Below this window width the rail starts collapsed, until the user chooses. */
const ROOMY = 1100

function PendingCount({ n, className }: { n: number; className?: string }) {
  return <span className={cn('grid h-5 min-w-5 place-items-center rounded-full bg-warning px-1.5 text-caption leading-none font-semibold text-surface tabular-nums', className)} aria-hidden>{n}</span>
}

function PendingText({ n }: { n: number }) {
  return n > 0 ? <span id="nav-pending" className="sr-only">Menunggu {n} persetujuan</span> : null
}

/** Replaceable brand mark: the final logo is not approved yet, swap this component only. */
function BrandMark({ open }: { open: boolean }) {
  return (
    <a className={cn('tap flex h-12 flex-none items-center gap-2 text-t1 no-underline hover:no-underline', open ? 'px-5' : 'justify-center')} href="#" aria-label="Moyung Flow, ke daftar proyek">
      {open ? <span className="text-title font-bold tracking-tight">Moyung Flow</span> : <Table2 className="size-6" aria-hidden />}
    </a>
  )
}

type Target = { href: string; current?: boolean; describedBy?: string } | { onClick: () => void; name: string }

/** One rail line. Open: words only. Collapsed: an icon with the same words in a tooltip. */
function RailItem({ open, label, icon: Icon, children, to }: { open: boolean; label: string; icon: LucideIcon; children?: ReactNode; to: Target }) {
  const cls = cn('tap relative flex h-9 w-full flex-none cursor-pointer items-center rounded-control border-0 bg-transparent text-left text-sm text-t2 no-underline transition-colors hover:bg-surface/60 hover:text-t1 hover:no-underline',
    open ? 'px-3' : 'justify-center')
  const inner = open
    ? <><span className="flex-1 truncate">{label}</span>{children}</>
    : <><Icon className="size-5" aria-hidden /><span className="sr-only">{label}</span>{children}</>
  const el = 'href' in to ? (
    <a href={to.href} aria-current={to.current ? 'page' : undefined} aria-describedby={to.describedBy}
      className={cn(cls, to.current && 'bg-surface font-bold text-t1 shadow-[var(--shadow-card)] hover:bg-surface')}>{inner}</a>
  ) : <button type="button" onClick={to.onClick} aria-label={to.name} className={cls}>{inner}</button>
  return open ? el : <Tip content={label} side="right">{el}</Tip>
}

/** The app's navigation: quiet words on the desk colour, grouped by stage of work. */
export function Rail({ job, tab, settings, pending = 0, user }: { job?: string; tab?: Tab; settings?: boolean; pending?: number; user?: string }) {
  const [stored, setStored] = useStoredFlag('rail')
  const open = stored ?? window.innerWidth >= ROOMY
  const [theme, toggleTheme] = useTheme()
  const dark = theme === 'dark'
  return (
    <div className={cn('flex flex-none flex-col bg-sidebar', open ? 'w-[11.5rem]' : 'w-14')}>
      <BrandMark open={open} />
      <div className="scrollbar-none flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pt-2">
        {job ? (
          <nav aria-label="Halaman proyek" className="flex flex-col gap-3">
            {TAB_GROUPS.map(([group, tabs]) => (
              <div key={group} role="group" aria-label={group} className={cn('flex flex-col', !open && 'pt-1 first:pt-0')}>
                {open && <span className="px-3 pb-1 text-caption text-t3" aria-hidden>{group}</span>}
                {tabs.map((t) => {
                  const waiting = t === 'approvals' && pending > 0
                  return (
                    <RailItem key={t} open={open} label={LABEL[t]} icon={TAB_ICON[t]}
                      to={{ href: `#/${encodeURIComponent(job)}/${t}`, current: t === tab, describedBy: waiting ? 'nav-pending' : undefined }}>
                      {waiting && <PendingCount n={pending} className={open ? '' : 'absolute top-0 right-0'} />}
                    </RailItem>
                  )
                })}
              </div>
            ))}
            <PendingText n={pending} />
          </nav>
        ) : <RailItem open={open} label="Proyek" icon={Table2} to={{ href: '#', current: !settings }} />}
      </div>
      <div className="flex flex-none flex-col p-2">
        <RailItem open={open} label="Pengaturan" icon={Settings} to={{ href: '#/settings', current: settings }} />
        <RailItem open={open} label={dark ? 'Tema terang' : 'Tema gelap'} icon={dark ? Sun : Moon} to={{ onClick: toggleTheme, name: dark ? 'Ganti ke tema terang' : 'Ganti ke tema gelap' }} />
        <RailItem open={open} label={open ? 'Ciutkan' : 'Lebarkan menu'} icon={open ? PanelLeftClose : PanelLeftOpen} to={{ onClick: () => setStored(!open), name: open ? 'Ciutkan menu' : 'Lebarkan menu' }} />
        {user && (
          <Tip content={`Masuk sebagai ${user}`} side="right">
            <span tabIndex={0} role="img" aria-label={`Masuk sebagai ${user}`} className={cn('mt-1 flex h-7 items-center text-caption text-t3', open ? 'px-3' : 'justify-center font-semibold')}>
              <span className="truncate">{open ? user : user.slice(0, 1).toUpperCase()}</span>
            </span>
          </Tip>
        )}
      </div>
    </div>
  )
}

/** Phones: the same pages as a scrollable row of words under the top line. */
export function PageRow({ job, tab, pending }: { job: string; tab?: Tab; pending: number }) {
  const ref = useRef<HTMLElement>(null)
  const mark = useCallback(() => {
    const el = ref.current
    if (!el) return
    el.toggleAttribute('data-more-left', el.scrollLeft > 1)
    el.toggleAttribute('data-more-right', el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
  }, [])
  useEffect(() => {
    ref.current?.querySelector('[aria-current=page]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    mark()
  }, [tab, pending, mark])
  useEffect(() => {
    window.addEventListener('resize', mark)
    document.fonts?.ready.then(mark)
    return () => window.removeEventListener('resize', mark)
  }, [mark])
  return (
    <nav ref={ref} onScroll={mark} aria-label="Halaman proyek" className="nav-scroll scrollbar-none flex h-[2.8125rem] flex-none items-stretch overflow-x-auto bg-sidebar px-1">
      {TABS.map(([t, label]) => {
        const waiting = t === 'approvals' && pending > 0
        return (
          <a key={t} href={`#/${encodeURIComponent(job)}/${t}`} aria-current={t === tab ? 'page' : undefined} aria-describedby={waiting ? 'nav-pending' : undefined}
            className="relative isolate flex min-w-11 flex-none scroll-mx-8 items-center justify-center gap-1.5 px-2.5 text-body whitespace-nowrap text-t2 no-underline hover:no-underline aria-[current=page]:font-bold aria-[current=page]:text-t1 aria-[current=page]:before:absolute aria-[current=page]:before:inset-x-0.5 aria-[current=page]:before:inset-y-1 aria-[current=page]:before:-z-10 aria-[current=page]:before:rounded-control aria-[current=page]:before:bg-surface aria-[current=page]:before:shadow-[var(--shadow-card)]">
            {label}
            {waiting && <PendingCount n={pending} />}
          </a>
        )
      })}
      <PendingText n={pending} />
    </nav>
  )
}
