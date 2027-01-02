import { useSearchParams } from 'react-router'
import { PageHeader, SegmentedTabs } from '../components/ui'
import { Adjustments, Rates, Salary } from './performance/Money'

type Tab = 'sheet' | 'adjustments' | 'rates'
const TABS: [Tab, string][] = [['sheet', 'Salary sheet'], ['adjustments', 'Penalties and incentives'], ['rates', 'Pay per person']]

/** Pay: the month's salary sheet first. Arna prepares the numbers; it does not pay anyone. */
export default function Pay() {
  const [params, setParams] = useSearchParams()
  const tab = TABS.find(([k]) => k === params.get('tab'))?.[0] ?? 'sheet'
  const setTab = (t: Tab) => setParams(t === 'sheet' ? {} : { tab: t }, { replace: true })
  return (
    <>
      <div className="print:hidden">
        <PageHeader title="Pay" description="Arna works out the numbers. It does not pay anyone." />
        <SegmentedTabs label="Pay sections" value={tab} onChange={setTab} options={TABS} />
      </div>
      {tab === 'sheet' && <Salary />}
      {tab === 'adjustments' && <Adjustments />}
      {tab === 'rates' && <Rates />}
    </>
  )
}
