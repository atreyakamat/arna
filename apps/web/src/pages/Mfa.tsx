import { useEffect, useRef, useState, type FormEvent } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { mockTotpCode } from '@arna/services'
import { Button, Card, ErrorBanner, Field } from '../components/ui'
import { errorMessage } from '../lib/errors'
import { useServices, usingSupabase } from '../lib/services'
import { useSession } from '../lib/session'

/** Enrol (first management sign-in) or verify (every later sign-in) a TOTP code. */
export default function Mfa() {
  const { auth } = useServices()
  const { session, refresh, signOut } = useSession()
  const enrolling = session?.mfa === 'enrol_required'
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const started = useRef(false)

  useEffect(() => {
    if (!enrolling || started.current) return
    started.current = true
    auth.startMfaEnrolment().then(setSetup).catch((e) => setError(errorMessage(e)))
  }, [enrolling, auth])

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (enrolling) await auth.confirmMfaEnrolment(code)
      else await auth.verifyMfa(code)
      refresh()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
      <Card className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">{enrolling ? 'Set up two-factor sign-in' : 'Enter your code'}</h1>
        <p className="mb-4 text-sm text-slate-500">
          {enrolling
            ? 'Scan the QR code with an authenticator app, then enter the 6-digit code it shows.'
            : 'Enter the 6-digit code from your authenticator app.'}
        </p>
        <ErrorBanner message={error} />
        {enrolling && setup && (
          <div className="mb-4 flex flex-col items-center gap-2">
            <QRCodeSVG value={setup.otpauthUri} size={160} />
            <p className="text-xs text-slate-500">Or enter this key manually:</p>
            <code className="break-all rounded bg-slate-100 px-2 py-1 text-sm">{setup.secret}</code>
            {/* TEST BUILD ONLY: the mock backend cannot be scanned by a real authenticator app. */}
            {!usingSupabase && (
              <p className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">
                Test build: current code is <b>{mockTotpCode(setup.secret, Date.now())}</b> (refreshes every 30 s; reopen to update)
              </p>
            )}
          </div>
        )}
        <form onSubmit={submit} className="space-y-3">
          <Field label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
          <Button type="submit" className="w-full" disabled={busy || code.length !== 6}>{enrolling ? 'Confirm and continue' : 'Verify'}</Button>
          <Button type="button" variant="secondary" className="w-full" onClick={() => void signOut()}>Sign out</Button>
        </form>
      </Card>
    </div>
  )
}
