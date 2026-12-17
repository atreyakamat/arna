import { Navigate, Route, Routes } from 'react-router'
import { canUseWeb } from '@arna/shared'
import Shell from './components/Shell'
import { useSession } from './lib/session'
import ChangePassword from './pages/ChangePassword'
import Mfa from './pages/Mfa'
import MobileOnly from './pages/MobileOnly'
import Attendance from './pages/Attendance'
import Checklists from './pages/Checklists'
import Insights from './pages/Insights'
import Audit from './pages/Audit'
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
        <Route index element={<Navigate to="/insights" replace />} />
        <Route path="insights" element={<Insights />} />
        <Route path="employees" element={<Employees />} />
        <Route path="employees/:id" element={<EmployeeDetails />} />
        <Route path="attendance" element={<Attendance />} />
        <Route path="checklists" element={<Checklists />} />
        <Route path="workplaces" element={<Workplaces />} />
        <Route path="schedules" element={<Schedules />} />
        <Route path="audit" element={<Audit />} />
        <Route path="*" element={<Navigate to="/insights" replace />} />
      </Route>
    </Routes>
  )
}
