import { Link } from 'react-router'
import { PageHeader } from '../components/ui'
import { ScorecardLevelsForm } from '../components/ScorecardLevelsForm'
import { Settings as PayRules } from './performance/Money'

/** Settings, then Rules: leave and pay, and what counts as good on the scorecard. */
export default function Rules() {
  return (
    <>
      <p className="mb-3 text-sm"><Link to="/settings" className="text-slate-600 underline">← Settings</Link></p>
      <PageHeader title="Rules" description="Leave, pay and scorecard levels for everyone." />
      <PayRules />
      <ScorecardLevelsForm />
    </>
  )
}
