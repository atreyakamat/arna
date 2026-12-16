import { useState } from 'react'
import { PageHeader } from '../components/ui'
import EmployeeSchedule from './schedules/EmployeeSchedule'
import Holidays from './schedules/Holidays'
import Shifts from './schedules/Shifts'

const TABS = [
  { id: 'employee', label: 'Employee schedules' },
  { id: 'shifts', label: 'Shifts' },
  { id: 'holidays', label: 'Holidays' },
] as const

export default function Schedules() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('employee')
  return (
    <>
      <PageHeader title="Schedules" />
      <div role="tablist" aria-label="Schedule sections" className="mb-4 flex gap-1 border-b border-slate-200">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === t.id ? 'border-slate-900 font-medium text-slate-900' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'employee' && <EmployeeSchedule />}
      {tab === 'shifts' && <Shifts />}
      {tab === 'holidays' && <Holidays />}
    </>
  )
}
