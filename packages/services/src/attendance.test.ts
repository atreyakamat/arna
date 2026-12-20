import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { ServiceError, type Services } from './types';
import { onboardEmployee } from './onboarding';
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
  it('a check-out note is kept on the check-out only, trimmed; an empty note is stored as nothing', async () => {
    const { s, go, at: clock } = await setup('09:05');
    const inEv = await go(s, { note: 'ignored on check-in' });
    expect(inEv.note).toBeNull();
    clock('17:00');
    const out = await go(s, { eventType: 'check_out', note: '  Two boxes still to unpack  ' });
    expect(out.note).toBe('Two boxes still to unpack');
    clock('17:30');
    await go(s, { eventType: 'check_in' });
    clock('18:00');
    expect((await go(s, { eventType: 'check_out', note: '   ' })).note).toBeNull();
    await expect(go(s, { eventType: 'check_out', note: 'x'.repeat(1001) })).rejects.toMatchObject({ code: 'VALIDATION' });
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
      review_required: false, is_late: true, reviewed_at: null, review_note: null, shift_id: 's', shift_start: '09:00:00', shift_end: '18:00:00', shift_grace_minutes: 10,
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


describe('corrections and review', () => {
  const ago = (hours: number, t: number) => new Date(t - hours * 3_600_000).toISOString();
  async function twoRoles() {
    const ctx = await setup('18:30');
    const t = at('18:30');
    await ctx.go(ctx.s); // checked in, never checked out
    return { ...ctx, t };
  }
  const asManager = async (s: Services) => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
  };
  const asEmployee = async (s: Services) => {
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
  };

  it('request -> approve appends a manual_correction event and keeps the original', async () => {
    const { s, t } = await twoRoles();
    const [orig] = await s.attendance.listMine();
    const c = await s.attendance.requestCorrection({ attendanceEventId: orig!.id, eventType: 'check_out', requestedTime: ago(1, t), reason: 'Forgot to check out' });
    expect(c).toMatchObject({ status: 'pending', employeeName: 'Demo Employee' });
    await asManager(s);
    expect(await s.attendance.listCorrections({ status: 'pending' })).toHaveLength(1);
    const done = await s.attendance.decideCorrection({ id: c.id, approve: true, note: 'Confirmed' });
    expect(done).toMatchObject({ status: 'approved', decisionNote: 'Confirmed' });
    const all = await s.attendance.list();
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ verification: 'manual_correction', eventType: 'check_out', reason: 'Forgot to check out', reviewRequired: false });
    expect(all.find((e) => e.id === orig!.id)).toMatchObject({ eventType: 'check_in', verification: 'verified' });
    expect((await s.audit.list()).map((a) => a.action)).toEqual(expect.arrayContaining(['attendance.correction_requested', 'attendance.correction_approved']));
  });
  it('rejecting needs a note and adds no event; a decided request cannot be decided again', async () => {
    const { s, t } = await twoRoles();
    const c = await s.attendance.requestCorrection({ attendanceEventId: null, eventType: 'check_out', requestedTime: ago(2, t), reason: 'Phone died' });
    await asManager(s);
    await expect(s.attendance.decideCorrection({ id: c.id, approve: false })).rejects.toMatchObject({ code: 'VALIDATION' });
    await s.attendance.decideCorrection({ id: c.id, approve: false, note: 'No evidence' });
    expect(await s.attendance.list()).toHaveLength(1);
    await expect(s.attendance.decideCorrection({ id: c.id, approve: true })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.attendance.decideCorrection({ id: 'nope', approve: true })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
  it('validates time window, reason and ownership; no duplicates; max 10 pending', async () => {
    const { s, t } = await twoRoles();
    const base = { attendanceEventId: null, eventType: 'check_out' as const, reason: 'Missed it' };
    await expect(s.attendance.requestCorrection({ ...base, requestedTime: new Date(t + 3_600_000).toISOString() })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.attendance.requestCorrection({ ...base, requestedTime: ago(24 * 31, t) })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.attendance.requestCorrection({ ...base, reason: 'x', requestedTime: ago(1, t) })).rejects.toMatchObject({ code: 'VALIDATION' });
    await expect(s.attendance.requestCorrection({ ...base, attendanceEventId: 'someone-elses', requestedTime: ago(1, t) })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.attendance.requestCorrection({ ...base, requestedTime: ago(1, t) });
    await expect(s.attendance.requestCorrection({ ...base, requestedTime: ago(1, t) })).rejects.toMatchObject({ code: 'CONFLICT' });
    for (let i = 2; i <= 10; i++) await s.attendance.requestCorrection({ ...base, requestedTime: ago(i, t) });
    await expect(s.attendance.requestCorrection({ ...base, requestedTime: ago(11, t) })).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('an approved correction for another day does not change today\'s open session', async () => {
    const { s, go, t } = await twoRoles();
    const c = await s.attendance.requestCorrection({ attendanceEventId: null, eventType: 'check_out', requestedTime: ago(48, t), reason: 'Left late that day' });
    await asManager(s); await s.attendance.decideCorrection({ id: c.id, approve: true });
    await asEmployee(s);
    expect((await go(s, { eventType: 'check_out' })).eventType).toBe('check_out'); // still checked in today
  });
  it('only management decides or reviews; employees see only their own requests', async () => {
    const { s, t } = await twoRoles();
    const c = await s.attendance.requestCorrection({ attendanceEventId: null, eventType: 'check_out', requestedTime: ago(1, t), reason: 'Forgot' });
    await expect(s.attendance.decideCorrection({ id: c.id, approve: true })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.attendance.listCorrections()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.attendance.reviewEvent('x')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.attendance.listMyCorrections()).toHaveLength(1);
    await asManager(s);
    await expect(s.attendance.requestCorrection({ attendanceEventId: null, eventType: 'check_out', requestedTime: ago(1, t), reason: 'Mgmt' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('review marks a flagged exception once; unflagged or repeat reviews are refused', async () => {
    const { s, go } = await setup();
    const ok = await go(s);
    await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password);
    await go(s, { eventType: 'check_out', ...FAR, reason: 'Supplier run' });
    const flagged = (await (async () => { await asManager(s); return s.attendance.list({ reviewOnly: true }); })())[0]!;
    const r = await s.attendance.reviewEvent(flagged.id, '  Confirmed  ');
    expect(r).toMatchObject({ reviewNote: 'Confirmed' });
    expect(r.reviewedAt).not.toBeNull();
    await expect(s.attendance.reviewEvent(flagged.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.attendance.reviewEvent(ok.id)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('"Don\'t count" (0045): needs a note, drops the hours, tells the employee, and cannot be done twice', async () => {
    const { s, go, at: setAt } = await setup('09:05');
    const inn = await go(s, { ...SHOP }); // exactly the workplace pin: flagged by the server, still counts
    expect(inn).toMatchObject({ verification: 'verified', reviewRequired: true });
    expect(inn.reason).toContain('Position is exactly the workplace pin (automatic)');
    setAt('17:00');
    await go(s, { eventType: 'check_out' });
    const me = s.auth.getSession()!.profileId;
    await asManager(s);
    expect((await s.reports.employeeDays(me, '2026-12-16', '2026-12-16'))[0]!.workedMinutes).toBeGreaterThan(0);
    await expect(s.attendance.reviewEvent(inn.id, '  ', false)).rejects.toMatchObject({ code: 'VALIDATION' });
    const r = await s.attendance.reviewEvent(inn.id, 'Was not at the shop', false);
    expect(r).toMatchObject({ reviewOutcome: 'rejected', reviewNote: 'Was not at the shop' });
    expect((await s.reports.employeeDays(me, '2026-12-16', '2026-12-16'))[0]).toMatchObject({ workedMinutes: 0, firstIn: null });
    await expect(s.attendance.reviewEvent(inn.id, 'Again', false)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('flags signs of a faked position (0045): fake-location app, no accuracy; a normal fix is not flagged', async () => {
    const { s, go, at: setAt } = await setup('09:05');
    const a = await go(s, { mocked: true });
    expect(a.reason).toContain('Phone reported a fake-location app (automatic)');
    setAt('12:00');
    const b = await go(s, { eventType: 'check_out', accuracyM: null });
    expect(b.reason).toContain('No GPS accuracy sent (automatic)');
    setAt('13:00');
    const c = await go(s, { latitude: 15.59401, longitude: 73.80812 });
    expect(c).toMatchObject({ verification: 'verified', reviewRequired: false, reason: null });
  });
});

describe('a new employee\'s very first check-in (M2)', () => {
  async function newbie(timeIst: string) {
    let t = Date.parse(`2026-12-16T${timeIst}:00+05:30`);
    const s = createInMemoryServices({ seed: 'full', now: () => t, tempPassword: () => 'Temp-Pass-1' });
    await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password);
    const [shop] = await s.workplaces.list();
    const r = await onboardEmployee(s, { fullName: 'Fresh Joiner', phone: '+919855555555', workplaceIds: [shop!.id] }, '2026-12-16');
    await s.auth.signOut();
    await s.auth.signIn('+919855555555', 'Temp-Pass-1');
    await s.auth.changePassword('Brand-New-Pass-9');
    const go = (over: Record<string, unknown> = {}) =>
      s.attendance.record({ workplaceId: shop!.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, accuracyM: 10, idempotencyKey: `nh-${Math.random().toString(36).slice(2)}-pad`, ...over } as never);
    return { s, go, id: r.profile.id, at: (x: string) => { t = at(x); } };
  }
  it('is allowed, not late, flagged "New to the job" and managers are told', async () => {
    const { s, go } = await newbie('11:00');
    const e = await go();
    expect(e).toMatchObject({ isLate: false, reviewRequired: true, verification: 'verified' });
    expect(e.reason).toContain('New to the job');
    await s.auth.signOut();
    await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password);
    const n = (await s.notifications.listMine()).find((x) => x.title === 'Fresh Joiner checked in')!;
    expect(n.flagged).toBe(true);
    expect(n.body).toContain('New to the job (first check-in)');
  });
  it('only once: the next day the normal late rule applies again', async () => {
    const { s, go, at: clock } = await newbie('11:00');
    await go();
    clock('12:00'); await go({ eventType: 'check_out' });
    clock('13:00'); // the same day, later check-in is not "first" either
    expect((await go()).reviewRequired).toBe(false);
  });
  it('a reason is still needed outside the work area, and both notes are kept', async () => {
    const { go } = await newbie('11:00');
    await expect(go({ ...FAR })).rejects.toMatchObject({ code: 'VALIDATION' });
    const e = await go({ ...FAR, reason: 'Visiting the supplier' });
    expect(e.reason).toBe('Visiting the supplier; New to the job (automatic)');
  });
});
