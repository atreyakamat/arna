import * as Location from 'expo-location';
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
const inTime = <T,>(p: Promise<T>) => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise<never>((_ok, no) => { t = setTimeout(() => no(new Error('no position in time')), FIX_MS); })]).finally(() => clearTimeout(t));
};

const NONE = { latitude: null, longitude: null, accuracyM: null, mocked: false };

/**
 * One foreground fix for a check-in/out [SOW 3.2]. Permission refused -> 'denied'. A failed or empty
 * reading is retried exactly once, then reported as 'unavailable'. No background tracking, ever.
 */
export async function acquireFix(): Promise<Fix> {
  let perm = await Location.getForegroundPermissionsAsync();
  if (perm.status !== 'granted') perm = await Location.requestForegroundPermissionsAsync();
  if (perm.status !== 'granted') return { gpsState: 'denied', ...NONE };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const p = await inTime(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }));
      return {
        gpsState: 'ok',
        latitude: p.coords.latitude,
        longitude: p.coords.longitude,
        accuracyM: p.coords.accuracy ?? null,
        mocked: p.mocked === true,
      };
    } catch {
      // fall through to the single retry
    }
  }
  return { gpsState: 'unavailable', ...NONE };
}
