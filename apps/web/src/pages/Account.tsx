import { useEffect, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { passwordChecks } from '@arna/validation'
import { Button, Card, ErrorBanner, Field, PageHeader, PasswordField } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'

/** My account: the email used to get back in, and changing the password. */
export default function Account() {
  const { employees } = useServices()
  const { session, changePassword } = useSession()
  const qc = useQueryClient()
  const details = useQuery({ queryKey: ['my-details'], queryFn: () => employees.getDetails(session!.profileId) })
  const [email, setEmail] = useState('')
  const [emailNote, setEmailNote] = useState<string | null>(null)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [pwNote, setPwNote] = useState<string | null>(null)
  const [pwError, setPwError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'email' | 'pw' | null>(null)
  useEffect(() => { if (details.data) setEmail(details.data.contactEmail ?? '') }, [details.data])

  async function saveEmail(e: FormEvent) {
    e.preventDefault(); setBusy('email'); setEmailError(null); setEmailNote(null)
    try {
      const saved = await employees.setMyEmail(email)
      setEmail(saved ?? ''); setEmailNote(saved ? 'Email saved' : 'Email removed')
      void qc.invalidateQueries({ queryKey: ['my-details'] })
    } catch (err) { setEmailError(errorMessage(err)) } finally { setBusy(null) }
  }
  const checks = passwordChecks(next)
  const strong = checks.every((c) => c.ok)
  const matches = confirm.length > 0 && next === confirm
  async function savePassword(e: FormEvent) {
    e.preventDefault(); setBusy('pw'); setPwError(null); setPwNote(null)
    try { await changePassword(next); setNext(''); setConfirm(''); setPwNote('Password changed. Use the new one next time you sign in.') }
    catch (err) { setPwError(errorMessage(err)) } finally { setBusy(null) }
  }

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <PageHeader title="My account" />
      <Card>
        <h2 className="mb-1 font-medium">Email</h2>
        <p className="mb-3 text-sm text-slate-500">Optional. Used to get back in if the password is forgotten.</p>
        <ErrorBanner message={emailError} />
        {emailNote && <p role="status" className="mb-2 text-sm text-green-700">{emailNote}</p>}
        <form onSubmit={saveEmail} className="space-y-3" noValidate>
          <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Button type="submit" disabled={busy === 'email' || details.isPending}>{busy === 'email' ? 'Saving…' : 'Save email'}</Button>
        </form>
      </Card>
      <Card>
        <h2 className="mb-3 font-medium">Change password</h2>
        <ErrorBanner message={pwError} />
        {pwNote && <p role="status" className="mb-2 text-sm text-green-700">{pwNote}</p>}
        <form onSubmit={savePassword} className="space-y-3">
          <PasswordField label="New password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          {next.length > 0 && (
            <ul className="space-y-1 text-xs" aria-label="Password rules">
              {checks.map((c) => <li key={c.label} className={c.ok ? 'text-green-700' : 'text-slate-500'}>{c.ok ? '✓' : '○'} {c.label}</li>)}
            </ul>
          )}
          <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            error={confirm.length > 0 && !matches ? 'Passwords do not match yet.' : undefined} />
          <Button type="submit" disabled={busy === 'pw' || !strong || !matches}>{busy === 'pw' ? 'Saving…' : 'Change password'}</Button>
        </form>
      </Card>
    </div>
  )
}
