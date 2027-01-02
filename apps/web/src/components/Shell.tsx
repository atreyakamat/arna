import { Suspense, useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { loadReviewQueue } from '@arna/services'
import { useServices } from '../lib/services'
import Logo from './Logo'
import { WEB_SECTIONS, webSectionOf, type WebArea, type WebSection } from '@arna/shared'
import { Button } from './ui'
import { useSession } from '../lib/session'
import { LiveToasts } from './LiveToasts'
import ThemeToggle from './ThemeToggle'

const SECTION_LABEL: Record<WebSection, string> = { today: 'Today', tasks: 'Tasks', people: 'People', pay: 'Pay', settings: 'Settings' }
const TABS: WebSection[] = ['today', 'tasks', 'people', 'pay']
/** The name of each page inside its tab. */
const LABELS: Partial<Record<WebArea, string>> = {
  today: 'Dashboard', attendance: 'Attendance',
  tasks: 'One-time tasks', checklists: 'Checklists', reports: 'Work report',
  people: 'Scorecard', employees: 'Team', leave: 'Leave',
}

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
  const area = location.pathname.split('/')[1] ?? ''
  const section = webSectionOf(area)
  const pages = section ? WEB_SECTIONS[section].pages : []
  // a page reached from inside another one says where it belongs
  const inside = section !== null && (WEB_SECTIONS[section].inside as string[]).includes(area)
  // one person's month is opened from the scorecard, although its address is under Team
  const personMonth = /^\/employees\/[^/]+\/summary/.test(location.pathname)
  const { lastAt, online } = useLive()
  const { session, signOut } = useSession()
  const role = session!.role
  const services = useServices()
  // Correction requests waiting for a decision, shown on the Attendance link from every page.
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => loadReviewQueue(services), refetchInterval: 60_000 })
  const waiting = queue.data?.total ?? 0
  const count = (n: number) => (n > 0
    ? <span className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white" aria-label={`${n} requests to decide`}>{n}</span>
    : null)
  const tabClass = (on: boolean) =>
    `flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm max-lg:flex-1 max-lg:justify-center lg:min-h-0 ${on ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`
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
            <NavLink to="/settings" title="Settings" aria-label="Settings"
              className={`inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-slate-100 hover:text-slate-900 ${section === 'settings' ? 'bg-brand-soft text-brand-ink' : 'text-slate-600'}`}>
              <svg aria-hidden viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3.2" /><path d="M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5-2-3.4-2.3 1a7.6 7.6 0 0 0-2.6-1.5L14.100 2.600h-4.200l-.4 2.500a7.600 7.600 0 0 0-2.600 1.500l-2.300-1-2 3.400 2 1.500a7.600 7.600 0 0 0 0 3l-2 1.500 2 3.400 2.300-1a7.600 7.600 0 0 0 2.600 1.500l.4 2.500h4.200l.4-2.500a7.600 7.600 0 0 0 2.600-1.500l2.300 1 2-3.400z" /></svg>
            </NavLink>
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
          className="fixed inset-x-0 bottom-0 z-30 flex gap-1 border-t border-slate-200 bg-surface px-2 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom))] lg:sticky lg:top-[57px] lg:z-auto lg:w-40 lg:shrink-0 lg:flex-col lg:self-start lg:border-0 lg:bg-transparent lg:px-0 lg:py-2">
          {TABS.map((t) => (
            <Link key={t} to={`/${WEB_SECTIONS[t].home}`} aria-current={section === t ? (area === WEB_SECTIONS[t].home ? 'page' : 'true') : undefined} className={tabClass(section === t)}>
              {SECTION_LABEL[t]}
              {t === 'today' && count(waiting)}
            </Link>
          ))}
        </nav>
        <main className="min-w-0 flex-1">
          {pages.length > 0 && (
            <nav aria-label={`${SECTION_LABEL[section!]} pages`} className="mb-5 flex flex-wrap gap-1 border-b border-slate-200 print:hidden">
              {pages.map((a) => (
                <NavLink key={a} to={`/${a}`} className={({ isActive }) =>
                  `-mb-px inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-sm lg:min-h-9 ${(a === 'people' ? isActive || personMonth : isActive && !personMonth) ? 'border-brand font-semibold text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-900'}`}>
                  {LABELS[a]}
                  {a === 'attendance' && count(waiting)}
                </NavLink>
              ))}
            </nav>
          )}
          {inside && section === 'settings' && <p className="mb-3 text-sm print:hidden"><Link to="/settings" className="text-slate-600 underline">← Settings</Link></p>}
          <div key={location.pathname} className="arna-page"><Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}><Outlet /></Suspense></div>
        </main>
      </div>
      <LiveToasts />
    </div>
  )
}
