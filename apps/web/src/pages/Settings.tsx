import { Link } from 'react-router'
import { PageHeader } from '../components/ui'
import { useSession } from '../lib/session'

/** Everything that is set once and rarely touched, kept away from the four daily tabs. Opened with the gear. */
export default function Settings() {
  const { session } = useSession()
  const groups: { title: string; items: [to: string, title: string, detail: string][] }[] = [
    { title: 'Work', items: [
      ['/workplaces', 'Workplaces', 'Locations and check-in areas'],
      ['/schedules', 'Holidays and day changes', "Holidays, and changes to one person's days"],
      ['/checklists', 'Checklists', 'Daily items employees tick off'],
    ] },
    { title: 'Rules', items: [['/settings/rules', 'Leave, pay and scorecard rules', "Leave allowance, penalty amount, a day's pay, the day pay starts on, and what counts as Good and Watch"]] },
    { title: 'Account', items: [
      ['/account', 'My email and password', 'How you sign in'],
      ...(session?.role === 'admin' ? [['/audit', 'Audit log', 'Who changed what, and when (Admin only)'] as [string, string, string]] : []),
    ] },
  ]
  return (
    <>
      <PageHeader title="Settings" description="Set once, change rarely." />
      {groups.map((g) => (
        <section key={g.title} className="mb-6 max-w-3xl">
          <h2 className="mb-2 text-xs font-medium text-slate-500">{g.title}</h2>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-surface">
            {g.items.map(([to, title, detail]) => (
              <li key={to}><Link to={to} className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-slate-50">
                <span><span className="block text-sm font-medium text-slate-900">{title}</span><span className="block text-sm text-slate-500">{detail}</span></span>
                <span aria-hidden className="text-slate-400">›</span>
              </Link></li>
            ))}
          </ul>
        </section>
      ))}
    </>
  )
}
