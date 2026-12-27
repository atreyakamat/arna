import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppState, Text, View } from 'react-native';
import * as Updates from 'expo-updates';
import { UPDATE_DOWNLOAD_LIMIT_MS, UPDATE_POSTPONE_MS, updateRequired, withinTime } from '@arna/business-logic';
import { Button, ErrorBanner, colors } from './ui';

/**
 * Looks for a newer version when the app is opened or brought back to the front. If there is one, it must be
 * installed before anything else can be used. No internet, or nothing new: the app carries on as usual. If the download
 * fails or hangs (a weak signal), the person can carry on for a while, so nobody is kept from checking in.
 */
export function RequiredUpdate({ children }: { children: ReactNode }) {
  const { isUpdatePending } = Updates.useUpdates();
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const [postponedUntil, setPostponedUntil] = useState<number | null>(null);

  const check = useCallback(async () => {
    if (!Updates.isEnabled) return;
    try {
      const found = await Updates.checkForUpdateAsync();
      setAvailable(found.isAvailable || !!found.isRollBackToEmbedded);
    } catch {
      // offline or the update server is unreachable: do not lock people out
    }
  }, []);

  useEffect(() => {
    void check();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void check(); });
    return () => sub.remove();
  }, [check]);

  async function install() {
    setBusy(true);
    setFail(null);
    try {
      if (!isUpdatePending) {
        const got = await withinTime(Updates.fetchUpdateAsync(), UPDATE_DOWNLOAD_LIMIT_MS);
        // nothing the phone can use (for example a version that failed to start before): do not trap the person here
        if (!got.isNew && !got.isRollBackToEmbedded) { setAvailable(false); setBusy(false); return; }
      }
      await Updates.reloadAsync(); // the app restarts here
    } catch {
      setBusy(false);
      setFail('Could not install the update. Check your internet and try again.');
    }
  }

  if (!Updates.isEnabled || !updateRequired({ pending: isUpdatePending, available, postponedUntil })) return <>{children}</>;
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: colors.bg }}>
      <Text accessibilityRole="header" style={{ fontSize: 22, fontWeight: '700', color: colors.ink, marginBottom: 8 }}>Update required</Text>
      <Text style={{ color: colors.muted, marginBottom: 20 }}>A new version of the app is ready. Install it to continue.</Text>
      <ErrorBanner message={fail} />
      <Button title={busy ? 'Installing…' : 'Install update'} icon="download-outline" busy={busy} onPress={() => void install()} />
      {fail && !isUpdatePending && !busy ? (
        <Button title="Use the app for now" variant="ghost" onPress={() => { setFail(null); setPostponedUntil(Date.now() + UPDATE_POSTPONE_MS); }} />
      ) : null}
    </View>
  );
}
