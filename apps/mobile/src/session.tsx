import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Session } from '@arna/services';
import { StartScreen } from './components/StartScreen';
import { unregisterPush } from './push';
import { useServices } from './services';

interface SessionCtx {
  session: Session | null;
  signIn(phone: string, password: string): Promise<Session>;
  signOut(): Promise<void>;
  changePassword(next: string): Promise<Session>;
  refresh(): void;
}

const Ctx = createContext<SessionCtx | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const services = useServices();
  const { auth } = services;
  const [session, setSession] = useState<Session | null>(() => auth.getSession());
  // With a real backend, wait until any stored sign-in has been restored before choosing a screen.
  const [ready, setReady] = useState(!auth.persistsSession);
  const [unreachable, setUnreachable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (ready) return;
    let live = true;
    auth.restore()
      .then((s) => { if (live) { setSession(s); setReady(true); } })
      .catch(() => live && setUnreachable(true));
    return () => { live = false };
  }, [auth, ready, attempt])
  const refresh = useCallback(() => setSession(auth.getSession()), [auth]);

  const value = useMemo<SessionCtx>(
    () => ({
      session,
      refresh,
      async signIn(phone, password) {
        const s = await auth.signIn(phone, password);
        setSession(s);
        return s;
      },
      async signOut() {
        await unregisterPush(services); // while still signed in, so the server accepts it
        await auth.signOut();
        setSession(null);
      },
      async changePassword(next) {
        const s = await auth.changePassword(next);
        setSession(s);
        return s;
      },
    }),
    [auth, services, session, refresh],
  );
  if (!ready) {
    if (!unreachable) return <StartScreen />;
    return (
      <StartScreen
        onRetry={() => { setUnreachable(false); setAttempt((n) => n + 1); }}
        onSignOut={() => void auth.signOut().finally(() => setReady(true))}
      />
    );
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}
