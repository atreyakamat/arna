import { lazy } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router'
import { canUseWeb } from '@arna/shared'
import Shell from './components/Shell'
import { useSession } from './lib/session'
import ChangePassword from './pages/ChangePassword'
import Mfa from './pages/Mfa'
import MobileOnly from './pages/MobileOnly'
import SignIn from './pages/SignIn'

// Signed-in pages load only when opened (Shell shows a short loading line meanwhile), so the first visit downloads far less code.
const Today = lazy(() => import('./pages/Today'))
const People = lazy(() => import('./pages/People'))
const Insights = lazy(() => import('./pages/Insights'))
const Reports = lazy(() => import('./pages/Reports'))
const Employees = lazy(() => import('./pages/Employees'))
const EmployeeDetails = lazy(() => import('./pages/EmployeeDetails'))
const EmployeeSummary = lazy(() => import('./pages/EmployeeSummary'))
const Attendance = lazy(() => import('./pages/Attendance'))
const Checklists = lazy(() => import('./pages/Checklists'))
const Tasks = lazy(() => import('./pages/Tasks'))
const Leave = lazy(() => import('./pages/Leave'))
const Performance = lazy(() => import('./pages/Performance'))
const Pay = lazy(() => import('./pages/Pay'))
const Settings = lazy(() => import('./pages/Settings'))
const Rules = lazy(() => import('./pages/Rules'))
const Workplaces = lazy(() => import('./pages/Workplaces'))
const Schedules = lazy(() => import('./pages/Schedules'))
const Audit = lazy(() => import('./pages/Audit'))
const Account = lazy(() => import('./pages/Account'))

/** Areas only the Admin may open. Typing the address is turned away too, not just hidden in the menu. */
function AdminOnly({ children }: { children: React.ReactNode }) {
  const { session } = useSession()
  return session?.role === 'admin' ? <>{children}</> : <Navigate to="/today" replace />
}

/** Salary, penalties, pay and settings left Performance for Pay and Settings (2 Jan 2027). Old links still open them. */
function OldPerformance() {
  const { search } = useLocation()
  const params = new URLSearchParams(search)
  const tab = params.get('tab')
  if (tab === 'settings') return <Navigate to="/settings/rules" replace />
  if (tab === 'salary' || tab === 'adjustments' || tab === 'rates') return <Navigate to={tab === 'salary' ? '/pay' : `/pay?tab=${tab}`} replace />
  return <Performance />
}

export default function App() {
  const { session } = useSession()

  if (!session) return <SignIn />
  // two-step accounts enter the code first: the server refuses a new password without it
  if (session.mustChangePassword && session.mfa !== 'verify_required') return <ChangePassword />
  if (!canUseWeb(session.role)) return <MobileOnly />
  if (session.mfa === 'enrol_required' || session.mfa === 'verify_required') return <Mfa />

  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/today" replace />} />
        <Route path="today" element={<Today />} />
        <Route path="insights" element={<Insights />} />
        <Route path="reports" element={<Reports />} />
        <Route path="people" element={<People />} />
        <Route path="employees" element={<Employees />} />
        <Route path="employees/:id" element={<EmployeeDetails />} />
        <Route path="employees/:id/summary" element={<EmployeeSummary />} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="checklists" element={<Checklists />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="leave" element={<Leave />} />
        {/* Tickets and one-time tasks are the same thing now; old links still work. */}
        <Route path="tickets" element={<Navigate to="/tasks" replace />} />
        <Route path="performance" element={<OldPerformance />} />
        <Route path="pay" element={<Pay />} />
        <Route path="settings" element={<Settings />} />
        <Route path="settings/rules" element={<Rules />} />
        <Route path="workplaces" element={<Workplaces />} />
        <Route path="schedules" element={<Schedules />} />
        <Route path="audit" element={<AdminOnly><Audit /></AdminOnly>} />
        <Route path="account" element={<Account />} />
        <Route path="*" element={<Navigate to="/today" replace />} />
      </Route>
    </Routes>
  )
}
