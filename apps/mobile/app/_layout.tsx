import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { appRouteFor } from '@arna/shared';
import ErrorBoundary from '../src/components/ErrorBoundary';
import { ServicesProvider } from '../src/services';
import { SessionProvider, useSession } from '../src/session';

/**
 * Role-gated route groups. A group is only reachable when its guard is true, so deep links and push
 * notification links cannot open a screen the current session is not allowed to see. The backend still
 * enforces the same rules (RLS + MFA); this only decides what the app shows.
 */
function RootNavigator() {
  const { session } = useSession();
  const route = appRouteFor(session);

  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={route === 'sign-in'}>
        <Stack.Screen name="(auth)/sign-in" />
      </Stack.Protected>
      <Stack.Protected guard={route === 'change-password'}>
        <Stack.Screen name="(auth)/change-password" />
      </Stack.Protected>
      <Stack.Protected guard={route === 'mfa'}>
        <Stack.Screen name="(auth)/mfa" />
      </Stack.Protected>
      <Stack.Protected guard={route === 'employee' || route === 'management'}>
        <Stack.Screen name="permissions" />
        <Stack.Screen name="account" />
        <Stack.Screen name="leave" />
      </Stack.Protected>
      <Stack.Protected guard={route === 'employee'}>
        <Stack.Screen name="(employee)" />
      </Stack.Protected>
      <Stack.Protected guard={route === 'management'}>
        <Stack.Screen name="(management)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ServicesProvider>
        <SessionProvider>
          <ErrorBoundary>
            <RootNavigator />
          </ErrorBoundary>
          <StatusBar style="auto" />
        </SessionProvider>
      </ServicesProvider>
    </SafeAreaProvider>
  );
}
