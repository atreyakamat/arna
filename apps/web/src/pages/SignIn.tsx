import { useState, type FormEvent } from 'react'
import { Button, Card, ErrorBanner, Field, PhoneField } from '../components/ui'
import { CompanyLogo } from '../components/Logo'
import { errorMessage } from '../lib/errors'
import { usingSupabase } from '../lib/services'
import { useServices } from '../lib/services'
import { useSession } from '../lib/session'
import { DEMO_ACCOUNTS } from '@arna/services'

export default function SignIn() {
  const { signIn } = useSession()
  const { auth } = useServices()
  const [forgot, setForgot] = useState(false)
  const [asked, setAsked] = useState(false)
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

  async function askForReset(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await auth.requestPasswordReset(phone)
      setAsked(true)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-sm">
        <CompanyLogo width={150} className="mx-auto mb-4" />
        <h1 className="mb-1 text-center text-xl font-semibold">Arna One</h1>
        <p className="mb-4 text-sm text-slate-500">Management sign in</p>
        {!usingSupabase && <p role="status" className="mb-3 rounded bg-amber-50 px-3 py-2 text-xs text-amber-900">Demo mode: not connected to the real system. Nothing here is saved.</p>}
        <ErrorBanner message={error} />
        {forgot ? (
          asked ? (
            <div role="status" className="space-y-3 text-sm">
              <p className="rounded bg-brand-soft px-3 py-2 text-brand-ink">If that number has an Arna account, the Admin has been asked for a new code. They will send it to you. Then sign in with it and choose your own password. Your data and history stay as they are.</p>
              <Button variant="secondary" className="w-full" onClick={() => { setForgot(false); setAsked(false) }}>Back to sign in</Button>
            </div>
          ) : (
            <form onSubmit={askForReset} className="space-y-3">
              <p className="text-sm text-slate-600">Enter your phone number. The Admin gets your request and sends you a new code.</p>
              <PhoneField label="Phone number" value={phone} onChange={setPhone} required />
              <Button type="submit" className="w-full" disabled={busy || !phone}>{busy ? 'Sending…' : 'Ask the Admin for a new code'}</Button>
              <Button type="button" variant="secondary" className="w-full" onClick={() => { setForgot(false); setError(null) }}>Back to sign in</Button>
            </form>
          )
        ) : (
          <>
            <form onSubmit={submit} className="space-y-3">
              <PhoneField label="Phone number" value={phone} onChange={setPhone} required />
              <Field label="Password" type="password" autoComplete="current-password"
                value={password} onChange={(e) => setPassword(e.target.value)} required />
              <Button type="submit" className="w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
            </form>
            <button type="button" className="mt-3 text-sm text-slate-600 underline" onClick={() => { setForgot(true); setError(null) }}>Forgot your password?</button>
          </>
        )}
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
