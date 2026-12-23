import { describe, expect, it } from 'vitest';
import { loginIdFor, mapDbError, toProfile, toShift, toWeekly, toWorkplace } from './supabase';

describe('supabase adapter helpers', () => {
  it('maps a phone to the internal login ID without the plus sign', () => {
    expect(loginIdFor('+919000000003')).toBe('919000000003@phone.arna.internal');
  });
  it('maps database errors to safe service errors', () => {
    expect(mapDbError({ code: '42501' }).code).toBe('FORBIDDEN');
    expect(mapDbError({ code: 'PGRST116' }).code).toBe('NOT_FOUND');
    expect(mapDbError({ code: '23505' }).code).toBe('CONFLICT');
    expect(mapDbError({ code: '23P01' }).code).toBe('CONFLICT');
    expect(mapDbError({ code: '23514', message: 'bad' }).code).toBe('VALIDATION');
    const unknown = mapDbError({ code: 'XX000', message: 'relation "secret_table" does not exist' });
    expect(unknown.code).toBe('UNAVAILABLE');
    expect(unknown.message).not.toContain('secret_table'); // internals never reach the UI
  });
  it('maps rows to domain types', () => {
    expect(toProfile({ id: 'p', phone_e164: '+919000000003', full_name: 'A', role: 'employee', must_change_password: true, is_active: true }))
      .toEqual({ id: 'p', phone: '+919000000003', fullName: 'A', role: 'employee', mustChangePassword: true, isActive: true });
    expect(toShift({ id: 's', name: 'Day', start_time: '09:00:00', end_time: '18:00:00', grace_minutes: 10, break_minutes: 60 }))
      .toEqual({ id: 's', name: 'Day', startTime: '09:00', endTime: '18:00', graceMinutes: 10, breakMinutes: 60 });
    expect(toWorkplace({ id: 'w', name: 'Shop', address: null, latitude: 1, longitude: 2, geofence_radius_m: 200, is_active: true, grace_minutes: 15 }))
      .toEqual({ id: 'w', name: 'Shop', latitude: 1, longitude: 2, geofenceRadiusM: 200, isActive: true, kind: 'property', graceMinutes: 15 });
    expect(toWeekly({ employee_id: 'e', weekday: 1, shift_id: 's', valid_from: '2026-12-17', valid_to: null }))
      .toEqual({ employeeId: 'e', weekday: 1, shiftId: 's', validFrom: '2026-12-17', validTo: null });
  });
});

describe('mapDbError never shows raw database text', () => {
  const raw = (code: string, c: string) => ({ code, message: `insert or update on table "t" violates foreign key constraint "${c}"` });
  it('uses plain text for known constraints', () => {
    expect(mapDbError({ code: '23505', message: 'duplicate key value violates unique constraint "profiles_phone_e164_key"' }).message).toBe('That phone number is already registered');
    expect(mapDbError({ code: '23505', message: 'duplicate key value violates unique constraint "profiles_single_admin"' }).message).toBe('There is only one Admin account');
  });
  it('uses a generic line for unknown constraints', () => {
    const e = mapDbError(raw('23503', 'some_future_fk'));
    expect(e.code).toBe('VALIDATION');
    expect(e.message).not.toMatch(/constraint|violates|table/i);
  });
  it('keeps our own plain-language RAISE messages', () => {
    expect(mapDbError({ code: '22023', message: 'A reason is required' }).message).toBe('A reason is required');
  });
});

