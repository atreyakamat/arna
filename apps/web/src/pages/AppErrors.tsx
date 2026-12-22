import { useQuery } from '@tanstack/react-query'
import { Badge, Card, Empty, ErrorBanner, Loading } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })

/** Admin only: crashes and errors the web dashboard and the phone app caught in the last 30 days. */
export default function AppErrors() {
  const { appErrors } = useServices()
  const list = useQuery({ queryKey: ['app-errors'], queryFn: () => appErrors.list() })
  return (
    <section aria-labelledby="app-errors" className="mt-8">
      <h2 id="app-errors" className="mb-1 text-base font-semibold">App errors</h2>
      <p className="mb-3 text-sm text-slate-500">
        Crashes and errors the web dashboard and the phone app ran into, newest first, kept for 30 days. The same error from the same
        person on the same screen within an hour is counted, not repeated. Only you (the Admin) see this.
      </p>
      {list.isPending && <Loading />}
      {list.isError && <ErrorBanner message={errorMessage(list.error)} />}
      {list.isSuccess && list.data.length === 0 && <Empty title="No errors in the last 30 days" />}
      {list.isSuccess && list.data.length > 0 && (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-surface-sunk text-xs font-medium text-slate-500">
              <tr><th className="px-4 py-2">Last seen</th><th className="px-4 py-2">App</th><th className="px-4 py-2">Who and where</th><th className="px-4 py-2">Error</th></tr>
            </thead>
            <tbody>
              {list.data.map((e) => (
                <tr key={e.id} className="border-b border-slate-100 align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-slate-600">
                    {fmt.format(new Date(e.lastAt))}
                    {e.times > 1 && <div>{e.times} times since {fmt.format(new Date(e.firstAt))}</div>}
                  </td>
                  <td className="px-4 py-2">
                    <Badge tone={e.app === 'phone' ? 'blue' : 'slate'}>{e.app === 'phone' ? 'Phone' : 'Web'}</Badge>
                    {e.appVersion && <div className="mt-1 text-xs text-slate-500">{e.appVersion}</div>}
                  </td>
                  <td className="px-4 py-2">
                    <div>{e.personName ?? 'Unknown'}</div>
                    <div className="font-mono text-xs text-slate-500">{e.screen ?? ''}</div>
                    {e.platform && <div className="text-xs text-slate-500">{e.platform}</div>}
                  </td>
                  <td className="px-4 py-2">
                    <div className="break-words">{e.message}</div>
                    {e.stack && (
                      <details className="mt-1 text-xs text-slate-500">
                        <summary className="cursor-pointer">Where in the code</summary>
                        <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap font-mono">{e.stack}</pre>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </section>
  )
}
