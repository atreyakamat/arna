import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Session } from '@arna/services'
import { useServices } from './services'

interface SessionCtx {
  session: Session | null
  signIn(phone: string, password: string): Promise<Session>
  signOut(): Promise<void>
  changePassword(next: string): Promise<Session>
  /** Re-read the session after any auth step (MFA etc.). */
  refresh(): void
}

const Ctx = createContext<SessionCtx | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const { auth } = useServices()
  const queryClient = useQueryClient()
  const [session, setSession] = useState<Session | null>(() => auth.getSession())
  // With a real backend, wait until any stored sign-in has been restored before choosing a screen.
  const [ready, setReady] = useState(!auth.persistsSession)
  useEffect(() => {
    if (ready) return
    let live = true
    auth.restore().then((s) => live && setSession(s)).catch(() => {}).finally(() => live && setReady(true))
    return () => { live = false }
  }, [auth, ready])
  const refresh = useCallback(() => setSession(auth.getSession()), [auth])

  const value = useMemo<SessionCtx>(
    () => ({
      session,
      refresh,
      async signIn(phone, password) {
        const s = await auth.signIn(phone, password)
        setSession(s)
        return s
      },
      async signOut() {
        await auth.signOut()
        queryClient.clear() // never show one user's cached data to the next sign-in
        setSession(null)
      },
      async changePassword(next) {
        const s = await auth.changePassword(next)
        setSession(s)
        return s
      },
    }),
    [auth, session, refresh, queryClient],
  )
  if (!ready) return null
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useSession(): SessionCtx {
  const v = useContext(Ctx)
  if (!v) throw new Error('useSession must be used inside SessionProvider')
  return v
}
