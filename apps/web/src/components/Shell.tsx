import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { loadReviewQueue } from '@arna/services'
import { useServices } from '../lib/services'
import { WEB_AREAS, canAccessWebArea, type WebArea } from '@arna/shared'
import { Button } from './ui'
import { useSession } from '../lib/session'

const LABELS: Record<WebArea, string> = {
  today: 'Dashboard',
  insights: 'Insights',
  employees: 'Employees',
  workplaces: 'Workplaces',
  schedules: 'Schedules',
  attendance: 'Attendance',
  checklists: 'Checklists',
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
  return lastAt
}

export default function Shell() {
  const lastAt = useLive()
  const { session, signOut } = useSession()
  const role = session!.role
  const services = useServices()
  // Correction requests waiting for a decision, shown on the Attendance link from every page.
  const queue = useQuery({ queryKey: ['review-queue'], queryFn: () => loadReviewQueue(services), refetchInterval: 60_000 })
  const waiting = queue.data?.total ?? 0
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-6">
            <span className="font-semibold text-brand">Arna</span>
            <nav aria-label="Main" className="flex gap-1">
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
            <span className="hidden items-center gap-1.5 text-xs text-slate-500 md:inline-flex" title="This page updates by itself">
              <span className="h-2 w-2 animate-pulse rounded-full bg-green-500" aria-hidden />Live · {new Date(lastAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })}
            </span>
            <span className="hidden sm:inline">{role === 'admin' ? 'Admin' : 'Super User'}</span>
            <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6"><Outlet /></main>
    </div>
  )
}
