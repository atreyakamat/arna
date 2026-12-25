// Phone permissions in one place, so the app can ask for everything up front (Set up your phone screen)
// and every later screen can explain a "no" instead of failing.
import { Linking, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { ensureChannels } from './push';

/** ok: allowed. ask: not asked yet. blocked: refused and the phone will not ask again (needs Settings). off: allowed for the app but the phone's own location switch is off. */
export type PermState = 'ok' | 'ask' | 'blocked' | 'off' | 'unsupported';

const toState = (p: { status: string; canAskAgain: boolean }): PermState =>
  p.status === 'granted' ? 'ok' : p.status === 'denied' && !p.canAskAgain ? 'blocked' : 'ask';

export async function locationState(): Promise<PermState> {
  try {
    const state = toState(await Location.getForegroundPermissionsAsync());
    return state === 'ok' ? await withServices(state) : state;
  } catch { return 'unsupported'; }
}
export async function askLocation(): Promise<PermState> {
  try {
    const state = toState(await Location.requestForegroundPermissionsAsync());
    return state === 'ok' ? await withServices(state) : state;
  } catch { return 'unsupported'; }
}
/** Permission granted is not enough: the phone's own Location switch must also be on, or no position can be read. */
async function withServices(state: PermState): Promise<PermState> {
  try { return (await Location.hasServicesEnabledAsync()) ? state : 'off'; } catch { return state; }
}
export async function notificationState(): Promise<PermState> {
  if (Platform.OS === 'web') return 'unsupported';
  try { return toState(await Notifications.getPermissionsAsync()); } catch { return 'unsupported'; }
}
export async function askNotifications(): Promise<PermState> {
  if (Platform.OS === 'web') return 'unsupported';
  try {
    await ensureChannels().catch(() => undefined); // some Android versions only ask once a channel exists
    return toState(await Notifications.requestPermissionsAsync());
  } catch { return 'unsupported'; }
}
export async function cameraState(): Promise<PermState> {
  if (Platform.OS === 'web') return 'unsupported';
  try { return toState(await ImagePicker.getCameraPermissionsAsync()); } catch { return 'unsupported'; }
}
export async function askCamera(): Promise<PermState> {
  if (Platform.OS === 'web') return 'unsupported';
  try { return toState(await ImagePicker.requestCameraPermissionsAsync()); } catch { return 'unsupported'; }
}
/** The phone's own Location switch, which is not on the app's settings page. */
export const openLocationSettings = () =>
  void (Platform.OS === 'android' ? Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS') : Linking.openSettings()).catch(() => openPhoneSettings());
export const openPhoneSettings = () => void Linking.openSettings().catch(() => undefined);

// v2: location and camera were added, so phones set up before see the screen once more
const KEY = 'arna.setup.v2';
let memory = false; // fallback when secure storage is not available (browser preview)
export async function setupDone(): Promise<boolean> {
  try { return (await SecureStore.getItemAsync(KEY)) === '1'; } catch { return memory; }
}
export async function markSetupDone(): Promise<void> {
  memory = true;
  try { await SecureStore.setItemAsync(KEY, '1'); } catch { /* keep the in-memory flag */ }
}

/** The welcome guide is shown once for each person on this phone. */
const welcomeKey = (profileId: string) => `arna.welcome.v1.${profileId.replace(/[^A-Za-z0-9._-]/g, '')}`;
const welcomed = new Set<string>();
export async function welcomeSeen(profileId: string): Promise<boolean> {
  if (welcomed.has(profileId)) return true;
  try { return (await SecureStore.getItemAsync(welcomeKey(profileId))) === '1'; } catch { return false; }
}
export async function markWelcomeSeen(profileId: string): Promise<void> {
  welcomed.add(profileId);
  try { await SecureStore.setItemAsync(welcomeKey(profileId), '1'); } catch { /* keep the in-memory flag */ }
}
