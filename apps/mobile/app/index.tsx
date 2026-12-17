import { Redirect } from 'expo-router';
import { appRouteFor, type AppRoute } from '@arna/shared';
import { useSession } from '../src/session';

/**
 * The app opens at "/", which has no screen of its own. Send the person to the first screen their session
 * may see. The role guards in _layout.tsx still decide what is reachable; this only picks where to start.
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
  return <Redirect href={HOME[appRouteFor(session)]} />;
}
