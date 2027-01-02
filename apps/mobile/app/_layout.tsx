import { useEffect } from 'react';
import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { appRouteFor } from '@arna/shared';
import { LiveToasts } from '../src/components/LiveToasts';
import { RequiredUpdate } from '../src/components/RequiredUpdate';
import ErrorBoundary from '../src/components/ErrorBoundary';
import { installErrorReporting, setErrorScreen } from '../src/errorReporting';
import { ServicesProvider } from '../src/services';
import { SessionProvider, useSession } from '../src/session';
import { ThemeProvider, useTheme } from '../src/theme';

/**
 * Role-gated route groups. A group is only reachable when its guard is true, so deep links and push
 * notification links cannot open a screen the current session is not allowed to see. The backend still
 * enforces the same rules (RLS + MFA); this only decides what the app shows.
 */
installErrorReporting();

function RootNavigator() {
  const { session } = useSession();
  const route = appRouteFor(session);
  const path = usePathname();
  useEffect(() => setErrorScreen(path), [path]);

  return (
    <>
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
        <Stack.Screen name="welcome" />
        <Stack.Screen name="account" />
        <Stack.Screen name="leave" />
        <Stack.Screen name="tickets" />
        <Stack.Screen name="report" />
      </Stack.Protected>
      <Stack.Protected guard={route === 'employee'}>
        {/* only employees have a salary; an Admin or Super User has none */}
        <Stack.Screen name="pay" />
        <Stack.Screen name="workplaces" />
        <Stack.Screen name="(employee)" />
      </Stack.Protected>
      <Stack.Protected guard={route === 'management'}>
        <Stack.Screen name="(management)" />
      </Stack.Protected>
    </Stack>
    {route === 'employee' || route === 'management' ? <LiveToasts /> : null}
    </>
  );
}

function ThemedStatusBar() {
  const { mode } = useTheme();
  return <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />;
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ServicesProvider>
        <SessionProvider>
          <ThemeProvider>
            <ErrorBoundary>
              <RequiredUpdate>
                <RootNavigator />
              </RequiredUpdate>
            </ErrorBoundary>
            <ThemedStatusBar />
          </ThemeProvider>
        </SessionProvider>
      </ServicesProvider>
    </SafeAreaProvider>
  );
}
