import { NavLink, Outlet } from 'react-router'
import { WEB_AREAS, canAccessWebArea, type WebArea } from '@arna/shared'
import { Button } from './ui'
import { useSession } from '../lib/session'

const LABELS: Record<WebArea, string> = {
  insights: 'Dashboard',
  employees: 'Employees',
  workplaces: 'Workplaces',
  schedules: 'Schedules',
  attendance: 'Attendance',
  checklists: 'Checklists',
  audit: 'Audit log',
}

export default function Shell() {
  const { session, signOut } = useSession()
  const role = session!.role
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-6">
            <span className="font-semibold">Arna</span>
            <nav aria-label="Main" className="flex gap-1">
              {WEB_AREAS.filter((a) => canAccessWebArea(role, a)).map((a) => (
                <NavLink key={a} to={`/${a}`}
                  className={({ isActive }) =>
                    `rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
                  {LABELS[a]}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm text-slate-600">
            <span className="hidden sm:inline">{role === 'admin' ? 'Admin' : 'Super User'}</span>
            <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6"><Outlet /></main>
    </div>
  )
}
