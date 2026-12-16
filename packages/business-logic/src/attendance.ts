import type { AttendanceVerification, GpsState } from '@arna/validation';
import { distanceMetres, isInsideGeofence } from './rules';

export interface GpsDecision {
  verification: AttendanceVerification;
  distanceM: number | null;
  /** Anything other than a verified check needs a reason and goes to management review. */
  reasonRequired: boolean;
  reviewRequired: boolean;
}

/** The four outcomes of SOW 3.2. Mirrors the server (record_attendance in 0009); the server is the authority. */
export function decideGps(input: {
  gpsState: GpsState;
  latitude: number | null;
  longitude: number | null;
  workplace: { latitude: number; longitude: number; geofenceRadiusM: number };
}): GpsDecision {
  if (input.gpsState === 'ok' && input.latitude !== null && input.longitude !== null) {
    const distanceM = distanceMetres(
      { latitude: input.latitude, longitude: input.longitude },
      input.workplace,
    );
    const inside = isInsideGeofence(distanceM, input.workplace.geofenceRadiusM);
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
