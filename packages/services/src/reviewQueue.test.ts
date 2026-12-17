import { describe, expect, it } from 'vitest';
import { createInMemoryServices, DEMO_ACCOUNTS } from './memory';
import { loadReviewQueue } from './reviewQueue';

const FAR = { latitude: 15.7, longitude: 73.9 };
const NEAR = { latitude: 15.594, longitude: 73.8081 };

async function world() {
  let t = Date.parse('2026-12-16T09:00:00+05:30');
  const s = createInMemoryServices({ seed: 'full', now: () => t });
  const asEmp = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.employee.phone, DEMO_ACCOUNTS.employee.password); };
  const asAdmin = async () => { await s.auth.signOut(); await s.auth.signIn(DEMO_ACCOUNTS.admin.phone, DEMO_ACCOUNTS.admin.password); };
  await asEmp();
  const me = s.auth.getSession()!.profileId;
  const [shop] = await s.workplaces.listForEmployee(me);
  return { s, me, shop: shop!, asEmp, asAdmin, at: (iso: string) => { t = Date.parse(iso); } };
}

describe('loadReviewQueue', () => {
  it('is empty on a quiet day', async () => {
    const w = await world();
    await w.asAdmin();
    expect(await loadReviewQueue(w.s)).toMatchObject({ total: 0, corrections: [], gps: [], earlyCheckouts: [] });
  });

  it('collects GPS exceptions, correction requests and early check-outs into one count, and empties as they are decided', async () => {
    const w = await world();
    await w.s.attendance.record({ workplaceId: w.shop.id, eventType: 'check_in', gpsState: 'ok', ...FAR, accuracyM: 10, reason: 'At the supplier', idempotencyKey: 'rq-key-0001' });
    await w.s.attendance.requestCorrection({ attendanceEventId: null, eventType: 'check_out', requestedTime: '2026-12-15T18:00:00+05:30', reason: 'Phone died' } as never);
    await w.asAdmin();
    const item = await w.s.checklists.saveItem({ title: 'Lock up', recurrence: { kind: 'daily' } } as never);
    await w.s.checklists.setAssignment({ itemId: item.id, employeeId: w.me, assigned: true });
    await w.asEmp();
    await w.s.checklists.myChecklist();
    w.at('2026-12-16T16:00:00+05:30');
    await w.s.attendance.record({ workplaceId: w.shop.id, eventType: 'check_out', gpsState: 'ok', ...NEAR, accuracyM: 10, exceptionReason: 'Family emergency', idempotencyKey: 'rq-key-0002' } as never);

    await w.asAdmin();
    let q = await loadReviewQueue(w.s);
    expect(q.total).toBe(3);
    expect(q.gps[0]).toMatchObject({ employeeName: 'Demo Employee' });
    expect(q.gps[0]!.event.verification).toBe('outside_geofence');
    expect(q.corrections[0]!.reason).toBe('Phone died');
    expect(q.earlyCheckouts[0]!.reason).toBe('Family emergency');

    await w.s.attendance.reviewEvent(q.gps[0]!.event.id, 'Confirmed');
    await w.s.attendance.decideCorrection({ id: q.corrections[0]!.id, approve: true, note: null });
    await w.s.checklists.decideException({ id: q.earlyCheckouts[0]!.id, approve: false, note: 'Please finish next time' });
    q = await loadReviewQueue(w.s);
    expect(q.total).toBe(0);
  });

  it('employees cannot load it', async () => {
    const w = await world();
    await expect(loadReviewQueue(w.s)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
