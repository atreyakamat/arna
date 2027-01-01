import { describe, expect, it } from 'vitest';
import { decideGps, shiftStartInstant, toIstInstant } from './attendance';
import { isLate } from './rules';

const W = { latitude: 15.5, longitude: 73.8, geofenceRadiusM: 200 };

describe('decideGps', () => {
  it('allows for the accuracy the phone reports, up to 50 m', () => {
    const at = (metres: number, accuracyM: number | null) =>
      decideGps({ gpsState: 'ok', latitude: 15.5 + metres / 111_194.93, longitude: 73.8, accuracyM, workplace: { ...W, latitude: 15.5, longitude: 73.8, geofenceRadiusM: 100 } }).verification;
    expect([at(102, 27), at(149, 100), at(100, null)]).toEqual(['verified', 'verified', 'verified']);
    expect([at(102, 1), at(151, 100), at(234, 100), at(400, 5000), at(102, null), at(102, -30)]).toEqual(Array(6).fill('outside_geofence'));
  });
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
  it('09:15:00 IST is on time, 09:15:01 is late', () => {
    expect(isLate(new Date('2026-12-16T03:45:00Z'), start)).toBe(false);
    expect(isLate(new Date('2026-12-16T03:45:01Z'), start)).toBe(true);
  });
  it('accepts HH:MM:SS from the database', () => {
    expect(shiftStartInstant('2026-12-16', '09:00:00').getTime()).toBe(start.getTime());
  });
});

describe('toIstInstant', () => {
  it('converts IST wall time to a UTC instant', () => expect(toIstInstant('2026-12-16', '18:30')).toBe('2026-12-16T13:00:00.000Z'));
  it('handles midnight boundaries', () => {
    expect(toIstInstant('2026-12-16', '00:00')).toBe('2026-12-15T18:30:00.000Z');
    expect(toIstInstant('2026-12-16', '23:59')).toBe('2026-12-16T18:29:00.000Z');
  });
  it.each([['2026-02-31', '10:00'], ['2026-13-01', '10:00'], ['2026-12-16', '24:00'], ['2026-12-16', '9:00'], ['2026-12-16', '10:60'], ['16-12-2026', '10:00'], ['', ''], ['2026-12-16', '10:00 '], ['2026-12-16T', '10:00']])('rejects %s %s', (d, t) => expect(toIstInstant(d, t)).toBeNull());
});
