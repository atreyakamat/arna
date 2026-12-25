import { useState } from 'react'
import { Link } from 'react-router'
import { Button, Card } from './ui'

const KEY = 'arna.web.guide.hidden'
const hiddenBefore = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }
const remember = (hidden: boolean) => { try { localStorage.setItem(KEY, hidden ? '1' : '0') } catch { /* shows again next visit */ } }

const STEPS: [to: string, title: string, text: string][] = [
  ['/employees', 'Your people', 'Add them here. Each person gets their own sign-in.'],
  ['/workplaces', 'Your places', 'Mark each as a hotel property or office, and tag who receives a property’s requests.'],
  ['/schedules', 'Holidays', 'Set the days off for everyone. Work hours are set on each person.'],
  ['/tasks', 'Their work', 'Give one-time tasks, and edit or close them later.'],
  ['/reports', 'The results', 'See attendance and work done, by day and by month.'],
]

/** A short guide on the home page for Admin and Super Users. It can be closed, and brought back. */
export function GettingStarted() {
  const [hidden, setHidden] = useState(hiddenBefore)
  const toggle = () => { remember(!hidden); setHidden(!hidden) }
  if (hidden) return <div className="mb-3 text-right"><Button variant="secondary" className="h-8 px-3 text-xs" onClick={toggle}>How Arna One works</Button></div>
  return (
    <Card className="mb-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-900">Welcome to Arna One</h2>
        <Button variant="secondary" className="h-8 px-3 text-xs" onClick={toggle}>Hide guide</Button>
      </div>
      <p className="mt-1 text-sm text-slate-600">Your team’s attendance, tasks, leave and requests in one place. This page shows who is in today and what is waiting for you.</p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {STEPS.map(([to, title, text]) => (
          <li key={to}>
            <Link to={to} className="block h-full rounded-lg border border-slate-200 p-3 hover:border-slate-300">
              <span className="block text-sm font-medium text-slate-900">{title}</span>
              <span className="mt-1 block text-xs text-slate-500">{text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
