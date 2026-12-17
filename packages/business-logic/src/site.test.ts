import { describe, expect, it } from 'vitest';
import { decideGps } from './attendance';
import { distanceMetres } from './rules';

// The first real workplace: "Arna Luxury Living" (pin from the client's Google Maps link), 200 m fence.
const SITE = { latitude: 15.5932542, longitude: 73.7742848, geofenceRadiusM: 200 };

const M_PER_DEG_LAT = (Math.PI / 180) * 6_371_000; // ~111.19 km
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((SITE.latitude * Math.PI) / 180);
const north = (m: number) => ({ latitude: SITE.latitude + m / M_PER_DEG_LAT, longitude: SITE.longitude });
const east = (m: number) => ({ latitude: SITE.latitude, longitude: SITE.longitude + m / M_PER_DEG_LNG });
const at = (p: { latitude: number; longitude: number }) =>
  decideGps({ gpsState: 'ok', latitude: p.latitude, longitude: p.longitude, workplace: SITE });

describe('first workplace geofence (real coordinates)', () => {
  it('coordinates are in Goa, India (guards against a swapped lat/lng)', () => {
    expect(SITE.latitude).toBeGreaterThan(14.9);
    expect(SITE.latitude).toBeLessThan(15.9);
    expect(SITE.longitude).toBeGreaterThan(73.6);
    expect(SITE.longitude).toBeLessThan(74.4);
  });

  it('standing on the pin is verified at ~0 m', () => {
    const d = at(SITE);
    expect(d.verification).toBe('verified');
    expect(d.distanceM).toBeLessThan(1);
  });

  it.each([50, 150, 190])('%i m away (north or east) is verified', (m) => {
    expect(at(north(m)).verification).toBe('verified');
    expect(at(east(m)).verification).toBe('verified');
  });

  it.each([210, 300, 1000, 5000])('%i m away (north or east) is outside, flagged, reason required', (m) => {
    for (const p of [north(m), east(m)]) {
      expect(at(p)).toMatchObject({ verification: 'outside_geofence', reasonRequired: true });
    }
  });

  it('measured distance is accurate to a few metres', () => {
    expect(Math.abs(distanceMetres(north(120), SITE) - 120)).toBeLessThan(2);
    expect(Math.abs(distanceMetres(east(120), SITE) - 120)).toBeLessThan(2);
  });

  it('swapped lat/lng is caught: it lands thousands of km away', () => {
    const swapped = { latitude: SITE.longitude, longitude: SITE.latitude };
    const d = at(swapped);
    expect(d.verification).toBe('outside_geofence');
    expect(d.distanceM).toBeGreaterThan(1_000_000);
  });

  it('no GPS never counts as verified, even on the pin', () => {
    expect(decideGps({ gpsState: 'unavailable', latitude: SITE.latitude, longitude: SITE.longitude, workplace: SITE }).verification)
      .toBe('unverified_gps_unavailable');
  });
});
