import { APP_TIMEZONE, DEFAULT_GEOFENCE_RADIUS_M, LATE_GRACE_MINUTES } from '@arna/shared';

/**
 * 09:10 is on time for a 09:00 shift; anything after 09:10 is late.
 * Both arguments are instants; compare in ms so timezone does not matter.
 */
export function isLate(
  checkInAt: Date,
  shiftStartAt: Date,
  graceMinutes: number = LATE_GRACE_MINUTES,
): boolean {
  return checkInAt.getTime() > shiftStartAt.getTime() + graceMinutes * 60_000;
}

/** Great-circle distance in metres (haversine). */
export function distanceMetres(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** How far the work area stretches, at most, for a phone that is unsure of its position. */
export const GPS_ALLOWANCE_MAX_M = 50;
/** Inside the work area, allowing for the accuracy the phone reports, up to 50 m (owner, 1 Jan 2027). */
export function isInsideGeofence(distanceM: number, radiusM: number = DEFAULT_GEOFENCE_RADIUS_M, accuracyM: number | null = null) {
  return distanceM <= radiusM + Math.min(Math.max(accuracyM ?? 0, 0), GPS_ALLOWANCE_MAX_M);
}

/** Today's (or a given instant's) calendar date in Asia/Kolkata as YYYY-MM-DD. */
export function istDate(at: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE }).format(at);
}

/**
 * Parses "15.5937, 73.8081" (as copied from Google Maps) into coordinates.
 * Returns null if it is not two in-range numbers.
 */
export function parseCoordinates(input: string): { latitude: number; longitude: number } | null {
  const m = input.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}
