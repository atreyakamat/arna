import { Linking, Platform } from 'react-native';
import * as Location from 'expo-location';
import { finerReading, isRough, type Reading } from '@arna/services';
import type { GpsState } from '@arna/validation';

export interface Fix {
  gpsState: GpsState;
  latitude: number | null;
  longitude: number | null;
  accuracyM: number | null;
  /** Android only: the position came from a fake-location app. Sent with the check-in so management sees it flagged. */
  mocked: boolean;
}

/** Indoors a phone can search for a position for minutes. Nobody should stand at the door that long: give up and send "unavailable". */
const FIX_MS = 15_000;
/** A second look for a finer position is only a bonus, so it gets less time. */
const FINER_MS = 6_000;
const inTime = <T,>(p: Promise<T>, ms: number) => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_ok, no) => { t = setTimeout(() => no(new Error('no position in time')), ms); })]).finally(() => clearTimeout(t));
};

const NONE = { latitude: null, longitude: null, accuracyM: null, mocked: false };

/**
 * One foreground fix for a check-in/out [SOW 3.2]. Permission refused -> 'denied'. A failed or empty
 * reading is retried exactly once, then reported as 'unavailable'. A rough one (the first reading indoors often is) is
 * also retried once and the finer of the two is sent. No background tracking, ever.
 */
export async function acquireFix(): Promise<Fix> {
  let perm = await Location.getForegroundPermissionsAsync();
  if (perm.status !== 'granted') perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') return { gpsState: 'denied', ...NONE };

  let best: Reading | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const p = await inTime(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), best ? FINER_MS : FIX_MS);
      const read: Reading = { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy ?? null, mocked: p.mocked === true };
      best = best ? finerReading(best, read) : read;
      if (!isRough(best)) break;
    } catch {
      // fall through to the single retry
    }
  }
  return best ? { gpsState: 'ok', ...best } : { gpsState: 'unavailable', ...NONE };
}

/**
 * Called before a check-in or check-out: nothing is sent until the permission is given and the phone's switch is on.
 * Only the phone's own questions and settings are shown; the app adds no wording of its own.
 */
export async function ensureLocation(): Promise<boolean> {
  const settings = () => Linking.openSettings().catch(() => undefined);
  let perm = await Location.getForegroundPermissionsAsync();
  if (perm.status !== 'granted') perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') {
    await settings();
    return false;
  }
  if (await Location.hasServicesEnabledAsync()) return true;
  if (Platform.OS === 'android') {
    // the system's "turn on" box; refusing it rejects
    try { await Location.enableNetworkProviderAsync(); } catch { return false; }
  } else {
    await settings();
  }
  return Location.hasServicesEnabledAsync();
}
