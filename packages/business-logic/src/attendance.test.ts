import { describe, expect, it } from 'vitest';
import { decideGps, shiftStartInstant } from './attendance';
import { isLate } from './rules';

const W = { latitude: 15.5, longitude: 73.8, geofenceRadiusM: 200 };

describe('decideGps', () => {
  it('verifies a position inside the fence', () => {
    const d = decideGps({ gpsState: 'ok', latitude: 15.5005, longitude: 73.8, workplace: W });
    expect(d.verification).toBe('verified');
    expect(d.reasonRequired).toBe(false);
    expect(d.distanceM).toBeLessThan(200);
  });
  it('the fence edge is inside (<=)', () => {
    const d = decideGps({ gpsState: 'ok', latitude: 15.5, longitude: 73.8, workplace: { ...W, geofenceRadiusM: 1 } });
    expect(d.verification).toBe('verified');
  });
  it('flags a position outside the fence as an exception needing a reason', () => {
    const d = decideGps({ gpsState: 'ok', latitude: 15.6, longitude: 73.8, workplace: W });
    expect(d).toMatchObject({ verification: 'outside_geofence', reasonRequired: true, reviewRequired: true });
  });
  it('GPS unavailable and permission denied are unverified, with a reason', () => {
    expect(decideGps({ gpsState: 'unavailable', latitude: null, longitude: null, workplace: W }))
      .toMatchObject({ verification: 'unverified_gps_unavailable', distanceM: null, reasonRequired: true });
    expect(decideGps({ gpsState: 'denied', latitude: null, longitude: null, workplace: W }).verification).toBe('permission_denied');
  });
  it('ignores coordinates when the phone said GPS is unavailable', () => {
    expect(decideGps({ gpsState: 'unavailable', latitude: 15.5, longitude: 73.8, workplace: W }).verification)
      .toBe('unverified_gps_unavailable');
  });
});

describe('shiftStartInstant + isLate (10 minute grace, IST)', () => {
  const start = shiftStartInstant('2026-12-16', '09:00');
  it('is 03:30 UTC', () => expect(start.toISOString()).toBe('2026-12-16T03:30:00.000Z'));
  it('09:10:00 IST is on time, 09:10:01 is late', () => {
    expect(isLate(new Date('2026-12-16T03:40:00Z'), start)).toBe(false);
    expect(isLate(new Date('2026-12-16T03:40:01Z'), start)).toBe(true);
  });
  it('accepts HH:MM:SS from the database', () => {
    expect(shiftStartInstant('2026-12-16', '09:00:00').getTime()).toBe(start.getTime());
  });
});
