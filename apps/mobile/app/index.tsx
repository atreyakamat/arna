import { useEffect } from 'react';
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
    const id = setTimeout(() => router.replace(target), 0);
    return () => clearTimeout(id);
  }, [router, target]);
  return null;
}
