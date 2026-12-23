import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, ErrorBanner } from './ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { TaskPhotos } from './TaskPhotos'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** The conversation on one task. A finished task can still be written on; only a cancelled one is closed. */
export function TaskChat({ itemId, open }: { itemId: string; open: boolean }) {
  const { assigned } = useServices()
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const key = ['item-messages', itemId]
  const thread = useQuery({ queryKey: key, queryFn: () => assigned.messages(itemId), refetchInterval: 8000 })
  const send = useMutation({
    mutationFn: (body: string) => assigned.postMessage({ itemId, body }),
    onSuccess: () => { setText(''); void qc.invalidateQueries({ queryKey: key }) },
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (text.trim()) send.mutate(text)
  }

  return (
    <div className="mt-3 rounded-lg bg-slate-50 p-3">
      <TaskPhotos itemId={itemId} open={open} />
      <ErrorBanner message={thread.isError ? errorMessage(thread.error) : send.isError ? errorMessage(send.error) : null} />
      {thread.isPending ? <p className="text-sm text-slate-500">Loading…</p> : (thread.data ?? []).length === 0 ? (
        <p className="text-sm text-slate-500">No messages yet.{open ? ' Write the first one below.' : ''}</p>
      ) : (
        <ol className="mb-3 space-y-2" aria-label="Messages">
          {thread.data!.map((m) => (
            <li key={m.id} className="rounded-md bg-surface px-3 py-2 text-sm shadow-sm">
              <div className="flex justify-between gap-2 text-xs text-slate-500"><b className="text-slate-700">{m.authorName ?? 'Someone'}</b><span>{fmt.format(new Date(m.createdAt))}</span></div>
              <p className="whitespace-pre-wrap">{m.body}</p>
            </li>
          ))}
        </ol>
      )}
      {open ? (
        <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="grow text-sm">
            <span className="sr-only">Message</span>
            <textarea aria-label="Message" rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a message…"
              className="w-full rounded-lg border border-slate-300 bg-surface px-3 py-2" />
          </label>
          <Button type="submit" disabled={send.isPending || text.trim().length === 0}>{send.isPending ? 'Sending…' : 'Send message'}</Button>
        </form>
      ) : <p className="text-xs text-slate-500">This task was cancelled, so no new messages.</p>}
    </div>
  )
}
