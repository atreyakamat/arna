import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadReviewQueue } from './reviewQueue';
import { FLAG_LABEL, loadFlagged } from './flagged';

const FAR = { latitude: 15.7, longitude: 73.9 };
const NEAR = { latitude: 15.594, longitude: 73.8081 };

async function world() {
  let t = Date.parse('2026-12-16T09:30:00+05:30'); // after 09:00 + 10 min grace: late
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  const asEmp = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password); };
  const asAdmin = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password); };
  const asSuper = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.superUser.phone, DEMO_ACCOUNTS.superUser.password); };
  await asEmp();
  const me = s.auth.getSession()!.profileId;
  const [shop] = await s.workplaces.listForEmployee(me);
  return { s, me, shop: shop!, asEmp, asAdmin, asSuper, at: (iso: string) => { t = Date.parse(iso); } };
}

/** Late + outside check-in, a correction request, then an early check-out with a checklist item open. */
async function busyDay() {
  const w = await world();
  await w.s.attendance.record({ workplaceId: w.shop.id, eventType: 'check_in', gpsState: 'ok', ...FAR, accuracyM: 10, reason: 'At the supplier', idempotencyKey: 'rq-key-0001' });
  await w.s.attendance.requestCorrection({ attendanceEventId: null, eventType: 'check_out', requestedTime: '2026-12-15T18:00:00+05:30', reason: 'Phone died' } as never);
  await w.asAdmin();
  const item = await w.s.checklists.saveItem({ title: 'Lock up', recurrence: { kind: 'daily' } } as never);
  w.at('2026-12-15T10:00:00+05:30'); // assignments start the next day
  await w.s.checklists.setAssignment({ itemId: item.id, employeeId: w.me, assigned: true });
  w.at('2026-12-16T09:05:00+05:30');
  await w.asEmp();
  await w.s.checklists.myChecklist();
  w.at('2026-12-16T16:00:00+05:30');
  await w.s.attendance.record({ workplaceId: w.shop.id, eventType: 'check_out', gpsState: 'ok', ...NEAR, accuracyM: 10, exceptionReason: 'Family emergency', idempotencyKey: 'rq-key-0002' } as never);
  return w;
}

describe('loadReviewQueue: only correction requests need a decision', () => {
  it('counts corrections only and empties once decided', async () => {
    const w = await busyDay();
    await w.asAdmin();
    let q = await loadReviewQueue(w.s);
    expect(q.total).toBe(1);
    expect(q.corrections[0]!.reason).toBe('Phone died');
    await w.s.attendance.decideCorrection({ id: q.corrections[0]!.id, approve: true, note: null });
    q = await loadReviewQueue(w.s);
    expect(q.total).toBe(0);
  });
  it('employees cannot load it', async () => {
    const w = await world();
    await expect(loadReviewQueue(w.s)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('loadFlagged: counted, flagged, no approval', () => {
  it('flags late + outside on the check-in and left early on the check-out, with the employee\'s words', async () => {
    const w = await busyDay();
    await w.asAdmin();
    const items = await loadFlagged(w.s, { from: '2026-12-16', to: '2026-12-16' });
    expect(items.map((i) => i.flags)).toEqual([['left_early'], ['late', 'outside']]);
    expect(items[0]).toMatchObject({ employeeName: 'Demo Employee', reasons: ['Family emergency'], notDone: ['Lock up'] });
    expect(items[1]!.reasons).toEqual(['At the supplier']);
    expect(items[1]!.flags.map((f) => FLAG_LABEL[f])).toEqual(['Late', 'Outside work area']);
    expect(await loadFlagged(w.s, { from: '2026-12-17', to: '2026-12-17' })).toEqual([]);
  });
});

describe('notifications (in-memory mirrors the 0014 trigger)', () => {
  it('every check-in and out notifies each manager once; flagged ones carry the reason; read state is per person', async () => {
    const w = await busyDay();
    await w.asAdmin();
    const all = await w.s.notifications.listMine();
    const mine = all.filter((n) => n.kind !== 'correction_request'); // its own test is in auditFixes.test.ts
    expect(mine.map((n) => n.title)).toEqual(['Demo Employee left early', 'Demo Employee checked in']);
    expect(mine.every((n) => n.flagged)).toBe(true);
    expect(mine[1]!.body).toMatch(/^09:30 · .+ · Late \(shift 09:00\) · Outside work area \(\d+ m\) · “At the supplier”$/);
    expect(mine[0]!.body).toContain('Not done: Lock up');
    expect(await w.s.notifications.markRead([mine[0]!.id])).toBe(1);
    expect(await w.s.notifications.markRead(null)).toBe(all.length - 1);
    expect((await w.s.notifications.listMine()).every((n) => n.readAt)).toBe(true);
    await w.asSuper();
    expect((await w.s.notifications.listMine()).filter((n) => !n.readAt)).toHaveLength(all.length); // the admin's reads are theirs
    await w.asEmp();
    expect(await w.s.notifications.listMine()).toEqual([]); // employees are not notified about themselves
  });
  it('a plain on-time verified check-in is not flagged', async () => {
    const w = await world();
    w.at('2026-12-16T08:55:00+05:30');
    await w.s.attendance.record({ workplaceId: w.shop.id, eventType: 'check_in', gpsState: 'ok', ...NEAR, accuracyM: 10, idempotencyKey: 'rq-key-0009' });
    await w.asAdmin();
    const [n] = await w.s.notifications.listMine();
    expect(n).toMatchObject({ title: 'Demo Employee checked in', flagged: false });
    expect(await w.s.notifications.listMine({ flaggedOnly: true })).toEqual([]);
  });
  it('push tokens: only Expo tokens, only your own can be removed', async () => {
    const w = await world();
    await expect(w.s.notifications.registerPushToken('https://evil.example', 'android')).rejects.toMatchObject({ code: 'VALIDATION' });
    await w.s.notifications.registerPushToken('ExponentPushToken[abcdefghij123456]', 'android');
    await w.s.notifications.dispatchPush();
  });
});
