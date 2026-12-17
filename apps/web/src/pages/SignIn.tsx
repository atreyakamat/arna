import { useState, type FormEvent } from 'react'
import { Button, Card, ErrorBanner, Field, PhoneField } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { usingSupabase } from '../lib/services'
import { useSession } from '../lib/session'
import { DEMO_ACCOUNTS } from '@arna/services'

export default function SignIn() {
  const { signIn } = useSession()
  const [phone, setPhone] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await signIn(phone, password)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">Arna</h1>
        <p className="mb-4 text-sm text-slate-500">Management sign in</p>
        {!usingSupabase && <p role="status" className="mb-3 rounded bg-amber-50 px-3 py-2 text-xs text-amber-900">Demo mode: not connected to the real system. Nothing here is saved.</p>}
        <ErrorBanner message={error} />
        <form onSubmit={submit} className="space-y-3">
          <PhoneField label="Phone number" value={phone} onChange={setPhone} required />
          <Field label="Password" type="password" autoComplete="current-password"
            value={password} onChange={(e) => setPassword(e.target.value)} required />
          <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
        </form>
        <p className="mt-3 text-xs text-slate-500">Forgot your password? Ask the Admin to reset it. They give you a new temporary password, and you choose your own after signing in.</p>
        {!usingSupabase && <details className="mt-4 text-xs text-slate-500">
          <summary className="cursor-pointer">Demo accounts (test build, sample data)</summary>
          <ul className="mt-2 space-y-1 font-mono">
            <li>Admin: {DEMO_ACCOUNTS.admin.phone} / {DEMO_ACCOUNTS.admin.password}</li>
            <li>Super User: {DEMO_ACCOUNTS.superUser.phone} / {DEMO_ACCOUNTS.superUser.password}</li>
            <li>Employee: {DEMO_ACCOUNTS.employee.phone} / {DEMO_ACCOUNTS.employee.password}</li>
          </ul>
        </details>}
      </Card>
    </div>
  )
}
