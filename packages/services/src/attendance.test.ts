import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { ServiceError, type Services } from './types';
import { mapAttendanceError, toAttendance } from './supabase';

// 16 Dec 2026 is a Wednesday; 10:00 IST = 04:30 UTC. The demo shift is Mon-Sat 09:00-18:00, grace 10.
const at = (hhmmIst: string) => Date.parse(`2026-12-16T${hhmmIst}:00+05:30`);
const SHOP = { latitude: 15.5937, longitude: 73.8081 }; // 'Demo Shop (sample)', 200 m fence
const NEAR = { latitude: 15.5940, longitude: 73.8081 };
const FAR = { latitude: 15.6500, longitude: 73.8081 };

async function setup(timeIst = '09:05') {
  let t = at(timeIst);
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
  const [shop] = await s.workplaces.listForEmployee(s.auth.getSession()!.profileId);
  let n = 0;
  const key = () => `key-${++n}-padding`;
  const go = (s2: Services, over: Record<string, unknown> = {}) =>
    s2.attendance.record({
      workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, accuracyM: 10, reason: null, idempotencyKey: key(), ...over,
    } as never);
  return { s, shop: shop!, go, at: (x: string) => { t = at(x); } };
}

describe('attendance (in-memory adapter mirrors record_attendance)', () => {
  it('verified check-in inside the fence, on time within grace', async () => {
    const { s, go } = await setup('09:10');
    const e = await go(s);
    expect(e).toMatchObject({ verification: 'verified', isLate: false, reviewRequired: false, eventType: 'check_in', istDate: '2026-12-16', graceMinutes: 10 });
    expect(e.distanceM).toBeLessThan(200);
  });
  it('late after the grace window, with the shift snapshot', async () => {
    const { s, go } = await setup('09:11');
    expect(await go(s)).toMatchObject({ isLate: true, shiftStart: '09:00', shiftEnd: '18:00' });
  });
  it('only the first check-in of the day can be late', async () => {
    const { s, go, at: clock } = await setup('09:30');
    expect((await go(s)).isLate).toBe(true);
    clock('12:00'); await go(s, { eventType: 'check_out' });
    clock('13:00');
    expect((await go(s)).isLate).toBe(false);
  });
  it('never late on a day off (holiday 19 Dec is a Saturday override-free day, so use Sunday 20 Dec)', async () => {
    let t = Date.parse('2026-12-20T23:00:00+05:30');
    const s = createInMemoryServices({ seed: 'full', now: () => t });
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    const [shop] = await s.workplaces.listForEmployee(s.auth.getSession()!.profileId);
    const e = await s.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: 'sunday-key-1' });
    expect(e).toMatchObject({ isLate: false, shiftId: null });
    t += 1;
  });
  it('outside the fence needs a reason, then is recorded for review', async () => {
    const { s, go } = await setup();
    await expect(go(s, { ...FAR })).rejects.toMatchObject({ code: 'VALIDATION' });
    const e = await go(s, { ...FAR, reason: 'Delivering to a customer' });
    expect(e).toMatchObject({ verification: 'outside_geofence', reviewRequired: true, reason: 'Delivering to a customer' });
  });
  it('GPS unavailable and permission denied: reason required, no coordinates kept', async () => {
    const { s, go } = await setup();
    await expect(go(s, { gpsState: 'unavailable', latitude: null, longitude: null })).rejects.toMatchObject({ code: 'VALIDATION' });
    const e = await go(s, { gpsState: 'denied', ...SHOP, reason: 'Location blocked' });
    expect(e).toMatchObject({ verification: 'permission_denied', latitude: null, longitude: null, reviewRequired: true });
  });
  it('whitespace-only or 2-character reasons do not count', async () => {
    const { s, go } = await setup();
    for (const reason of ['   ', 'ok']) {
      await expect(go(s, { gpsState: 'unavailable', reason })).rejects.toMatchObject({ code: 'VALIDATION' });
    }
  });
  it('session rules: no double check-in, no check-out without check-in, same workplace', async () => {
    const { s, go } = await setup();
    await expect(go(s, { eventType: 'check_out' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await go(s);
    await expect(go(s)).rejects.toMatchObject({ code: 'CONFLICT', message: 'Already checked in' });
    expect((await go(s, { eventType: 'check_out' })).eventType).toBe('check_out');
    await expect(go(s, { eventType: 'check_out' })).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('a retried request (same key) returns the original and adds nothing', async () => {
    const { s, go } = await setup();
    const a = await go(s, { idempotencyKey: 'same-key-12345' });
    const b = await go(s, { idempotencyKey: 'same-key-12345' });
    expect(b.id).toBe(a.id);
    expect(await s.attendance.listMine()).toHaveLength(1);
  });
  it('a short or missing key is rejected', async () => {
    const { s, go } = await setup();
    await expect(go(s, { idempotencyKey: 'short' })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('invalid coordinates are rejected', async () => {
    const { s, go } = await setup();
    await expect(go(s, { latitude: 91 })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(go(s, { latitude: null })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('an unassigned workplace is refused', async () => {
    const { s, go } = await setup();
    await expect(go(s, { workplaceId: 'nope' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('management cannot record attendance, but can read and filter everyone', async () => {
    const { s, go, at: clock } = await setup('09:30');
    await go(s); // late
    clock('12:00'); await go(s, { eventType: 'check_out', ...FAR, reason: 'Left early for an errand' });
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    await expect(s.attendance.record({ workplaceId: 'x', eventType: 'check_in', gpsState: 'ok', ...NEAR, idempotencyKey: 'mgmt-key-123' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.attendance.list()).toHaveLength(2);
    expect(await s.attendance.list({ lateOnly: true })).toHaveLength(1);
    expect(await s.attendance.list({ reviewOnly: true })).toHaveLength(1);
    expect(await s.attendance.list({ verification: 'outside_geofence' })).toHaveLength(1);
    expect(await s.attendance.list({ from: '2026-12-17' })).toHaveLength(0);
  });
  it('employees cannot use the management list; signed-out calls fail', async () => {
    const { s } = await setup();
    await expect(s.attendance.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.auth.signOut();
    await expect(s.attendance.listMine()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });
  it('history is returned newest first and is a copy (callers cannot mutate it)', async () => {
    const { s, go, at: clock } = await setup();
    await go(s); clock('17:00'); await go(s, { eventType: 'check_out' });
    const rows = await s.attendance.listMine();
    expect(rows.map((r) => r.eventType)).toEqual(['check_out', 'check_in']);
    rows[0]!.isLate = true;
    expect((await s.attendance.listMine())[0]!.isLate).toBe(false);
  });
});

describe('supabase adapter mapping', () => {
  it('maps a database row, trimming shift times to HH:MM', () => {
    const e = toAttendance({
      id: '1', employee_id: 'e', workplace_id: 'w', event_type: 'check_in', occurred_at: '2026-12-16T04:00:00Z', ist_date: '2026-12-16',
      latitude: 1, longitude: 2, location_accuracy_m: 5, distance_from_workplace_m: 12, verification: 'verified', exception_reason: null,
      review_required: false, is_late: true, shift_id: 's', shift_start: '09:00:00', shift_end: '18:00:00', shift_grace_minutes: 10,
    });
    expect(e).toMatchObject({ shiftStart: '09:00', shiftEnd: '18:00', isLate: true, distanceM: 12 });
  });
  it('keeps the RPC\'s plain messages for conflicts and validation, hides unknown errors', () => {
    expect(mapAttendanceError({ code: '23505', message: 'Already checked in' })).toMatchObject({ code: 'CONFLICT', message: 'Already checked in' });
    expect(mapAttendanceError({ code: '55000', message: 'No open check-in to close' }).code).toBe('CONFLICT');
    expect(mapAttendanceError({ code: '23514', message: 'A reason is required' })).toMatchObject({ code: 'VALIDATION', message: 'A reason is required' });
    expect(mapAttendanceError({ code: 'XX000', message: 'secret internals' })).toMatchObject({ code: 'UNAVAILABLE', message: 'Something went wrong. Please try again.' });
    expect(mapAttendanceError({ code: '42501', message: 'new row violates row-level security policy for table x' }).message).toBe('You do not have permission to do that');
  });
  it('is a ServiceError', () => {
    expect(mapAttendanceError({ code: '23505' })).toBeInstanceOf(ServiceError);
  });
});

describe('attendance fuzz (seeded)', () => {
  for (const seed of [3, 11, 2026]) {
    it(`seed ${seed}: sessions strictly alternate, retries never duplicate, late only once a day`, async () => {
      let s32 = seed >>> 0;
      const rand = () => ((s32 = (Math.imul(s32, 1664525) + 1013904223) >>> 0) / 2 ** 32);
      let t = Date.parse('2026-12-14T08:00:00+05:30'); // Monday
      const s = createInMemoryServices({ seed: 'full', now: () => t });
      await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
      const [shop] = await s.workplaces.listForEmployee(s.auth.getSession()!.profileId);
      for (let i = 0; i < 200; i++) {
        t += Math.floor(rand() * 5 * 3_600_000); // up to 5 hours per step: crosses midnight often
        const eventType = rand() < 0.5 ? 'check_in' : 'check_out';
        const gps = rand();
        const key = `fuzz-${seed}-${i}-aaa`;
        const input = {
          workplaceId: shop!.id, eventType, idempotencyKey: key,
          gpsState: gps < 0.6 ? 'ok' : gps < 0.8 ? 'unavailable' : 'denied',
          latitude: rand() < 0.5 ? 15.5937 : 15.7, longitude: 73.8081, accuracyM: 8,
          reason: rand() < 0.5 ? 'fuzz reason' : null,
        } as const;
        try {
          const a = await s.attendance.record(input);
          const b = await s.attendance.record(input); // immediate retry
          expect(b.id, `seed ${seed} step ${i}`).toBe(a.id);
        } catch (e) {
          expect(e, `seed ${seed} step ${i}`).toBeInstanceOf(ServiceError);
          expect(['VALIDATION', 'CONFLICT']).toContain((e as ServiceError).code);
        }
      }
      const rows = (await s.attendance.listMine()).reverse(); // oldest first
      const lateByDay = new Map<string, number>();
      let open: { istDate: string } | null = null;
      for (const r of rows) {
        if (r.eventType === 'check_in') {
          expect(open && open.istDate === r.istDate, 'no double check-in on the same day').toBeFalsy();
          open = r;
          if (r.isLate) lateByDay.set(r.istDate, (lateByDay.get(r.istDate) ?? 0) + 1);
        } else {
          expect(open && open.istDate === r.istDate, 'check-out needs a same-day open check-in').toBeTruthy();
          expect(r.isLate).toBe(false);
          open = null;
        }
        if (r.verification !== 'verified') expect(r.reviewRequired && (r.reason?.length ?? 0) >= 3).toBe(true);
      }
      for (const n of lateByDay.values()) expect(n).toBeLessThanOrEqual(1);
    });
  }
});
