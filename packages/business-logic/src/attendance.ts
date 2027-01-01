import type { AttendanceVerification, GpsState } from '@arna/validation';
import { distanceMetres, isInsideGeofence, istDate } from './rules';

export interface GpsDecision {
  verification: AttendanceVerification;
  distanceM: number | null;
  /** Anything other than a verified check needs a reason and goes to management review. */
  reasonRequired: boolean;
  reviewRequired: boolean;
}

/** The four outcomes of SOW 3.2. Mirrors the server (record_attendance in 0009, accuracy in 0082); the server is the authority. */
export function decideGps(input: {
  gpsState: GpsState;
  latitude: number | null;
  longitude: number | null;
  /** How far out the phone says it may be, in metres. */
  accuracyM?: number | null;
  workplace: { latitude: number; longitude: number; geofenceRadiusM: number };
}): GpsDecision {
  if (input.gpsState === 'ok' && input.latitude !== null && input.longitude !== null) {
    const distanceM = distanceMetres(
      { latitude: input.latitude, longitude: input.longitude },
      input.workplace,
    );
    const inside = isInsideGeofence(distanceM, input.workplace.geofenceRadiusM, input.accuracyM);
    return {
      verification: inside ? 'verified' : 'outside_geofence',
      distanceM,
      reasonRequired: !inside,
      reviewRequired: !inside,
    };
  }
  return {
    verification: input.gpsState === 'denied' ? 'permission_denied' : 'unverified_gps_unavailable',
    distanceM: null,
    reasonRequired: true,
    reviewRequired: true,
  };
}

/** The instant a shift starts on an IST calendar date ('HH:MM' or 'HH:MM:SS'). */
export function shiftStartInstant(istDateStr: string, startTime: string): Date {
  const hhmmss = startTime.length === 5 ? `${startTime}:00` : startTime;
  return new Date(`${istDateStr}T${hhmmss}+05:30`);
}

/** Instant (ISO, UTC) for an IST date 'YYYY-MM-DD' and 24-hour time 'HH:MM'. Null for anything that is not a real date/time. */
export function toIstInstant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const d = new Date(`${date}T${time}:00+05:30`);
  if (Number.isNaN(d.getTime()) || istDate(d) !== date) return null; // rejects 2026-02-31 style dates
  return d.toISOString();
}
