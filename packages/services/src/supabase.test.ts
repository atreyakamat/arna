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
    expect(toShift({ id: 's', name: 'Day', start_time: '09:00:00', end_time: '18:00:00', grace_minutes: 10 }))
      .toEqual({ id: 's', name: 'Day', startTime: '09:00', endTime: '18:00', graceMinutes: 10 });
    expect(toWorkplace({ id: 'w', name: 'Shop', address: null, latitude: 1, longitude: 2, geofence_radius_m: 200, is_active: true }))
      .toEqual({ id: 'w', name: 'Shop', latitude: 1, longitude: 2, geofenceRadiusM: 200, isActive: true });
    expect(toWeekly({ employee_id: 'e', weekday: 1, shift_id: 's', valid_from: '2026-12-17', valid_to: null }))
      .toEqual({ employeeId: 'e', weekday: 1, shiftId: 's', validFrom: '2026-12-17', validTo: null });
  });
});
