import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import type { Session } from '@arna/services';
import { unregisterPush } from './push';
import { useServices } from './services';

const RETRY_MS = 4000;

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
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    if (ready) return;
    let live = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    // no answer (no signal, server busy) keeps the stored sign-in and tries again; it must never look like being signed out
    const load = () => void auth.restore()
      .then((s) => { if (live) { setSession(s); setReady(true); } })
      .catch(() => { if (live) { setWaiting(true); again = setTimeout(load, RETRY_MS); } });
    load();
    return () => { live = false; clearTimeout(again); };
  }, [auth, ready]);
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
    return waiting ? (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: '#0B0B0B' }} accessibilityLiveRegion="polite">
        <Text style={{ color: '#FFFFFF', fontSize: 18, fontWeight: '700' }}>No connection</Text>
        <Text style={{ color: '#D6D3CD', marginTop: 8, textAlign: 'center' }}>You are still signed in. Arna opens by itself when the internet is back.</Text>
      </View>
    ) : null;
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}
