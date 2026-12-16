import { describe, expect, it } from 'vitest';
import { addDays, resolveDay, weekdayOf } from './schedule';
import { distanceMetres, isInsideGeofence, isLate, istDate, parseCoordinates } from './rules';

describe('late rule (09:00 shift, 10 min grace)', () => {
  const start = new Date('2026-01-12T03:30:00Z'); // 09:00 IST
  const at = (ms: number) => new Date(start.getTime() + ms);
  it('exactly 09:10:00.000 is on time', () => expect(isLate(at(10 * 60_000), start)).toBe(false));
  it('09:10:00.001 is late', () => expect(isLate(at(10 * 60_000 + 1), start)).toBe(true));
  it('early check-in is on time', () => expect(isLate(at(-3_600_000), start)).toBe(false));
  it('grace of 0 makes 1 ms late', () => expect(isLate(at(1), start, 0)).toBe(true));
});

describe('geofence', () => {
  const p = { latitude: 15.5937, longitude: 73.8081 };
  it('same point is 0 m', () => expect(distanceMetres(p, p)).toBe(0));
  it('radius boundary is inclusive', () => {
    expect(isInsideGeofence(200)).toBe(true);
    expect(isInsideGeofence(200.01)).toBe(false);
  });
  it('NaN distance is never inside (fails closed)', () => expect(isInsideGeofence(Number.NaN)).toBe(false));
  it('~111 m per 0.001 degree of latitude', () => {
    const d = distanceMetres(p, { ...p, latitude: p.latitude + 0.001 });
    expect(d).toBeGreaterThan(110);
    expect(d).toBeLessThan(112);
  });
  it('works across the antimeridian', () => {
    const d = distanceMetres({ latitude: 0, longitude: 179.9999 }, { latitude: 0, longitude: -179.9999 });
    expect(d).toBeLessThan(30);
  });
});

describe('parseCoordinates', () => {
  it.each([
    ['15.5937, 73.8081', 15.5937, 73.8081],
    ['15.5937,73.8081', 15.5937, 73.8081],
    ['15.5937 73.8081', 15.5937, 73.8081],
    ['  -33.8, 151.2  ', -33.8, 151.2],
    ['90,180', 90, 180],
  ])('positive: %s', (input, lat, lon) => {
    expect(parseCoordinates(input)).toEqual({ latitude: lat, longitude: lon });
  });
  it.each(['', 'abc', '15.5937', '15.5937,', '91,0', '0,181', '1e3,5', '(15.5,73.8)', '15.5; 73.8', '15.5,73.8,9'])(
    'negative: "%s"',
    (input) => expect(parseCoordinates(input)).toBeNull(),
  );
  it('ambiguous: a lat,lon swapped by the user is accepted if in range (cannot be detected)', () => {
    // Goa is lat 15.5, lon 73.8. Typing it as 73.8, 15.5 is still a valid pair — document, do not guess.
    expect(parseCoordinates('73.8, 15.5')).toEqual({ latitude: 73.8, longitude: 15.5 });
  });
});

describe('IST calendar date', () => {
  it('rolls over at 18:30 UTC', () => {
    expect(istDate(new Date('2026-12-15T18:29:59Z'))).toBe('2026-12-15');
    expect(istDate(new Date('2026-12-15T18:30:00Z'))).toBe('2026-12-16');
  });
  it('handles year end and leap day', () => {
    expect(istDate(new Date('2026-12-31T18:30:00Z'))).toBe('2027-01-01');
    expect(istDate(new Date('2028-02-28T18:30:00Z'))).toBe('2028-02-29');
  });
});

describe('date arithmetic', () => {
  it('adds across month, year and leap boundaries', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
  it('weekday is independent of runtime timezone', () => {
    expect(weekdayOf('2026-12-15')).toBe(2); // Tuesday
  });
});

describe('schedule resolution edge cases', () => {
  const weekly = (validFrom: string, validTo: string | null, shiftId: string) => ({
    employeeId: 'e1', weekday: 1, shiftId, validFrom, validTo,
  });
  it('validFrom and validTo are both inclusive', () => {
    const w = [weekly('2026-01-05', '2026-01-19', 'A')];
    const i = { employeeId: 'e1', weekly: w, holidays: [], overrides: [] };
    expect(resolveDay('2026-01-05', i).kind).toBe('working');
    expect(resolveDay('2026-01-19', i).kind).toBe('working');
    expect(resolveDay('2026-01-26', i).kind).toBe('off');
    expect(resolveDay('2025-12-29', i).kind).toBe('off');
  });
  it('ambiguous: overlapping rows resolve to the latest validFrom (DB forbids the overlap)', () => {
    const w = [weekly('2026-01-01', null, 'OLD'), weekly('2026-01-12', null, 'NEW')];
    const i = { employeeId: 'e1', weekly: w, holidays: [], overrides: [] };
    expect(resolveDay('2026-01-12', i)).toMatchObject({ shiftId: 'NEW' });
    expect(resolveDay('2026-01-05', i)).toMatchObject({ shiftId: 'OLD' });
  });
  it("another employee's override never leaks in", () => {
    const i = {
      employeeId: 'e1', weekly: [weekly('2026-01-01', null, 'A')], holidays: [],
      overrides: [{ employeeId: 'e2', date: '2026-01-12', isOff: true, shiftId: null }],
    };
    expect(resolveDay('2026-01-12', i)).toMatchObject({ kind: 'working' });
  });
  it('an override to work beats a holiday', () => {
    const i = {
      employeeId: 'e1', weekly: [], holidays: [{ date: '2026-01-26', name: 'Republic Day' }],
      overrides: [{ employeeId: 'e1', date: '2026-01-26', isOff: false, shiftId: 'S' }],
    };
    expect(resolveDay('2026-01-26', i)).toEqual({ kind: 'working', shiftId: 'S', source: 'override' });
  });
});

