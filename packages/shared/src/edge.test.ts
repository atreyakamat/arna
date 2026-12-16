import { describe, expect, it } from 'vitest';
import { addDays, resolveDay, weekdayOf } from './schedule';
import { attachmentSchema, createEmployeeSchema, normalisePhone, phoneE164Schema } from './schemas';
import { distanceMetres, isInsideGeofence, isLate, istDate, parseCoordinates } from './rules';
import { passwordSchema } from './domain';

describe('phone numbers', () => {
  it.each([
    ['9876543210', '+919876543210'],
    ['+91 98765 43210', '+919876543210'],
    ['91-9876543210', '+919876543210'],
    ['(98765) 43210', '+919876543210'],
  ])('positive: %s', (input, want) => {
    expect(phoneE164Schema.safeParse(normalisePhone(input)).success).toBe(true);
    expect(normalisePhone(input)).toBe(want);
  });
  it.each([
    ['empty', ''],
    ['too short', '98765'],
    ['too long', '98765432101'],
    ['letters only', 'abcdefghij'],
    ['non-Indian prefix', '+1 415 555 0123'],
  ])('negative: %s is rejected', (_n, input) => {
    expect(phoneE164Schema.safeParse(normalisePhone(input)).success).toBe(false);
  });
  // Ambiguous inputs: documented decision = reject rather than guess.
  it.each([
    ['leading trunk 0 (11 digits)', '09876543210'],
    ['00 international prefix', '0091 9876543210'],
    ['letter inside the number is stripped, leaving 9 digits', '98765 4321a'],
  ])('ambiguous: %s is rejected, never silently "fixed"', (_n, input) => {
    expect(phoneE164Schema.safeParse(normalisePhone(input)).success).toBe(false);
  });
  it('a 10-digit local number that happens to start with 91 is not stripped', () => {
    expect(normalisePhone('9112345678')).toBe('+919112345678');
  });
});

describe('createEmployeeSchema', () => {
  it('defaults role to employee and trims the name', () => {
    expect(createEmployeeSchema.parse({ fullName: '  Asha ', phone: '9876543210' })).toMatchObject({ fullName: 'Asha', role: 'employee' });
  });
  it('rejects blank / whitespace-only names', () => {
    expect(createEmployeeSchema.safeParse({ fullName: '   ', phone: '9876543210' }).success).toBe(false);
  });
  it('rejects an unknown role (no privilege escalation by typo)', () => {
    expect(createEmployeeSchema.safeParse({ fullName: 'A', phone: '9876543210', role: 'root' }).success).toBe(false);
  });
});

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

describe('attachments', () => {
  const ok = { mimeType: 'image/jpeg', sizeBytes: 1024 };
  it('positive: jpeg, png, pdf up to exactly 10 MB', () => {
    for (const m of ['image/jpeg', 'image/png', 'application/pdf'])
      expect(attachmentSchema.safeParse({ mimeType: m, sizeBytes: 10 * 1024 * 1024 }).success).toBe(true);
  });
  it.each([
    ['one byte over the limit', { ...ok, sizeBytes: 10 * 1024 * 1024 + 1 }],
    ['zero bytes', { ...ok, sizeBytes: 0 }],
    ['negative size', { ...ok, sizeBytes: -5 }],
    ['fractional size', { ...ok, sizeBytes: 10.5 }],
    ['gif', { ...ok, mimeType: 'image/gif' }],
    ['executable', { ...ok, mimeType: 'application/x-msdownload' }],
    ['mime in odd case', { ...ok, mimeType: 'IMAGE/JPEG' }],
  ])('negative: %s', (_n, v) => expect(attachmentSchema.safeParse(v).success).toBe(false));
});

describe('password policy (min 6, uppercase, lowercase, symbol)', () => {
  it.each(['Aa-bcd', 'Strong-Pass-9', 'Abc!def', 'Zz@123'])('accepts %s', (p) => {
    expect(passwordSchema.safeParse(p).success).toBe(true);
  });
  it.each([
    ['too short', 'Aa-bc'],
    ['no uppercase', 'aa-bcd'],
    ['no lowercase', 'AA-BCD'],
    ['no symbol', 'Abcdef1'],
    ['empty', ''],
    ['over 72 characters', `Aa-${'x'.repeat(70)}`],
  ])('rejects %s', (_n, p) => expect(passwordSchema.safeParse(p).success).toBe(false));
  it('a space counts as a symbol (ambiguous, accepted)', () => {
    expect(passwordSchema.safeParse('Abc def').success).toBe(true);
  });
});
