import { Link } from 'react-router'
import { PageHeader } from '../components/ui'
import { ScorecardLevelsForm } from '../components/ScorecardLevelsForm'
import { Settings as PayRules } from './performance/Money'
import { PayDates } from './performance/PayDates'

/** Settings, then Rules: leave and pay, the day pay starts on, and what counts as good on the scorecard. */
export default function Rules() {
  return (
    <>
      <p className="mb-3 text-sm"><Link to="/settings" className="text-slate-600 underline">← Settings</Link></p>
      <PageHeader title="Rules" description="Leave, pay, pay dates and scorecard levels for everyone." />
      <PayRules />
      <PayDates />
      <ScorecardLevelsForm />
    </>
  )
}
