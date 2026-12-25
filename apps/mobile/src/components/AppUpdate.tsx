import { useState } from 'react';
import { Text } from 'react-native';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { formatDateTimeIst } from '@arna/business-logic';
import { Banner, Button, Card, ErrorBanner, colors } from './ui';

/** Home: an update the app already downloaded by itself can be switched to at once. */
export function UpdateReady() {
  const { isUpdatePending } = Updates.useUpdates();
  if (!Updates.isEnabled || !isUpdatePending) return null;
  return <Banner tone="info" icon="download-outline" title="An update is ready" detail="Tap to restart the app with it." onPress={() => void Updates.reloadAsync().catch(() => undefined)} />;
}

type State = 'idle' | 'checking' | 'installing' | 'latest';
const LABEL: Record<State, string> = { idle: 'Check for updates', latest: 'Check for updates', checking: 'Checking…', installing: 'Installing…' };

/** Profile: the version on this phone, and "Check for updates". */
export function AppUpdate() {
  const { isUpdatePending } = Updates.useUpdates();
  const [state, setState] = useState<State>('idle');
  const [fail, setFail] = useState<string | null>(null);
  const busy = state === 'checking' || state === 'installing';

  async function check() {
    setState('checking');
    setFail(null);
    try {
      const found = await Updates.checkForUpdateAsync();
      if (found.isAvailable || found.isRollBackToEmbedded) {
        setState('installing');
        await Updates.fetchUpdateAsync();
      } else if (!isUpdatePending) {
        setState('latest');
        return;
      }
      await Updates.reloadAsync(); // the app restarts here
    } catch {
      setState('idle');
      setFail('Could not check for updates. Check your internet and try again.');
    }
  }

  const version = Constants.expoConfig?.version ?? '';
  const updated = !Updates.isEmbeddedLaunch && Updates.createdAt ? ` · updated ${formatDateTimeIst(Updates.createdAt.toISOString())}` : '';
  return (
    <Card>
      <Text style={{ fontWeight: '700', color: colors.ink, fontSize: 16 }}>App version {version}</Text>
      <Text style={{ color: colors.muted, marginTop: 2, marginBottom: 8 }}>
        {Updates.channel === 'preview' ? 'Test app' : 'Arna One'}{Updates.isEnabled ? updated : ''}
      </Text>
      <ErrorBanner message={fail} />
      {state === 'latest' ? <Text accessibilityLiveRegion="polite" style={{ color: colors.ok, marginBottom: 8 }}>You have the latest version.</Text> : null}
      {Updates.isEnabled ? (
        <Button title={LABEL[state]} variant="secondary" icon="refresh-outline" busy={busy} onPress={() => void check()} />
      ) : null}
    </Card>
  );
}
