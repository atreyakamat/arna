import { useCallback, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { locationState, type PermState } from '../permissions';
import { Banner } from './ui';

/** Home: says when location is not allowed or switched off, and leads to the screen that fixes it. */
export function LocationNeeded() {
  const router = useRouter();
  const [state, setState] = useState<PermState>('ok');
  useFocusEffect(useCallback(() => {
    const check = () => void locationState().then(setState);
    check();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
    return () => sub.remove();
  }, []));
  if (state === 'ok' || state === 'unsupported') return null;
  return <Banner tone="warn" icon="location-outline" title="Turn on location for check-in" detail="Tap to fix it." onPress={() => router.push('/permissions')} />;
}
