// Phone permissions in one place, so the app can ask for everything up front (Set up your phone screen)
// and every later screen can explain a "no" instead of failing.
import { Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';

/** ok: allowed. ask: not asked yet. blocked: refused and the phone will not ask again (needs Settings). */
export type PermState = 'ok' | 'ask' | 'blocked' | 'unsupported';

const toState = (p: { status: string; canAskAgain: boolean }): PermState =>
  p.status === 'granted' ? 'ok' : p.status === 'denied' && !p.canAskAgain ? 'blocked' : 'ask';

export async function locationState(): Promise<PermState> {
  try { return toState(await Location.getForegroundPermissionsAsync()); } catch { return 'unsupported'; }
}
export async function askLocation(): Promise<PermState> {
  try { return toState(await Location.requestForegroundPermissionsAsync()); } catch { return 'unsupported'; }
}
export async function notificationState(): Promise<PermState> {
  if (Platform.OS === 'web') return 'unsupported';
  try { return toState(await Notifications.getPermissionsAsync()); } catch { return 'unsupported'; }
}
export async function askNotifications(): Promise<PermState> {
  if (Platform.OS === 'web') return 'unsupported';
  try { return toState(await Notifications.requestPermissionsAsync()); } catch { return 'unsupported'; }
}
export const openPhoneSettings = () => void Linking.openSettings().catch(() => undefined);

const KEY = 'arna.setup.v1';
let memory = false; // fallback when secure storage is not available (browser preview)
export async function setupDone(): Promise<boolean> {
  try { return (await SecureStore.getItemAsync(KEY)) === '1'; } catch { return memory; }
}
export async function markSetupDone(): Promise<void> {
  memory = true;
  try { await SecureStore.setItemAsync(KEY, '1'); } catch { /* keep the in-memory flag */ }
}
