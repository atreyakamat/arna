import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { ServiceError } from './types';
import { rpcError, toAttendance, toDailyRow } from './supabase';
import { clockMovedBack, createOfflineQueue, latestTap, MAX_QUEUED, type KeyValueStore, type QueuedCheckIn } from './offlineQueue';
import type { AttendanceEvent, RecordAttendanceInput } from '@arna/validation';

// Wed 16 Dec 2026. Demo shift Mon-Sat 09:00-18:00, grace 10.
const at = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00+05:30`);
const iso = (ms: number) => new Date(ms).toISOString();
const NEAR = { latitude: 15.5940, longitude: 73.8081 };
const MIN = 60_000;

async function world(start = at('2026-12-16', '11:00'), offlineMaxHours?: number) {
  let t = start;
  const s = createInMemoryServices({ seed: 'full', now: () => t, offlineMaxHours });
  const admin = DEMO_ACCOUNTS.admin;
  const emp = DEMO_ACCOUNTS.employee;
  await s.auth.signIn(admin.phone, admin.password);
  const empId = (await s.employees.list()).find((p) => p.role === 'employee')!.id;
  const [shop] = await s.workplaces.listForEmployee(empId);
  const asEmployee = async () => { await s.auth.signOut(); await s.auth.signIn(emp.phone, emp.password); };
  const asAdmin = async () => { await s.auth.signOut(); await s.auth.signIn(admin.phone, admin.password); };
  let n = 0;
  const punch = (eventType: 'check_in' | 'check_out', extra: Record<string, unknown> = {}) =>
    s.attendance.record({ workplaceId: shop!.id, eventType, gpsState: 'ok', ...NEAR, accuracyM: 10, idempotencyKey: `off-key-${++n}-pad`, ...extra } as never);
  /** A tap saved on the phone at `captured` (phone clock), sent now with the phone clock reading `deviceNow`. */
  const offline = (eventType: 'check_in' | 'check_out', captured: number, deviceNow = t, extra: Record<string, unknown> = {}) =>
    punch(eventType, { capturedAt: iso(captured), deviceNow: iso(deviceNow), ...extra });
  await asEmployee();
  return { s, empId, shopId: shop!.id, asEmployee, asAdmin, punch, offline, now: () => t, setTime: (x: number) => { t = x; } };
}

describe('offline check-in (in-memory adapter mirrors 0036)', () => {
  it('keeps the time it was taken on the phone and marks it as sent later', async () => {
    const w = await world(at('2026-12-16', '09:05'));
    const e = await w.offline('check_in', at('2026-12-16', '09:02'));
    expect(e).toMatchObject({
      occurredAt: iso(at('2026-12-16', '09:02')), istDate: '2026-12-16', isLate: false, verification: 'verified',
      recordedOffline: true, deviceCapturedAt: iso(at('2026-12-16', '09:02')), clockOffsetSeconds: 0,
      receivedAt: iso(w.now()), reviewRequired: false,
    });
  });
  it('an entry sent more than 10 minutes after it was taken is flagged for review - a late person cannot quietly backdate to look on time', async () => {
    const w = await world();
    w.setTime(at('2026-12-16', '09:40')); // arrives late, but says it was taken at 08:55 with a phone clock that looks right
    const e = await w.offline('check_in', at('2026-12-16', '08:55'), w.now());
    expect(e).toMatchObject({ recordedOffline: true, reviewRequired: true });
    expect(e.reason).toMatch(/Sent 45 min after it was taken \(automatic\)/);
  });
  it('10 minutes or less is not flagged; longer waits are described in hours and days', async () => {
    const w = await world();
    const ok = await w.offline('check_in', w.now() - 10 * MIN);
    expect(ok.reviewRequired).toBe(false);
    const w2 = await world(undefined, 72); // a 1-day wait needs the limit raised above the default 24 hours (0046)
    w2.setTime(at('2026-12-17', '09:05'));
    const e2 = await w2.offline('check_in', at('2026-12-16', '09:00'));
    expect(e2.reason).toMatch(/Sent 1 day after it was taken/);
    const w3 = await world();
    w3.setTime(at('2026-12-16', '14:05'));
    const e3 = await w3.offline('check_in', at('2026-12-16', '09:05'));
    expect(e3.reason).toMatch(/Sent 5 h after it was taken/);
  });
  it('a check-in made online is not marked', async () => {
    const w = await world();
    const e = await w.punch('check_in');
    expect(e).toMatchObject({ recordedOffline: false, deviceCapturedAt: null, clockOffsetSeconds: null, receivedAt: e.occurredAt });
  });
  it('works out the day and lateness from the phone time, not the arrival time', async () => {
    const w = await world(at('2026-12-17', '08:00'));
    const e = await w.offline('check_in', at('2026-12-16', '09:40'));
    expect(e).toMatchObject({ istDate: '2026-12-16', isLate: true });
  });
  it('a phone clock 20 minutes slow is moved onto the server time and flagged for review', async () => {
    const w = await world();
    const e = await w.offline('check_in', at('2026-12-16', '08:45'), w.now() - 20 * MIN);
    expect(e).toMatchObject({ occurredAt: iso(at('2026-12-16', '09:05')), clockOffsetSeconds: 1200, reviewRequired: true, isLate: false });
    expect(e.reason).toContain('Phone clock was 20 min off');
  });
  it('a small clock gap (under 5 minutes) is corrected without a flag', async () => {
    const w = await world(at('2026-12-16', '09:05'));
    const e = await w.offline('check_in', at('2026-12-16', '09:00'), w.now() - 3 * MIN);
    expect(e).toMatchObject({ occurredAt: iso(at('2026-12-16', '09:03')), clockOffsetSeconds: 180, reviewRequired: false });
  });
  it('a clock change seen by the phone is flagged', async () => {
    const w = await world();
    const e = await w.offline('check_in', at('2026-12-16', '09:00'), w.now(), { clockChanged: true });
    expect(e.reviewRequired).toBe(true);
    expect(e.reason).toContain('Phone clock was changed');
  });
  it('a phone time later than the phone clock at sending (clock set back) is recorded at the server time and flagged', async () => {
    const w = await world();
    const e = await w.offline('check_in', w.now() + 10 * MIN, w.now());
    expect(e.occurredAt).toBe(iso(w.now()));
    expect(e.reason).toContain('Phone clock was changed');
  });
  it('refuses an entry more than 24 hours old (0046), and one older than the newest on record', async () => {
    const w = await world();
    await expect(w.offline('check_in', w.now() - 25 * 60 * MIN)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('more than 24 hours') });
    const longer = await world(undefined, 72);
    expect((await longer.offline('check_in', longer.now() - 25 * 60 * MIN)).recordedOffline).toBe(true);
    await w.punch('check_in');
    w.setTime(w.now() + 60 * MIN);
    await expect(w.offline('check_out', w.now() - 90 * MIN)).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('newer check-in') });
  });
  it('needs the phone clock at sending with a phone time', async () => {
    const w = await world();
    await expect(w.punch('check_in', { capturedAt: iso(w.now() - MIN) })).rejects.toMatchObject({ code: 'VALIDATION' });
  });
  it('sending the same tap again returns the first record', async () => {
    const w = await world();
    const key = { idempotencyKey: 'same-offline-key-1' };
    const a = await w.offline('check_in', at('2026-12-16', '09:02'), w.now(), key);
    w.setTime(w.now() + 5 * MIN);
    const b = await w.offline('check_in', at('2026-12-16', '09:02'), w.now(), key);
    expect(b).toEqual(a);
    expect(await w.s.attendance.listMine()).toHaveLength(1);
  });
  it('an offline check-out with required items left is saved as an exception instead of being stopped', async () => {
    const w = await world(at('2026-12-15', '09:00'));
    await w.asAdmin();
    const item = await w.s.checklists.saveItem({ title: 'Lock the back door', recurrence: { kind: 'daily' } } as never);
    await w.s.checklists.setAssignment({ itemId: item.id, employeeId: w.empId, assigned: true });
    w.setTime(at('2026-12-16', '19:00'));
    await w.asEmployee();
    await w.offline('check_in', at('2026-12-16', '09:00'));
    const out = await w.offline('check_out', at('2026-12-16', '18:05'));
    expect(out.eventType).toBe('check_out');
    await w.asAdmin();
    const [ex] = await w.s.checklists.listExceptions();
    expect(ex).toMatchObject({ attendanceEventId: out.id, reason: 'Checked out while offline (automatic)' });
    expect(ex!.blockedItems.map((b) => b.title)).toEqual(['Lock the back door']);
  });
  it('the daily report marks the day as sent later', async () => {
    const w = await world(at('2026-12-16', '19:00'));
    await w.offline('check_in', at('2026-12-16', '09:00'));
    await w.asAdmin();
    const rows = await w.s.reports.daily('2026-12-16');
    expect(rows.find((r) => r.employeeId === w.empId)?.sentLater).toBe(true);
    expect(rows.filter((r) => r.employeeId !== w.empId).every((r) => !r.sentLater)).toBe(true);
  });
});

describe('Supabase adapter: offline fields and network failures', () => {
  it('a request that never reached the server is OFFLINE; a server answer keeps its own meaning', () => {
    const lost = { status: 0, error: { message: 'TypeError: Network request failed', code: '' } };
    expect(rpcError(lost)).toMatchObject({ code: 'OFFLINE' });
    expect(rpcError({ status: 409, error: { code: '55000', message: 'A newer check-in or check-out is already recorded.' } }))
      .toMatchObject({ code: 'CONFLICT', message: 'A newer check-in or check-out is already recorded.' });
    expect(rpcError({ status: 500, error: { code: 'XX000', message: 'boom' } })).toMatchObject({ code: 'UNAVAILABLE' });
  });
  it('maps the sent-later columns, and older rows without them read as online', () => {
    const base = {
      id: 'e', employee_id: 'p', workplace_id: 'w', event_type: 'check_in' as const, occurred_at: '2026-12-16T03:32:00Z', ist_date: '2026-12-16',
      latitude: 1, longitude: 2, location_accuracy_m: 5, distance_from_workplace_m: 3, verification: 'verified' as const, exception_reason: null,
      review_required: false, is_late: false, shift_id: null, shift_start: null, shift_end: null, shift_grace_minutes: null,
    };
    expect(toAttendance({ ...base, recorded_offline: true, device_captured_at: '2026-12-16T03:12:00Z', clock_offset_seconds: 1200, received_at: '2026-12-16T05:00:00Z' }))
      .toMatchObject({ recordedOffline: true, deviceCapturedAt: '2026-12-16T03:12:00Z', clockOffsetSeconds: 1200, receivedAt: '2026-12-16T05:00:00Z' });
    expect(toAttendance(base)).toMatchObject({ recordedOffline: false, deviceCapturedAt: null, clockOffsetSeconds: null, receivedAt: '2026-12-16T03:32:00Z' });
  });
  it('maps sent_later on the daily report', () => {
    const row = {
      employee_id: 'p', full_name: 'A', employee_code: null, department: null, shift_name: null, shift_start: null, shift_end: null,
      day_kind: 'working' as const, first_in: null, last_out: null, is_late: false, checkout_note: null, checklist_due: 0, checklist_done: 0,
      checklist_done_late: 0, checklist_on_time: 0, tasks_due: 0, tasks_done: 0, missed: null, status: 'absent' as const,
    };
    expect(toDailyRow({ ...row, sent_later: true }).sentLater).toBe(true);
    expect(toDailyRow(row).sentLater).toBe(false);
  });
});

// ---------- the queue on the phone ----------
function memStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: async (k) => data.get(k) ?? null,
    setItem: async (k, v) => { data.set(k, v); },
    removeItem: async (k) => { data.delete(k); },
  };
}
const input = (key: string, eventType: 'check_in' | 'check_out' = 'check_in'): RecordAttendanceInput => ({
  workplaceId: 'w1', eventType, gpsState: 'ok', ...NEAR, accuracyM: 8, reason: null, idempotencyKey: key,
});
const fakeEvent = (i: RecordAttendanceInput): AttendanceEvent => ({ id: `ev-${i.idempotencyKey}` } as AttendanceEvent);

describe('offline queue', () => {
  const T0 = at('2026-12-16', '09:00');
  function setup(record: (i: RecordAttendanceInput) => Promise<AttendanceEvent> = async (i) => fakeEvent(i)) {
    const store = memStore();
    let t = T0;
    const sent: RecordAttendanceInput[] = [];
    const q = createOfflineQueue({ store, userId: 'user-1', now: () => t, record: async (i) => { sent.push(i); return record(i); } });
    return { store, q, sent, setTime: (x: number) => { t = x; } };
  }

  it('saves a tap with the phone time and sends it later, in order, with the phone clock at sending', async () => {
    const { q, sent, setTime } = setup();
    await q.add(input('key-a-000001'));
    setTime(T0 + 30 * MIN);
    await q.add(input('key-b-000002', 'check_out'));
    expect((await q.list()).map((x) => x.input.idempotencyKey)).toEqual(['key-a-000001', 'key-b-000002']);
    setTime(T0 + 90 * MIN);
    const r = await q.sync();
    expect(r).toMatchObject({ remaining: 0, offline: false });
    expect(r.sent).toHaveLength(2);
    expect(sent.map((i) => [i.idempotencyKey, i.capturedAt, i.deviceNow])).toEqual([
      ['key-a-000001', iso(T0), iso(T0 + 90 * MIN)],
      ['key-b-000002', iso(T0 + 30 * MIN), iso(T0 + 90 * MIN)],
    ]);
    expect(await q.list()).toEqual([]);
  });
  it('stops at the first network failure and keeps the rest in order', async () => {
    let calls = 0;
    const { q } = setup(async (i) => { if (++calls === 2) throw new ServiceError('OFFLINE'); return fakeEvent(i); });
    for (const k of ['key-1-000001', 'key-2-000002', 'key-3-000003']) await q.add(input(k));
    const r = await q.sync();
    expect(r).toMatchObject({ remaining: 2, offline: true });
    expect((await q.list()).map((x) => x.input.idempotencyKey)).toEqual(['key-2-000002', 'key-3-000003']);
  });
  it('a server hiccup or an expired sign-in keeps the tap for the next try', async () => {
    for (const code of ['UNAVAILABLE', 'UNAUTHENTICATED'] as const) {
      const { q } = setup(async () => { throw new ServiceError(code); });
      await q.add(input('key-x-000001'));
      expect(await q.sync()).toMatchObject({ remaining: 1, sent: [], failed: [] });
    }
  });
  it('a refusal from the server moves the tap to "could not be saved" with the reason, and the rest still go', async () => {
    const { q } = setup(async (i) => {
      if (i.idempotencyKey === 'key-bad-00001') throw new ServiceError('CONFLICT', 'A newer check-in or check-out is already recorded.');
      return fakeEvent(i);
    });
    await q.add(input('key-bad-00001'));
    await q.add(input('key-ok-000002', 'check_out'));
    const r = await q.sync();
    expect(r.sent).toHaveLength(1);
    expect(r.failed.map((f) => [f.item.input.idempotencyKey, f.message])).toEqual([['key-bad-00001', 'A newer check-in or check-out is already recorded.']]);
    expect(await q.list()).toEqual([]);
    expect((await q.failed()).map((f) => f.item.input.idempotencyKey)).toEqual(['key-bad-00001']);
    await q.dismissFailed('key-bad-00001');
    expect(await q.failed()).toEqual([]);
  });
  it('keeps at most a few taps and refuses more', async () => {
    const { q } = setup();
    for (let i = 0; i < MAX_QUEUED; i++) await q.add(input(`key-${i}-0000000`));
    await expect(q.add(input('key-too-many-1'))).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('the same tap is never saved twice', async () => {
    const { q } = setup();
    await q.add(input('key-a-000001'));
    await q.add(input('key-a-000001'));
    expect(await q.list()).toHaveLength(1);
  });
  it('two syncs at once send each tap once', async () => {
    const { q, sent } = setup();
    await q.add(input('key-a-000001'));
    await Promise.all([q.sync(), q.sync()]);
    expect(sent).toHaveLength(1);
  });
  it('survives an app restart, and each person has their own queue', async () => {
    const { store, q } = setup();
    await q.add(input('key-a-000001'));
    const again = createOfflineQueue({ store, userId: 'user-1', now: () => T0, record: async (i) => fakeEvent(i) });
    expect(await again.list()).toHaveLength(1);
    const other = createOfflineQueue({ store, userId: 'user-2', now: () => T0, record: async (i) => fakeEvent(i) });
    expect(await other.list()).toEqual([]);
  });
  it('a damaged saved entry is dropped, never crashes the app', async () => {
    const { store, q } = setup();
    await q.add(input('key-a-000001'));
    for (const k of store.data.keys()) if (k !== 'arna_offline_user-1') store.data.set(k, '{not json');
    expect(await q.list()).toEqual([]);
  });
  it('a clock change seen at the tap is sent along', async () => {
    const { q, sent } = setup();
    await q.add(input('key-a-000001'), { clockChanged: true });
    await q.sync();
    expect(sent[0]!.clockChanged).toBe(true);
  });
  it('the saved tap keeps everything the server needs', async () => {
    const { q } = setup();
    await q.add({ ...input('key-a-000001'), reason: 'No signal in the basement' });
    const [item] = await q.list();
    expect(item).toMatchObject<Partial<QueuedCheckIn>>({ savedAt: iso(T0) });
    expect(item!.input).toMatchObject({ reason: 'No signal in the basement', capturedAt: iso(T0) });
  });
});

describe('clockMovedBack (wall clock against the steady clock)', () => {
  it('sleep moves the wall clock ahead of the steady clock: not a change', () => {
    expect(clockMovedBack({ wall: 1_000_000, mono: 1_000 }, { wall: 1_000_000 + 3_600_000, mono: 1_000 + 60_000 })).toBe(false);
  });
  it('a wall clock set back by more than 2 minutes is a change', () => {
    expect(clockMovedBack({ wall: 1_000_000, mono: 1_000 }, { wall: 1_000_000 - 10 * MIN, mono: 1_000 + 60_000 })).toBe(true);
  });
  it('small drift is ignored', () => {
    expect(clockMovedBack({ wall: 1_000_000, mono: 1_000 }, { wall: 1_000_000 + 59_000, mono: 1_000 + 60_000 })).toBe(false);
  });
});

describe('what the phone shows while taps wait to be sent', () => {
  const T0 = at('2026-12-16', '09:00');
  const ev = (eventType: 'check_in' | 'check_out', hhmm: string, workplaceId = 'w1') =>
    ({ eventType, workplaceId, occurredAt: iso(at('2026-12-16', hhmm)) }) as AttendanceEvent;
  const queued = (eventType: 'check_in' | 'check_out', hhmm: string, workplaceId = 'w2'): QueuedCheckIn =>
    ({ input: { ...input(`k-${hhmm}-00000`, eventType), workplaceId, capturedAt: iso(at('2026-12-16', hhmm)) }, savedAt: iso(at('2026-12-16', hhmm)) });

  it('the newest waiting tap decides whether the person is checked in', () => {
    expect(latestTap([ev('check_out', '08:00')], [queued('check_in', '09:00')])).toEqual({ eventType: 'check_in', workplaceId: 'w2', at: iso(at('2026-12-16', '09:00')), waiting: true });
  });
  it('with nothing waiting, the newest record on the server decides (newest first)', () => {
    expect(latestTap([ev('check_out', '17:00'), ev('check_in', '09:00')], [])).toMatchObject({ eventType: 'check_out', waiting: false });
  });
  it('nothing known: nothing to show', () => {
    expect(latestTap(null, [])).toBeNull();
    expect(latestTap([], [])).toBeNull();
  });
  it('remembers today\'s records on the phone so a restart with no signal still knows the state', async () => {
    const store = memStore();
    const q = createOfflineQueue({ store, userId: 'user-1', now: () => T0, record: async (i) => fakeEvent(i) });
    await q.rememberToday('2026-12-16', [ev('check_in', '09:00')]);
    expect(await q.lastKnown('2026-12-16')).toEqual([{ eventType: 'check_in', workplaceId: 'w1', occurredAt: iso(at('2026-12-16', '09:00')) }]);
    expect(await q.lastKnown('2026-12-17')).toBeNull(); // yesterday's state never carries over
  });
});
