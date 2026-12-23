import { useEffect } from 'react';
import { setupDone, welcomeSeen } from '../src/permissions';
import { useRouter } from 'expo-router';
import { appRouteFor, type AppRoute } from '@arna/shared';
import { useSession } from '../src/session';

/**
 * The app opens at "/", which has no screen of its own. Send the person to the first screen their session
 * may see. The role guards in _layout.tsx still decide what is reachable; this only picks where to start.
 * It runs after the navigator has applied the guards (next tick), otherwise right after sign-in the jump is
 * dropped and the screen stays blank.
 */
const HOME: Record<AppRoute, '/sign-in' | '/change-password' | '/mfa' | '/today' | '/overview'> = {
  'sign-in': '/sign-in',
  'change-password': '/change-password',
  mfa: '/mfa',
  employee: '/today',
  management: '/overview',
};

export default function Index() {
  const { session } = useSession();
  const router = useRouter();
  const target = HOME[appRouteFor(session)];
  useEffect(() => {
    let cancelled = false;
    const id = setTimeout(async () => {
      // first time on this phone, signed in: ask for everything up front
      const signedIn = target === '/today' || target === '/overview';
      // a new person is greeted and shown around first, then asked for permissions
      const next = !signedIn ? target : !(await welcomeSeen(session!.profileId)) ? '/welcome' : !(await setupDone()) ? '/permissions' : target;
      if (!cancelled) router.replace(next);
    }, 0);
    return () => { cancelled = true; clearTimeout(id); };
  }, [router, target, session]);
  return null;
}
