import { Suspense, useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { loadReviewQueue } from '@arna/services'
import { useServices } from '../lib/services'
import Logo from './Logo'
import { WEB_AREAS, canAccessWebArea, type WebArea } from '@arna/shared'
import { Button } from './ui'
import { useSession } from '../lib/session'
import ThemeToggle from './ThemeToggle'

const LABELS: Record<WebArea, string> = {
  today: 'Dashboard',
  insights: 'Insights',
  reports: 'Reports',
  employees: 'Employees',
  workplaces: 'Workplaces',
  schedules: 'Schedules',
  attendance: 'Attendance',
  checklists: 'Checklists',
  tasks: 'Tasks',
  leave: 'Leave',
  tickets: 'Tickets',
  performance: 'Performance',
  audit: 'Audit log',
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
  const { lastAt, online } = useLive()
  const { session, signOut } = useSession()
  const role = session!.role
  const services = useServices()
  // Correction requests waiting for a decision, shown on the Attendance link from every page.
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => loadReviewQueue(services), refetchInterval: 60_000 })
  const waiting = queue.data?.total ?? 0
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-surface/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Logo size={30} />
            <nav aria-label="Main" className="flex flex-wrap gap-1">
              {WEB_AREAS.filter((a) => canAccessWebArea(role, a)).map((a) => (
                <NavLink key={a} to={`/${a}`}
                  className={({ isActive }) =>
                    `rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-brand-soft font-semibold text-brand-ink' : 'text-slate-600 hover:bg-slate-100'}`}>
                  {LABELS[a]}
                  {a === 'attendance' && waiting > 0 && (
                    <span className="ml-1.5 rounded-full bg-red-600 px-1.5 py-0.5 text-xs font-semibold text-white" aria-label={`${waiting} requests to decide`}>{waiting}</span>
                  )}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm text-slate-600">
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-500" data-live
              title={online ? 'This page updates by itself' : 'No internet: showing the last information'}>
              <span className={`h-2 w-2 rounded-full ${online ? 'animate-pulse bg-green-500' : 'bg-amber-500'}`} aria-hidden />
              {online
                ? <>Live<span className="hidden sm:inline"> · {new Date(lastAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}</span></>
                : 'Offline'}
            </span>
            <NavLink to="/account" className="text-slate-600 underline-offset-2 hover:underline" title="My email and password">
              {role === 'admin' ? 'Admin' : 'Super User'}
            </NavLink>
            <ThemeToggle />
            <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6"><div key={location.pathname} className="arna-page"><Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}><Outlet /></Suspense></div></main>
    </div>
  )
}
