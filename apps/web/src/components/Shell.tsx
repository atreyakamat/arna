import { Suspense, useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { loadReviewQueue } from '@arna/services'
import { useServices } from '../lib/services'
import Logo from './Logo'
import { WEB_AREAS, canAccessWebArea, type WebArea } from '@arna/shared'
import { Button } from './ui'
import { useSession } from '../lib/session'
import { LiveToasts } from './LiveToasts'
import ThemeToggle from './ThemeToggle'

const LABELS: Record<WebArea, string> = {
  today: 'Dashboard',
  insights: 'Insights',
  reports: 'Reports',
  people: 'Scorecard',
  employees: 'Employees',
  workplaces: 'Workplaces',
  schedules: 'Holidays',
  attendance: 'Attendance',
  checklists: 'Checklists',
  tasks: 'Tasks',
  leave: 'Leave',
  tickets: 'Tickets',
  performance: 'Performance',
  audit: 'Audit log',
}

/** The pages kept on a phone's bottom bar; the rest are behind More. */
const PHONE_BAR: WebArea[] = ['today', 'attendance', 'checklists', 'tasks']

/** The menu in four short groups, so 13 links read at a glance. */
const GROUPS: { title: string; areas: WebArea[] }[] = [
  { title: 'Overview', areas: ['today', 'insights', 'reports'] },
  { title: 'People', areas: ['people', 'employees', 'attendance', 'leave', 'performance'] },
  { title: 'Work', areas: ['checklists', 'tasks'] },
  { title: 'Setup', areas: ['workplaces', 'schedules', 'audit'] },
]

/** Refreshes whatever is on screen the moment something changes (new check-in, decision, edit). No reloading by hand. */
function useLive() {
  const services = useServices()
  const qc = useQueryClient()
  const [lastAt, setLastAt] = useState(() => Date.now())
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    const off = services.live.subscribe(() => {
      clearTimeout(timer.current)
      timer.current = setTimeout(() => { void qc.invalidateQueries(); setLastAt(Date.now()) }, 400)
    })
    return () => { off(); clearTimeout(timer.current) }
  }, [services, qc])
  // The time shown is the last time fresh data really arrived: live events, the 30-second safety refresh, coming back to the tab.
  useEffect(() => qc.getQueryCache().subscribe((e) => {
    if (e.type === 'updated' && e.action.type === 'success') setLastAt(Date.now())
  }), [qc])
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  useEffect(() => {
    const up = () => { setOnline(true); void qc.invalidateQueries(); setLastAt(Date.now()) }
    const down = () => setOnline(false)
    window.addEventListener('online', up); window.addEventListener('offline', down)
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down) }
  }, [qc])
  return { lastAt, online }
}

export default function Shell() {
  const location = useLocation()
    // on a phone, More stays open only on the page where it was opened: choosing a page closes it
  const [moreOn, setMoreOn] = useState<string | null>(null)
  const more = moreOn === location.pathname
  const { lastAt, online } = useLive()
  const { session, signOut } = useSession()
  const role = session!.role
  const services = useServices()
  // Correction requests waiting for a decision, shown on the Attendance link from every page.
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => loadReviewQueue(services), refetchInterval: 60_000 })
  const waiting = queue.data?.total ?? 0
  // Things employees raised that are waiting on a manager, shown on the Tasks link.
  const badge = (a: WebArea) => {
    const n = a === 'attendance' ? waiting : 0
    if (n <= 0) return null
    const what = a === 'attendance' ? 'requests to decide' : 'things employees raised'
    return <span className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white" aria-label={`${n} ${what}`}>{n}</span>
  }
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm max-lg:min-h-11 max-lg:justify-center ${isActive ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`
  // closed: only the bar's pages show on a phone (the computer's side menu always shows all)
  const onPhone = (a: WebArea) => (more || PHONE_BAR.includes(a) ? '' : 'max-lg:hidden')
  const groups = GROUPS.map((g) => ({ ...g, areas: g.areas.filter((a) => WEB_AREAS.includes(a) && canAccessWebArea(role, a)) }))
    .filter((g) => g.areas.length > 0)
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-surface/85 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-2.5 sm:gap-4">
          <Logo size={30} />
          <div className="flex items-center gap-1 text-sm text-slate-600 sm:gap-2">
            <span className="mr-1 inline-flex items-center gap-1.5 text-xs text-slate-500" data-live
              title={online ? 'This page updates by itself' : 'No internet: showing the last information'}>
              <span className={`h-1.5 w-1.5 rounded-full ${online ? 'animate-pulse bg-green-500' : 'bg-amber-500'}`} aria-hidden />
              {online
                ? <span className="sr-only sm:not-sr-only">Live<span className="hidden tabular sm:inline"> {new Date(lastAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</span></span>
                : 'Offline'}
            </span>
            <NavLink to="/account" title="My email and password"
              className="inline-flex h-8 items-center whitespace-nowrap rounded-lg px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900">
              {role === 'admin' ? 'Admin' : 'Super User'}
            </NavLink>
            <ThemeToggle />
            <Button variant="secondary" className="h-8 px-3 text-xs" onClick={() => void signOut()}>Sign out</Button>
          </div>
        </div>
      </header>
      <div className="mx-auto flex max-w-7xl flex-col gap-8 px-4 py-6 max-lg:pb-28 lg:flex-row">
        <nav aria-label="Main"
          className={`fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-surface px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:sticky lg:top-[57px] lg:z-auto lg:flex lg:w-52 lg:shrink-0 lg:flex-col lg:self-start lg:border-0 lg:bg-transparent lg:px-0 lg:py-2 ${more ? 'max-lg:grid max-lg:max-h-[70vh] max-lg:grid-cols-2 max-lg:gap-1 max-lg:overflow-y-auto max-lg:rounded-t-2xl max-lg:pt-3 max-lg:shadow-2xl' : 'max-lg:flex'}`}>
          {groups.map((g) => (
            <div key={g.title} className={`lg:mb-5 lg:flex lg:flex-col lg:gap-0.5 max-lg:contents`}>
              <p className="hidden px-3 pb-1.5 text-xs font-medium text-slate-500 lg:block">{g.title}</p>
              {g.areas.map((a) => (
                <NavLink key={a} to={`/${a}`} className={(s) => `${linkClass(s)} ${onPhone(a)} ${more ? '' : 'max-lg:flex-1 max-lg:px-1 max-lg:text-xs'}`}>
                  {LABELS[a]}
                  {badge(a)}
                </NavLink>
              ))}
            </div>
          ))}
          <button type="button" aria-expanded={more} onClick={() => setMoreOn(more ? null : location.pathname)}
            className={`min-h-11 rounded-lg px-1 text-slate-600 hover:bg-slate-100 lg:hidden ${more ? 'col-span-2 text-sm font-medium' : 'flex-1 text-xs'}`}>
            {more ? 'Close' : 'More'}
          </button>
        </nav>
        <main className="min-w-0 flex-1"><div key={location.pathname} className="arna-page"><Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}><Outlet /></Suspense></div></main>
      </div>
      <LiveToasts />
    </div>
  )
}
