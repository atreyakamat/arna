import { PageHeader } from '../components/ui'
import Holidays from './schedules/Holidays'

/** Days off for everyone. Work hours belong to each person and are set on their own page. */
export default function Schedules() {
  return (
    <>
      <PageHeader title="Holidays" description="Days off for everyone. To change one person’s hours, open them under Employees." />
      <Holidays />
    </>
  )
}
