import { Navigate, Route, Routes } from 'react-router'
import { canUseWeb } from '@arna/shared'
import Shell from './components/Shell'
import { useSession } from './lib/session'
import ChangePassword from './pages/ChangePassword'
import Mfa from './pages/Mfa'
import MobileOnly from './pages/MobileOnly'
import Attendance from './pages/Attendance'
import Checklists from './pages/Checklists'
import Leave from './pages/Leave'
import Tasks from './pages/Tasks'
import Today from './pages/Today'
import Insights from './pages/Insights'
import Reports from './pages/Reports'
import Audit from './pages/Audit'
import Account from './pages/Account'
import Employees from './pages/Employees'
import EmployeeDetails from './pages/EmployeeDetails'
import Schedules from './pages/Schedules'
import Workplaces from './pages/Workplaces'
import SignIn from './pages/SignIn'

export default function App() {
  const { session } = useSession()

  if (!session) return <SignIn />
  if (session.mustChangePassword) return <ChangePassword />
  if (!canUseWeb(session.role)) return <MobileOnly />
  if (session.mfa === 'enrol_required' || session.mfa === 'verify_required') return <Mfa />

  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/today" replace />} />
        <Route path="today" element={<Today />} />
        <Route path="insights" element={<Insights />} />
        <Route path="reports" element={<Reports />} />
        <Route path="employees" element={<Employees />} />
        <Route path="employees/:id" element={<EmployeeDetails />} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="checklists" element={<Checklists />} />
        <Route path="tasks" element={<Tasks />} />
        <Route path="leave" element={<Leave />} />
        <Route path="workplaces" element={<Workplaces />} />
        <Route path="schedules" element={<Schedules />} />
        <Route path="audit" element={<Audit />} />
        <Route path="account" element={<Account />} />
        <Route path="*" element={<Navigate to="/today" replace />} />
      </Route>
    </Routes>
  )
}
