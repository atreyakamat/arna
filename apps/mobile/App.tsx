import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ErrorBoundary from './src/components/ErrorBoundary';
import ChangePassword from './src/screens/ChangePassword';
import Home from './src/screens/Home';
import Mfa from './src/screens/Mfa';
import SignIn from './src/screens/SignIn';
import { ServicesProvider } from './src/services';
import { SessionProvider, useSession } from './src/session';

function Root() {
  const { session } = useSession();
  if (!session) return <SignIn />;
  if (session.mustChangePassword) return <ChangePassword />;
  if (session.mfa === 'enrol_required' || session.mfa === 'verify_required') return <Mfa />;
  return <Home />;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <ServicesProvider>
        <SessionProvider>
          <ErrorBoundary>
            <Root />
          </ErrorBoundary>
          <StatusBar style="auto" />
        </SessionProvider>
      </ServicesProvider>
    </SafeAreaProvider>
  );
}
