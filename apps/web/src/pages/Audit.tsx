import { useQuery } from '@tanstack/react-query'
import { Card, Empty, ErrorBanner, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'
import AppErrors from './AppErrors'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })

export default function Audit() {
  const { audit } = useServices()
  const log = useQuery({ queryKey: ['audit'], queryFn: () => audit.list() })
  const { session } = useSession()
  return (
    <>
      <PageHeader title="Audit log" />
      <p className="mb-3 text-sm text-slate-500">Every privileged change, newest first. Entries cannot be edited or deleted. Times are Asia/Kolkata.</p>
      {log.isPending && <Loading />}
      {log.isError && <ErrorBanner message={errorMessage(log.error)} />}
      {log.isSuccess && log.data.length === 0 && <Empty title="Nothing recorded yet" />}
      {log.isSuccess && log.data.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2">When</th><th className="px-4 py-2">Who</th><th className="px-4 py-2">Action</th><th className="px-4 py-2">Details</th></tr>
            </thead>
            <tbody>
              {log.data.map((e) => (
                <tr key={e.id} className="border-b border-slate-100 last:border-0">
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-slate-600">{fmt.format(new Date(e.at))}</td>
                  <td className="px-4 py-2">{e.actorName}</td>
                  <td className="px-4 py-2 font-mono text-xs">{e.action}</td>
                  <td className="px-4 py-2">{e.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {session?.role === 'admin' && <AppErrors />}
    </>
  )
}
