// Confirmed business rules (docs/product-scope.md, docs/decisions-and-open-items.md).
export const APP_TIMEZONE = 'Asia/Kolkata';
export const DEFAULT_GEOFENCE_RADIUS_M = 200;
export const MAX_GEOFENCE_RADIUS_M = 1000;
export const GPS_RETRY_COUNT = 1;
export const LATE_GRACE_MINUTES = 10;
export const MAX_REPORT_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_MIME = ['image/jpeg', 'image/png', 'application/pdf'] as const;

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

export function isInsideGeofence(distanceM: number, radiusM: number = DEFAULT_GEOFENCE_RADIUS_M) {
  return distanceM <= radiusM;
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
