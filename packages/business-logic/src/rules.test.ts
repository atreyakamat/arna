import { describe, expect, it } from 'vitest';
import { distanceMetres, isInsideGeofence, isLate, istDate, parseCoordinates } from './rules';
import { createEmployeeSchema, normalisePhone, attachmentSchema } from '@arna/validation';

const shift = new Date('2026-01-12T03:30:00Z'); // 09:00 IST

describe('late grace period', () => {
  it('09:10 is on time', () => expect(isLate(new Date('2026-01-12T03:40:00Z'), shift)).toBe(false));
  it('09:10:01 is late', () => expect(isLate(new Date('2026-01-12T03:40:01Z'), shift)).toBe(true));
  it('09:00 is on time', () => expect(isLate(shift, shift)).toBe(false));
});

describe('geofence', () => {
  const a = { latitude: 15.4909, longitude: 73.8278 };
  it('same point is 0 m', () => expect(distanceMetres(a, a)).toBe(0));
  it('~111 m per 0.001 deg latitude', () => {
    const d = distanceMetres(a, { ...a, latitude: a.latitude + 0.001 });
    expect(d).toBeGreaterThan(105);
    expect(d).toBeLessThan(115);
  });
  it('200 m default boundary is inclusive', () => {
    expect(isInsideGeofence(200)).toBe(true);
    expect(isInsideGeofence(200.1)).toBe(false);
  });
});

describe('phone validation', () => {
  it('normalises common formats', () => {
    expect(normalisePhone('98765 43210')).toBe('+919876543210');
    expect(normalisePhone('+91-98765-43210')).toBe('+919876543210');
  });
  it('rejects non +91 / wrong length', () => {
    expect(createEmployeeSchema.safeParse({ fullName: 'A', phone: '12345' }).success).toBe(false);
    expect(createEmployeeSchema.safeParse({ fullName: 'A', phone: '+14155550123' }).success).toBe(false);
  });
  it('accepts valid and defaults role to employee', () => {
    const r = createEmployeeSchema.parse({ fullName: 'A', phone: '9876543210' });
    expect(r.phone).toBe('+919876543210');
    expect(r.role).toBe('employee');
  });
});

describe('attachments', () => {
  it('accepts 10 MB pdf, rejects >10 MB and unsupported types', () => {
    expect(attachmentSchema.safeParse({ mimeType: 'application/pdf', sizeBytes: 10 * 1024 * 1024 }).success).toBe(true);
    expect(attachmentSchema.safeParse({ mimeType: 'application/pdf', sizeBytes: 10 * 1024 * 1024 + 1 }).success).toBe(false);
    expect(attachmentSchema.safeParse({ mimeType: 'image/gif', sizeBytes: 100 }).success).toBe(false);
  });
});

describe('parseCoordinates', () => {
  it('parses Google Maps style pairs', () => {
    expect(parseCoordinates('15.5937, 73.8081')).toEqual({ latitude: 15.5937, longitude: 73.8081 });
    expect(parseCoordinates(' -33.86 151.21 ')).toEqual({ latitude: -33.86, longitude: 151.21 });
  });
  it('rejects junk and out-of-range values', () => {
    expect(parseCoordinates('hello')).toBeNull();
    expect(parseCoordinates('95, 10')).toBeNull();
    expect(parseCoordinates('10, 190')).toBeNull();
    expect(parseCoordinates('15.5')).toBeNull();
  });
});

describe('istDate', () => {
  it('rolls over at IST midnight, not UTC', () => {
    expect(istDate(new Date('2026-01-11T18:29:00Z'))).toBe('2026-01-11'); // 23:59 IST
    expect(istDate(new Date('2026-01-11T18:31:00Z'))).toBe('2026-01-12'); // 00:01 IST
  });
});
