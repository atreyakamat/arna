import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Ticket } from '@arna/validation'
import { Badge, Button, Card, Empty, ErrorBanner, Loading, PageHeader } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'

const fmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
const areaClass = 'block w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm'

function Thread({ t }: Readonly<{ t: Ticket }>) {
  const { tickets } = useServices()
  const qc = useQueryClient()
  const msgs = useQuery({ queryKey: ['ticket-messages', t.id], queryFn: () => tickets.messages(t.id) })
  const [text, setText] = useState('')
  const [closing, setClosing] = useState(false)
  const [note, setNote] = useState('')
  const post = useMutation({
    mutationFn: () => tickets.post({ ticketId: t.id, body: text }),
    onSuccess: () => { setText(''); void qc.invalidateQueries({ queryKey: ['ticket-messages', t.id] }); void qc.invalidateQueries({ queryKey: ['tickets'] }) },
  })
  const close = useMutation({
    mutationFn: () => tickets.close({ id: t.id, note: note.trim() || null }),
    onSuccess: () => { setClosing(false); void qc.invalidateQueries({ queryKey: ['tickets'] }) },
  })
  const failure = post.isError ? errorMessage(post.error) : close.isError ? errorMessage(close.error) : msgs.isError ? errorMessage(msgs.error) : null
  return (
    <div className="mt-3 space-y-3 rounded-lg bg-slate-50 p-3">
      <ErrorBanner message={failure} />
      {msgs.isPending && <Loading />}
      {msgs.data?.length === 0 && <p className="text-sm text-slate-500">No replies yet.</p>}
      {msgs.data?.map((m) => (
        <div key={m.id} className="text-sm">
          <p className="text-xs text-slate-500">{m.authorName ?? 'Someone'} · {fmt.format(new Date(m.createdAt))}</p>
          <p className="whitespace-pre-wrap">{m.body}</p>
        </div>
      ))}
      {t.status === 'open' && (
        <>
          <label htmlFor={`reply-${t.id}`} className="text-sm font-medium text-slate-700">Reply (they see it on their phone)</label>
          <textarea id={`reply-${t.id}`} rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} className={areaClass} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={text.trim().length === 0 || post.isPending} onClick={() => post.mutate()}>Send reply</Button>
            {!closing && <Button variant="secondary" onClick={() => setClosing(true)}>Close ticket…</Button>}
          </div>
          {closing && (
            <div className="space-y-2">
              <label htmlFor={`close-${t.id}`} className="text-sm font-medium text-slate-700">Closing note (optional, they see it)</label>
              <textarea id={`close-${t.id}`} rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={areaClass} />
              <div className="flex gap-2">
                <Button disabled={close.isPending} onClick={() => close.mutate()}>Close ticket</Button>
                <Button variant="secondary" onClick={() => setClosing(false)}>Back</Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function Tickets() {
  const { tickets } = useServices()
  const [params, setParams] = useSearchParams()
  const filter = params.get('show') === 'closed' ? 'closed' : 'open'
  const openId = params.get('ticket')
  const list = useQuery({ queryKey: ['tickets'], queryFn: () => tickets.list() })
  const rows = (list.data ?? []).filter((t) => t.status === filter)
  const waiting = (list.data ?? []).filter((t) => t.status === 'open').length
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }) }
  return (
    <>
      <PageHeader title="Tickets" />
      <p className="mb-4 max-w-2xl text-sm text-slate-600">Things employees raised for the office: a quote to approve, something to fix, a question. Write back, then close it with a note.</p>
      <div role="tablist" aria-label="Filter" className="mb-3 flex flex-wrap gap-2">
        <Button role="tab" aria-selected={filter === 'open'} variant={filter === 'open' ? 'primary' : 'secondary'} onClick={() => set('show', null)}>Open{waiting > 0 ? ` (${waiting})` : ''}</Button>
        <Button role="tab" aria-selected={filter === 'closed'} variant={filter === 'closed' ? 'primary' : 'secondary'} onClick={() => set('show', 'closed')}>Closed</Button>
      </div>
      <ErrorBanner message={list.isError ? errorMessage(list.error) : null} />
      {list.isPending && <Loading />}
      {list.isSuccess && rows.length === 0 && <Empty title={filter === 'open' ? 'No open tickets' : 'Nothing closed yet'} hint={filter === 'open' ? 'Employees raise tickets from Profile, Tickets on their phone.' : undefined} />}
      <div className="space-y-3">
        {rows.map((t) => (
          <Card key={t.id} className="p-4">
            <button type="button" className="w-full text-left" aria-expanded={openId === t.id} onClick={() => set('ticket', openId === t.id ? null : t.id)}>
              <p className="font-medium">{t.employeeName ?? 'Employee'}: {t.title} <Badge tone={t.status === 'open' ? 'amber' : 'green'}>{t.status === 'open' ? 'Open' : 'Closed'}</Badge></p>
              {t.details && <p className="whitespace-pre-wrap text-sm text-slate-700">{t.details}</p>}
              <p className="text-xs text-slate-500">Raised {fmt.format(new Date(t.createdAt))}{t.closedAt ? ` · closed by ${t.closedByName ?? 'a manager'}${t.closingNote ? `: “${t.closingNote}”` : ''}` : ''}</p>
            </button>
            {openId === t.id && <Thread t={t} />}
          </Card>
        ))}
      </div>
    </>
  )
}
