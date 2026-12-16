import { useState, type FormEvent } from 'react'
import { PASSWORD_RULES_HINT } from '@arna/validation'
import { Button, Card, ErrorBanner, Field } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useSession } from '../lib/session'

export default function ChangePassword() {
  const { changePassword, signOut } = useSession()
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (next !== confirm) return setError('Passwords do not match.')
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
        <form onSubmit={submit} className="space-y-3">
          <Field label="New password" type="password" autoComplete="new-password" hint={PASSWORD_RULES_HINT}
            value={next} onChange={(e) => setNext(e.target.value)} required />
          <Field label="Confirm new password" type="password" autoComplete="new-password"
            value={confirm} onChange={(e) => setConfirm(e.target.value)} required />
          <Button type="submit" className="w-full" disabled={busy}>Save password</Button>
          <Button type="button" variant="secondary" className="w-full" onClick={() => void signOut()}>Sign out</Button>
        </form>
      </Card>
    </div>
  )
}
