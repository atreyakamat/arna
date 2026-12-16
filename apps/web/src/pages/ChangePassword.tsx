import { useState, type FormEvent } from 'react'
import { passwordChecks } from '@arna/validation'
import { Button, Card, ErrorBanner, PasswordField } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useSession } from '../lib/session'

export default function ChangePassword() {
  const { changePassword, signOut } = useSession()
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const checks = passwordChecks(next)
  const strong = checks.every((c) => c.ok)
  const mismatch = confirm.length > 0 && next !== confirm
  const matches = confirm.length > 0 && next === confirm

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!strong) return setError('Your new password does not meet all the rules below.')
    if (next !== confirm) return setError('The two passwords do not match.')
    setBusy(true)
    setError(null)
    try {
      await changePassword(next)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">Set a new password</h1>
        <p className="mb-4 text-sm text-slate-500">You must change your temporary password before continuing.</p>
        <ErrorBanner message={error} />
        <form onSubmit={submit} className="space-y-3" noValidate>
          <PasswordField label="New password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />
          <ul className="space-y-1 text-xs" aria-label="Password rules">
            {checks.map((c) => (
              <li key={c.label} className={c.ok ? 'text-green-700' : 'text-slate-500'}>
                <span aria-hidden="true">{c.ok ? '✓' : '○'}</span> {c.label}
                <span className="sr-only">{c.ok ? ' (met)' : ' (not met yet)'}</span>
              </li>
            ))}
          </ul>
          <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)}
            error={mismatch ? 'Passwords do not match yet.' : undefined} required />
          {matches && <p className="text-xs text-green-700"><span aria-hidden="true">✓</span> Passwords match</p>}
          <Button type="submit" className="w-full" disabled={busy || !strong || !matches}>{busy ? 'Saving…' : 'Save password'}</Button>
          <Button type="button" variant="secondary" className="w-full" onClick={() => void signOut()}>Sign out</Button>
        </form>
      </Card>
    </div>
  )
}
